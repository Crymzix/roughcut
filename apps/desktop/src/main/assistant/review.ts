import type { ReviewIssue } from '../../shared/assistant'
import { isUsable, scoreLimit } from '../library/usable'
import { alike, vectorOf } from '../library/similar'
import type { StoredSegment } from '../library/store'
import type { Composition, Layer, Project, Track } from '../state/model'

const TOO_SHORT_US = 300_000
const REEL_LONGEST_US = 90_000_000
const LONG_SHOT_US = { reel: 6_000_000, film: 20_000_000 }
const SLOW_OPENING_US = 3_500_000
const READING_CHARS_PER_S = 17
const READING_START_S = 0.4
const SOFT_SCALE = 2
const MUSIC_GAP_US = 500_000
const REPEAT_SHARE = 0.5

type Clip = { layer: Layer; media: string; from: number; to: number }
const seconds = (us: number) => Math.round(us / 10_000) / 100
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c))
const covers = (l: Layer) => l.enabled && ['VideoClip', 'ImageOverlay', 'Motif', 'Color', 'CompositionRef'].includes(l.params.kind)

/** Measurable faults of the open timeline. It judges no taste and changes nothing. */
export function reviewTimeline(project: Project, segments: (mediaId: string) => StoredSegment[]): ReviewIssue[] {
  const root: Composition = project.compositions[project.root_id]!
  const live = root.tracks.filter((t: Track) => t.enabled).flatMap(t => t.layers).sort((a, b) => a.t_start_us - b.t_start_us)
  const issues: ReviewIssue[] = []
  const add = (code: ReviewIssue['code'], at_us: number, layer: Layer | null, value = 0) => { issues.push({ code, at_us, layer_id: layer?.id ?? null, value }) }
  const pictures = live.filter(covers)
  const end = Math.max(0, ...pictures.map(l => l.t_end_us))
  if (!end) return [{ code: 'empty', at_us: 0, layer_id: null, value: 0 }]

  const frame = (1e6 * root.fps.den) / root.fps.num
  let filled = 0
  for (const l of pictures) {
    if (l.t_start_us - filled > frame / 2) add('gap', filled, null, seconds(l.t_start_us - filled))
    filled = Math.max(filled, l.t_end_us)
  }

  const clips: Clip[] = pictures.flatMap(layer => {
    const p = layer.params
    if (p.kind === 'VideoClip') return [{ layer, media: p.media, from: p.src_in_us, to: p.src_out_us }]
    return p.kind === 'ImageOverlay' ? [{ layer, media: p.media, from: 0, to: 1 }] : []
  })
  const known = new Map<string, StoredSegment[]>()
  const limit = scoreLimit(Object.keys(project.media_pool).flatMap(segments))
  const partOf = (c: Clip): StoredSegment | undefined => {
    if (!known.has(c.media)) known.set(c.media, segments(c.media))
    const all = known.get(c.media)!
    const share = (s: StoredSegment) => overlap(c.from, c.to, s.start_us, s.end_us)
    return all.reduce<StoredSegment | undefined>((best, s) => !best || share(s) > share(best) ? s : best, undefined)
  }

  const reel = root.height > root.width && end <= REEL_LONGEST_US
  const longest = reel ? LONG_SHOT_US.reel : LONG_SHOT_US.film
  let before: { clip: Clip; vector: Int8Array | null } | null = null
  clips.forEach((clip, i) => {
    const { layer } = clip
    const length = layer.t_end_us - layer.t_start_us
    const at = layer.t_start_us
    const part = partOf(clip)
    if (part?.flags.includes('black')) add('black', at, layer)
    else if (part && !isUsable(part, limit)) add('poor', at, layer)
    if (length < TOO_SHORT_US) add('too_short', at, layer, seconds(length))
    if (i === 0 && reel && length > SLOW_OPENING_US) add('slow_opening', at, layer, seconds(length))
    else if (length > longest) add('long_shot', at, layer, seconds(length))

    const twin = clips.slice(0, i).find(c => c.media === clip.media && overlap(c.from, c.to, clip.from, clip.to) >= REPEAT_SHARE * Math.min(c.to - c.from, clip.to - clip.from))
    const vector = vectorOf(part?.print)
    if (twin) add('repeat', at, layer, seconds(twin.layer.t_start_us))
    else if (before && alike(before.vector, vector) && !continues(before.clip, clip)) add('similar', at, layer)
    before = { clip, vector }

    const p = layer.params
    const size = project.media_pool[clip.media]?.metadata.video
    if ((p.kind === 'VideoClip' || p.kind === 'ImageOverlay') && p.transform.scale_x.mode === 'Static' && size?.width && p.transform.scale_x.value > SOFT_SCALE) {
      add('soft', at, layer, Math.round(p.transform.scale_x.value * 10) / 10)
    }
  })

  // A caption is on the screen as long as the person speaks.
  const captions = new Set(project.compositions[project.root_id]!.tracks.filter(t => t.role === 'Caption').flatMap(t => t.layers.map(l => l.id)))
  for (const layer of live) {
    if (!layer.enabled) continue
    if (layer.params.kind === 'Text' && !captions.has(layer.id)) {
      const needed = layer.params.content.trim().length / READING_CHARS_PER_S + READING_START_S
      if ((layer.t_end_us - layer.t_start_us) / 1e6 < needed) add('text_fast', layer.t_start_us, layer, Math.ceil(needed * 10) / 10)
    }
  }
  const music = live.filter(l => l.enabled && l.params.kind === 'Audio' && l.params.role === 'music')
  const silence = end - Math.max(0, ...music.map(l => l.t_end_us))
  if (music.length && silence > MUSIC_GAP_US) add('music_short', end - silence, music.at(-1)!, seconds(silence))
  return issues.sort((a, b) => a.at_us - b.at_us)
}

/** One take that a cut divides is not a repeated picture. */
function continues(a: Clip, b: Clip): boolean { return a.media === b.media && Math.abs(b.from - a.to) < 100_000 }

const MEANING: Record<ReviewIssue['code'], (n: number) => string> = {
  empty: () => 'The timeline has no picture.',
  gap: n => `The screen is black for ${n} s.`,
  black: () => 'This clip is black.',
  poor: () => 'This clip has a low picture score.',
  repeat: n => `This clip shows the same part of the file as the clip at ${n} s.`,
  similar: () => 'This clip looks almost the same as the clip before it.',
  too_short: n => `This clip is only ${n} s long. A viewer cannot see it.`,
  long_shot: n => `This shot stays for ${n} s.`,
  slow_opening: n => `The first shot stays for ${n} s. A short video needs a faster start.`,
  text_fast: n => `This text needs about ${n} s to read.`,
  soft: n => `This picture is enlarged ${n} times and looks soft.`,
  music_short: n => `The music ends ${n} s before the video.`,
}
export const meaningOf = (issue: ReviewIssue): string => MEANING[issue.code](issue.value)
