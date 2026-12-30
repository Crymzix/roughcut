import type { EditorialSeverity, SoundFinding, SoundInterval, SoundReview } from '../../shared/creation'
import type { AudioParams, Project } from '../state/model'
import type { Span } from '../library/library'

/** One level for each tenth of a second of the finished video. */
export const LEVEL_STEP_US = 100_000

/** Below this, a person hears nothing, whatever the timeline says. */
const NOTHING_DB = -60
/** Between the two limits, a quiet sound that the timeline owns is a natural background. Without an owner it is noise of the encoder. */
const QUIET_DB = -45
const PAUSE_US = 1_000_000
export const LONG_SILENCE_US = 1_500_000
const VERY_LONG_US = 5_000_000
const MUCH_SILENCE = 0.25
const MOST_SILENCE = 0.6
const LOUD_DB = -35
const JUMP_DB = 25
const CUT_WORD_US = 120_000
const DIALOGUE_SPREAD_DB = 8
const LOWEST_DIALOGUE_DB = -38
const DIALOGUE_OVER_MUSIC_DB = 2
const AMBIENCE_JUMP_DB = 15
const DESYNC_US = 40_000
const HEARD_SOURCE_DB = -50
const AT_CUT_US = 1_000_000
const SAME_SOURCE_US = 60_000
const MANY_BREAKS = 3
const CLEAR_VOICE = 0.6
const LEAST_STRAY = 3
const MUCH_STRAY = 0.2

export interface SoundPart {
  layer: string
  start_us: number
  end_us: number
  kind: 'dialogue' | 'music' | 'ambience'
  /** The spoken phrases in this part, with times of the video. */
  speech: Span[]
  muted: boolean
  /** The user made or changed it. */
  yours: boolean
  /** The level of this part in its file, or null when the app did not measure it. */
  source_db: number | null
  /** How far the sound is from its picture. A background sound has no picture of its own, so it is 0. */
  offset_us: number
  media?: string
  src_in_us?: number
  /** The music of the place in this part, with times of the video. */
  songs?: Span[]
}
export interface PicturePart { layer: string; start_us: number; end_us: number; source: 'sound' | 'none' | 'photo' }
export interface SoundScene { length_us: number; parts: SoundPart[]; pictures: PicturePart[] }

const over = (a: Span, b: Span) => Math.max(0, Math.min(a.end_us, b.end_us) - Math.max(a.start_us, b.start_us))

/** Who owns each sound of the timeline, and what the pictures could give. */
export function sceneOf(project: Project, about: { speech: (media: string) => readonly Span[]; songs?: (media: string) => readonly Span[]; level: (media: string, span: Span) => number | null; edited: ReadonlySet<string> }): SoundScene {
  const root = project.compositions[project.root_id]!
  const solo = root.tracks.some(t => t.solo)
  const live = root.tracks.filter(t => t.enabled).flatMap(t => t.layers.filter(l => l.enabled).map(layer => ({ layer, silent: t.muted || (solo && !t.solo) })))
  const linked = (id: string) => root.links.find(k => k.members.includes(id))?.members ?? []
  const parts = live.flatMap(({ layer: l, silent }): SoundPart[] => {
    if (l.params.kind !== 'Audio') return []
    const p: AudioParams = l.params
    const move = l.t_start_us - p.src_in_us
    const source = { start_us: p.src_in_us, end_us: p.src_out_us }
    const speech = p.role === 'music' ? [] : about.speech(p.media).filter(s => over(s, source) > 0).map(s => ({ start_us: s.start_us + move, end_us: s.end_us + move }))
    const picture = live.find(({ layer: v }) => v.params.kind === 'VideoClip' && v.params.media === p.media && linked(l.id).includes(v.id))?.layer
    const offset_us = p.role !== 'sfx' && picture?.params.kind === 'VideoClip' ? move - (picture.t_start_us - picture.params.src_in_us) : 0
    return [{ layer: l.id, start_us: l.t_start_us, end_us: l.t_end_us, kind: p.role === 'music' ? 'music' : p.role === 'voiceover' || speech.length ? 'dialogue' : 'ambience', speech,
      muted: silent || p.mute || (p.gain_db.mode === 'Static' && p.gain_db.value <= -60), yours: about.edited.has(l.id), source_db: about.level(p.media, source), offset_us, media: p.media, src_in_us: p.src_in_us,
      songs: p.role === 'music' ? [] : (about.songs?.(p.media) ?? []).filter(s => over(s, source) > 0).map(s => ({ start_us: s.start_us + move, end_us: s.end_us + move })) }]
  })
  const pictures = live.flatMap(({ layer: l }): PicturePart[] => {
    if (l.params.kind !== 'VideoClip' && l.params.kind !== 'ImageOverlay') return []
    return [{ layer: l.id, start_us: l.t_start_us, end_us: l.t_end_us, source: l.params.kind === 'ImageOverlay' ? 'photo' : project.media_pool[l.params.media]?.metadata.audio ? 'sound' : 'none' }]
  })
  return { length_us: Math.max(0, ...pictures.map(p => p.end_us)), parts, pictures }
}

/** The cuts at which the music of the place jumps to another part, and no other music covers the jump. */
export function songBreaks(parts: readonly SoundPart[]): number[] {
  const on = parts.filter(p => !p.muted && p.kind !== 'music')
  const plays = (p: SoundPart, from: number, to: number) => p.songs?.some(s => over(s, { start_us: Math.max(p.start_us, from), end_us: Math.min(p.end_us, to) }) >= (to - from) / 2) ?? false
  const cuts = on.flatMap(next => {
    const t = next.start_us
    const last = on.find(p => p !== next && Math.abs(p.end_us - t) < LEVEL_STEP_US && p.start_us < t)
    if (!last || !plays(last, t - AT_CUT_US, t) || !plays(next, t, t + AT_CUT_US)) return []
    const goesOn = last.media === next.media && Math.abs(next.src_in_us! - last.src_in_us! - (last.end_us - last.start_us)) < SAME_SOURCE_US
    const covered = parts.some(p => !p.muted && p !== last && p !== next && p.start_us < t - AT_CUT_US && p.end_us > t + AT_CUT_US && (p.kind === 'music' || plays(p, t - AT_CUT_US, t + AT_CUT_US)))
    return goesOn || covered ? [] : [t]
  })
  return [...new Set(cuts)].sort((a, b) => a - b)
}

const mean = (v: readonly number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null

/**
 * What a listener hears, from the timeline and from the levels of the finished video. Without levels, it says what the timeline intends.
 * `chosen` is true when the user turned the music off, so a video without music is what the user wants.
 */
export function continuityOf({ length_us, parts, pictures }: SoundScene, levels: readonly number[] | null, { chosen, voice }: { chosen: boolean; /** How sure the computer is of a voice in each second of the finished video. */ voice?: readonly number[] | null }): SoundReview {
  const steps = Math.max(0, Math.ceil(length_us / LEVEL_STEP_US - 0.01))
  const span = (i: number): Span => ({ start_us: i * LEVEL_STEP_US, end_us: Math.min(length_us, (i + 1) * LEVEL_STEP_US) })
  const levelAt = (i: number) => levels ? levels[i] ?? -120 : null
  const at = Array.from({ length: steps }, (_, i) => {
    const here = span(i)
    const active = parts.filter(p => over(p, here) >= (here.end_us - here.start_us) / 2)
    const on = active.filter(p => !p.muted)
    const level = levelAt(i)
    const heard = level === null ? on.length > 0 : level > (on.length ? NOTHING_DB : QUIET_DB)
    const talks = on.some(p => p.kind === 'dialogue' && (!p.speech.length || p.speech.some(s => over(s, here) > 0)))
    const kind: SoundInterval['kind'] = !heard ? 'silence' : talks ? 'dialogue' : on.some(p => p.kind === 'music') ? 'music' : on.length ? 'ambience' : 'unknown'
    return { kind, on, active }
  })

  const intervals: SoundInterval[] = []
  at.forEach(({ kind }, i) => {
    const { start_us, end_us } = span(i)
    const last = intervals.at(-1)
    if (last?.kind === kind) last.end_us = end_us
    else intervals.push({ start_us, end_us, kind, expected: true })
  })
  for (const v of intervals) if (v.kind === 'silence') Object.assign(v, reasonOf(v))

  const sum = (kind: SoundInterval['kind']) => intervals.reduce((n, v) => n + (v.kind === kind ? v.end_us - v.start_us : 0), 0)
  const silent = intervals.filter(v => v.kind === 'silence')
  const wrong = silent.filter(v => !v.expected)
  const silent_us = sum('silence')
  const missing_us = wrong.reduce((n, v) => n + v.end_us - v.start_us, 0)
  const jumps = levels ? intervals.slice(1).flatMap((v, i) => {
    const before = intervals[i]!
    if (v.kind !== 'silence' && before.kind !== 'silence') return []
    const cut = Math.round(v.start_us / LEVEL_STEP_US)
    const [quiet, loud] = [levelAt(cut - 1)!, levelAt(cut)!].sort((a, b) => a - b) as [number, number]
    const silence = v.kind === 'silence' ? v : before
    return loud > LOUD_DB && loud - quiet > JUMP_DB && silence.end_us - silence.start_us > PAUSE_US ? [v.start_us] : []
  }) : []

  const review: SoundReview = {
    total_us: length_us, audible_us: length_us - silent_us, silent_us, missing_us, longest_silence_us: Math.max(0, ...silent.map(v => v.end_us - v.start_us)),
    dialogue_us: sum('dialogue'), music_us: sum('music'), ambience_us: sum('ambience'), abrupt: jumps.length, intervals, measured: levels !== null,
    confidence: levels ? 0.9 : 0.4, findings: [],
  }
  review.findings = findings()
  return review

  function reasonOf(v: SoundInterval): Pick<SoundInterval, 'expected' | 'reason'> {
    const long = v.end_us - v.start_us
    const most = <T,>(list: readonly T[], of: (x: T) => Span) => list.reduce((n, x) => n + over(of(x), v), 0) >= long / 2
    if (long < PAUSE_US) return { expected: true, reason: 'pause' }
    const loud = parts.filter(p => !p.muted && p.source_db !== null && p.source_db > HEARD_SOURCE_DB)
    if (levels && most(loud, p => p)) return { expected: false, reason: 'source_missing' }
    const muted = parts.filter(p => p.muted)
    if (most(muted.filter(p => p.yours), p => p)) return { expected: true, reason: 'muted' }
    if (chosen) return { expected: true, reason: 'no_music' }
    if (most(muted, p => p)) return { expected: false, reason: 'muted' }
    const music = parts.filter(p => p.kind === 'music' && !p.muted)
    if (music.length && music.every(p => p.end_us <= v.start_us + LEVEL_STEP_US)) return { expected: false, reason: 'music_ended' }
    if (most(parts.filter(p => !p.muted), p => p)) return { expected: false, reason: 'quiet_source' }
    return { expected: false, reason: most(pictures.filter(p => p.source === 'sound'), p => p) ? 'not_used' : 'no_source_sound' }
  }

  function findings(): SoundFinding[] {
    const out: SoundFinding[] = []
    const add = (code: SoundFinding['code'], severity: EditorialSeverity, from: Span, value = 0) => { out.push({ code, severity, start_us: from.start_us, end_us: from.end_us, value: Math.round(value * 10) / 10 }) }
    const whole = { start_us: 0, end_us: length_us }
    const seconds = (v: Span) => (v.end_us - v.start_us) / 1e6
    for (const v of wrong) {
      if (v.reason === 'source_missing') add('source_audio_missing', 'high', v, seconds(v))
      else if (v.reason === 'music_ended') add('music_ends_early', 'medium', v, seconds(v))
      else if (v.end_us - v.start_us >= LONG_SILENCE_US) add('unexpected_silence', v.end_us - v.start_us >= VERY_LONG_US ? 'high' : 'medium', v, seconds(v))
    }
    const share = missing_us / Math.max(1, length_us)
    if (share > MUCH_SILENCE) {
      add('excessive_silence', share > MOST_SILENCE ? 'critical' : 'high', whole, 100 * share)
      if (!parts.some(p => p.kind === 'music' && !p.muted)) add('missing_soundtrack', 'medium', whole, missing_us / 1e6)
    }
    for (const p of parts) {
      if (p.muted) continue
      const cut = p.speech.find(s => (s.start_us < p.start_us - CUT_WORD_US && s.end_us > p.start_us + CUT_WORD_US) || (s.end_us > p.end_us + CUT_WORD_US && s.start_us < p.end_us - CUT_WORD_US))
      if (cut) add('dialogue_interrupted', 'medium', p)
      if (Math.abs(p.offset_us) > DESYNC_US) add('audio_video_desync', 'high', p, p.offset_us / 1000)
    }
    const breaks = songBreaks(parts)
    if (breaks.length) add('broken_music', breaks.length >= MANY_BREAKS ? 'medium' : 'low', { start_us: breaks[0]!, end_us: breaks.at(-1)! }, breaks.length)
    const stray = voice?.flatMap((v, i) => v >= CLEAR_VOICE && !parts.some(p => !p.muted && p.kind === 'dialogue' && (!p.speech.length || p.speech.some(s => over(s, { start_us: (i - 1) * 1e6, end_us: (i + 2) * 1e6 }) > 0))) ? [i] : []) ?? []
    if (stray.length >= LEAST_STRAY) add('stray_voice', stray.length * 1e6 > MUCH_STRAY * length_us ? 'medium' : 'low', { start_us: stray[0]! * 1e6, end_us: (stray.at(-1)! + 1) * 1e6 }, stray.length)
    if (!levels) return sorted(out)
    if (jumps.length > 2) add('abrupt_audio_cut', 'low', { start_us: jumps[0]!, end_us: jumps.at(-1)! }, jumps.length)
    const heard = (test: (x: (typeof at)[number]) => boolean) => at.flatMap((x, i) => test(x) ? [levelAt(i)!] : [])
    const talk = parts.filter(p => p.kind === 'dialogue' && !p.muted).flatMap(p => { const level = mean(heard(x => x.kind === 'dialogue' && x.on.includes(p))); return level === null ? [] : [{ p, level }] })
    for (const { p, level } of talk) if (level < LOWEST_DIALOGUE_DB) add('inaudible_dialogue', 'high', p, level)
    const [low, high] = [Math.min(...talk.map(t => t.level)), Math.max(...talk.map(t => t.level))]
    if (talk.length > 1 && high - low > DIALOGUE_SPREAD_DB) add('inconsistent_dialogue_level', 'medium', talk.find(t => t.level === low)!.p, high - low)
    const music = (x: (typeof at)[number]) => x.on.some(p => p.kind === 'music')
    const [spoken, alone] = [mean(heard(x => x.kind === 'dialogue' && music(x))), mean(heard(x => x.kind === 'music'))]
    if (spoken !== null && alone !== null && spoken - alone < DIALOGUE_OVER_MUSIC_DB) add('excessive_music', 'medium', whole, spoken - alone)
    const beds = parts.filter(p => p.kind === 'ambience' && !p.muted).sort((a, b) => a.start_us - b.start_us)
    beds.slice(1).forEach((next, i) => {
      const last = beds[i]!
      if (Math.abs(next.start_us - last.end_us) > LEVEL_STEP_US) return
      const [a, b] = [last, next].map(p => mean(heard(x => x.kind === 'ambience' && x.on.includes(p))))
      if (a != null && b != null && Math.abs(a - b) > AMBIENCE_JUMP_DB) add('ambient_discontinuity', 'low', { start_us: last.start_us, end_us: next.end_us }, Math.abs(a - b))
    })
    return sorted(out)
  }
}

const RANK: Record<EditorialSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 }
const sorted = (list: SoundFinding[]) => list.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.start_us - b.start_us)

const MOST_COST = 25
const COST: Record<EditorialSeverity, number> = { critical: 0, high: 3, medium: 1.5, low: 0.5 }
/** What the sound takes from the value of a version. The silence counts by its share, and each other fault one time. */
export function soundCost({ total_us, missing_us, findings }: SoundReview): number {
  const others = new Set(findings.filter(f => !['unexpected_silence', 'excessive_silence', 'missing_soundtrack'].includes(f.code)).map(f => f.code))
  return Math.min(MOST_COST, MOST_COST * missing_us / Math.max(1, total_us) + [...others].reduce((n, c) => n + COST[findings.find(f => f.code === c)!.severity], 0))
}
