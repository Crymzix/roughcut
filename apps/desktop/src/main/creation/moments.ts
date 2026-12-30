import { isUsable, scoreLimit } from '../library/usable'
import type { StoredSegment } from '../library/store'
import { vectorOf } from '../library/similar'
import type { Span } from '../library/library'
import type { SHOT_SIZES } from '../ai/describer'
import { songsIn, voicesIn } from './audioRegions'
import { STEP_US, type Signals } from './signals'
import { contentOf, isPhoto, livingIn, type ContentKind, type SourceContent } from './sourceContent'

export const MOMENTS_VERSION = 4

export type FlagCode = 'black' | 'dark' | 'blown_out' | 'blurred' | 'shaky' | 'fast_pan' | 'frozen' | 'screen_or_document' | 'low_score' | 'too_short'
export interface Flag { code: FlagCode; value: number }

/** 0 to 1. Null means that the app did not measure it, never that it is bad. */
export interface MomentScores {
  technical: number | null
  composition: number | null
  motion: number | null
  people: number | null
  sound: number | null
  hook: number | null
  closing: number | null
}

/** One movement: `start` is where it begins, `peak` is where it is strongest, `end` is where it settles. */
export interface Action { start_us: number; peak_us: number; end_us: number }
/** What a model wrote about the shot. An empty value means that the model did not say it. */
export interface About { text: string; activities: string[]; objects: string[]; setting: string; shot: (typeof SHOT_SIZES)[number] | null }

export interface EditorialMoment {
  id: string
  media_id: string
  hash: string
  label: string
  still: boolean
  /** The full shot. A cut can use each part of it. */
  room: Span
  /** The best part of the shot. */
  start_us: number
  end_us: number
  peak_us: number
  scores: MomentScores
  flags: Flag[]
  usable: boolean
  captured_ms: number | null
  tags: string[]
  text: string[]
  faces: number
  print: Int8Array | null
  shape: 'portrait' | 'landscape' | 'square'
  width: number
  height: number
  /** How good each step of `room` is, or null without a measurement. */
  curve: number[] | null
  speech: Span[]
  /** Where a voice or a song can be heard, also without words. Null: the app does not know, so nothing here can be background sound. */
  voices: Span[] | null
  /** The music of the place, which is part of the recording. */
  songs: Span[]
  /** The share of the time in which something moves without the camera. Null: not measured. */
  living: number | null
  content: ContentKind
  light: number | null
  loud_db: number | null
  /** The direct movement of the camera for each step, as a share of the picture. Positive is one direction, negative the other. */
  pan: number | null
  actions: Action[]
  about: About | null
  /** A unit vector of the picture from a local model, for the comparison of scenes. */
  view: Float32Array | null
  confidence: number
  version: number
}

export interface Clip {
  media_id: string; hash: string; label: string; still: boolean; width: number; height: number; length_us: number
  captured_ms: number | null
  segments: readonly StoredSegment[]
  signals: Signals | null
  speech: readonly Span[]
  /** The app has a complete transcript, which can be empty. */
  transcribed?: boolean
  /** What a model wrote about each part, when the user has such a model. `peak_us` is the best instant that it saw. */
  opinions: ReadonlyArray<Span & { opening: number; ending: number; peak_us?: number; about?: About }>
  views?: ReadonlyArray<{ at_us: number; vector: Float32Array }>
}

const SHORTEST_MOMENT_US = 700_000
const BEST_PART_US = 3_000_000
const HANDLE_US = 150_000
const SHAKE_LIMIT = 0.028
export const DARK = 22
const BLOWN = 238
const FROZEN = 0.0008

const clamp = (v: number) => Math.min(1, Math.max(0, v))
const mean = (v: readonly number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0
const at = (v: readonly number[], share: number) => v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * share))]! : 0
const known = (v: ReadonlyArray<number | null>) => v.filter((x): x is number => x !== null)
export const overlapUs = (a: Span, b: Span) => Math.max(0, Math.min(a.end_us, b.end_us) - Math.max(a.start_us, b.start_us))

/** How abruptly the camera changes its movement. A smooth pan has a low value. */
function shakeOf(s: Signals): number[] {
  const jerk = s.pan_x.map((x, i) => i === 0 ? 0 : Math.hypot(x - s.pan_x[i - 1]!, s.pan_y[i]! - s.pan_y[i - 1]!))
  return jerk.map((_, i) => mean(jerk.slice(Math.max(0, i - 2), i + 3)))
}

const ACTION = 0.45
const SETTLED = 0.2
const LEAD_US = 250_000
const LONGEST_ACTION_US = 4_000_000
const LEAST_BETWEEN_US = 1_500_000

/** Movements that stand out from the shot around them. A shot with even movement has no action, because each cut in it is fine. */
export function actionsIn(active: readonly number[], from_us: number): Action[] {
  const smooth = active.map((_, i) => mean(active.slice(Math.max(0, i - 1), i + 2)))
  const usual = at(smooth, 0.4)
  const out: Action[] = []
  const most = Math.round(LONGEST_ACTION_US / 2 / STEP_US)
  for (let i = 0; i < smooth.length; i++) {
    const v = smooth[i]!
    if (v < ACTION || v < usual + 0.3 || v < (smooth[i - 1] ?? 0) || v < (smooth[i + 1] ?? 0)) continue
    const calm = Math.max(SETTLED, usual + 0.25 * (v - usual))
    let a = i
    let b = i
    while (a > 0 && smooth[a - 1]! > calm && i - a < most) a--
    while (b < smooth.length - 1 && smooth[b + 1]! > calm && b - i < most) b++
    const action = { start_us: from_us + a * STEP_US, peak_us: from_us + Math.round((i + 0.5) * STEP_US), end_us: from_us + (b + 1) * STEP_US }
    const last = out.at(-1)
    if (!last || action.start_us >= last.end_us) out.push(action)
    else if (v > smooth[Math.floor((last.peak_us - from_us) / STEP_US)]!) out[out.length - 1] = { ...action, start_us: Math.min(last.start_us, action.start_us) }
    i = b
  }
  return out
}

/** Splits a long shot between two movements that have calm time between them. */
function splitActions(room: Span, actions: readonly Action[]): Span[] {
  const cuts: number[] = []
  let from = room.start_us
  actions.slice(1).forEach((next, i) => {
    const last = actions[i]!
    if (next.start_us - last.end_us < LEAST_BETWEEN_US) return
    const cut = Math.round((last.end_us + next.start_us) / 2)
    if (cut - from >= 2_000_000 && room.end_us - cut >= 2_000_000) { cuts.push(cut); from = cut }
  })
  return [room.start_us, ...cuts].map((start_us, i) => ({ start_us, end_us: cuts[i] ?? room.end_us }))
}

/** The same moment, limited to one part of its file. */
export function partOf(m: EditorialMoment, room: { start_us: number; end_us: number }): EditorialMoment {
  return { ...m, room, curve: m.curve?.slice(Math.round((room.start_us - m.room.start_us) / STEP_US)) ?? m.curve }
}

/** The start of the best part with this length inside the shot. */
export function bestStart(m: Pick<EditorialMoment, 'room' | 'curve' | 'speech' | 'peak_us' | 'still' | 'actions'>, length_us: number): number {
  const { start_us, end_us } = m.room
  if (m.still) return start_us
  const last = Math.max(start_us, end_us - length_us)
  if (!m.curve?.length) return Math.min(last, Math.max(start_us, Math.round(m.peak_us - length_us / 2)))
  const cutsSpeech = (t: number) => m.speech.some(p => t > p.start_us + 80_000 && t < p.end_us - 80_000) ? 0.3 : 0
  const cutsAction = (t: number) => m.actions.reduce((n, a) => {
    const end = t + length_us
    if (a.end_us - a.start_us + LEAD_US > length_us) return n
    const noStart = t > a.start_us - LEAD_US / 2 && t < a.peak_us
    const noEnd = end > a.start_us + STEP_US && end < a.end_us
    return n + (noStart ? 0.25 : 0) + (noEnd ? 0.35 : 0)
  }, 0)
  let best = start_us
  let high = -Infinity
  for (let t = start_us; ; t = Math.min(last, t + STEP_US)) {
    const from = Math.round((t - start_us) / STEP_US)
    const part = m.curve.slice(from, Math.max(from + 1, Math.round((t + length_us - start_us) / STEP_US)))
    const middle = 1 - Math.abs(t + length_us / 2 - m.peak_us) / (end_us - start_us + 1)
    const value = mean(part) + 0.4 * Math.min(...part) + 0.12 * middle - cutsSpeech(t) - cutsSpeech(t + length_us) - cutsAction(t)
    if (value > high + 1e-9) { high = value; best = t }
    if (t >= last) break
  }
  return best
}

export function contentOfClip(clip: Clip): SourceContent {
  const heard = voicesIn({ kinds: clip.signals?.kinds ?? null, transcribed: !!clip.transcribed, phrases: clip.speech })
  return contentOf({
    still: clip.still, signals: clip.signals, faces: clip.segments.length ? clip.segments.filter(s => s.faces > 0).length / clip.segments.length : 0,
    spoken: heard && clip.length_us ? clip.speech.reduce((n, p) => n + p.end_us - p.start_us, 0) / clip.length_us : null,
  })
}

/** Shares of the picture side in one step. At the second speed, a detail crosses the picture in 2.5 seconds, and the shutter smears it. */
const CALM_PAN = 0.02
const SMEARED_PAN = 0.05
const calmIn = (s: Signals): number[] => s.pan_x.map((x, i) => clamp((SMEARED_PAN - Math.hypot(x, s.pan_y[i] ?? 0)) / (SMEARED_PAN - CALM_PAN)))

export function momentsOf(clips: readonly Clip[]): EditorialMoment[] {
  const measured = clips.flatMap(c => c.signals ? [c.signals] : [])
  const usualChange = at(measured.flatMap(s => s.change), 0.9) || 0.05
  const usualSharp = at(measured.flatMap(s => s.sharp), 0.75) || 1
  const limit = scoreLimit(clips.flatMap(c => c.segments))
  return clips.flatMap(clip => {
    const { signals: s } = clip
    const shake = s && shakeOf(s)
    const calm = s && calmIn(s)
    const content = contentOfClip(clip)
    const voices = voicesIn({ kinds: s?.kinds ?? null, transcribed: !!clip.transcribed, phrases: clip.speech })
    const songs = songsIn(s?.kinds ?? null)
    const usualSound = s?.sound ? at(s.sound, 0.5) : null
    return clip.segments.flatMap((segment): EditorialMoment[] => {
      const inside = segment.end_us - segment.start_us > 4 * HANDLE_US ? HANDLE_US : 0
      const whole = clip.still ? { start_us: 0, end_us: 0 }
        : { start_us: segment.start_us + (segment.start_us > 0 ? inside : 0), end_us: segment.end_us - (segment.end_us < clip.length_us ? inside : 0) }
      const first = Math.floor(whole.start_us / STEP_US)
      const found = s && shake && !clip.still
        ? actionsIn(s.change.slice(first, Math.floor(whole.end_us / STEP_US)).map((v, i) => clamp(v / usualChange) * clamp(1 - shake[first + i]! / (2 * SHAKE_LIMIT))), first * STEP_US) : []
      return splitActions(whole, found).flatMap((room): EditorialMoment[] => {
      const actions = found.filter(a => a.peak_us >= room.start_us && a.peak_us < room.end_us)
      const flags: Flag[] = []
      const flag = (code: FlagCode, value: number) => { flags.push({ code, value: Math.round(value * 1000) / 1000 }) }
      const from = Math.floor(room.start_us / STEP_US)
      const to = Math.max(from + 1, Math.floor(room.end_us / STEP_US))
      const part = (v: readonly number[]) => v.slice(from, to)
      const speech = clip.speech.filter(p => overlapUs(p, room) > 0)

      let curve: number[] | null = null
      let peak_us = clip.still ? 0 : segment.keyframe_us
      let technical = segment.sharpness === null && segment.brightness === null ? null : clamp(0.6 + (segment.flags.length ? -0.3 : 0))
      let motion: number | null = segment.motion === null ? null : clamp(segment.motion)
      let sound: number | null = null
      let light = segment.brightness
      let pan: number | null = null
      let loud: number | null = null
      if (s && shake && calm && part(s.light).length) {
        const sharp = part(s.sharp).map(v => clamp(v / usualSharp))
        const steady = part(shake).map(v => clamp(1 - v / (2 * SHAKE_LIMIT)))
        const open = part(s.light).map((v, i) => clamp(1 - Math.max(0, DARK - v) / DARK - 2 * part(s.clipped)[i]!))
        // A shaking camera changes the picture too, but it is not action.
        const active = part(s.change).map((v, i) => clamp(v / usualChange) * steady[i]!)
        const heard = s.sound && usualSound !== null ? part(s.sound).map(v => clamp((v - usualSound) / 18)) : null
        curve = sharp.map((v, i) => 0.35 * v + 0.25 * steady[i]! + 0.15 * open[i]! + 0.18 * active[i]! + 0.07 * (heard?.[i] ?? 0) - 0.5 * (1 - part(calm)[i]!))
        technical = clamp(0.4 * mean(sharp) + 0.35 * mean(steady) + 0.25 * mean(open)) * (0.5 + 0.5 * mean(part(calm)))
        motion = clamp(mean(active))
        sound = heard && mean(heard)
        light = Math.round(mean(part(s.light)))
        pan = Math.round(mean(part(s.pan_x)) * 10_000) / 10_000
        loud = s.sound && part(s.sound).length ? Math.round(10 * Math.log10(mean(part(s.sound).map(v => 10 ** (v / 10)))) * 10) / 10 : null
        const interest = active.map((v, i) => 0.6 * v + 0.4 * (heard?.[i] ?? 0) + 0.3 * curve![i]!)
        peak_us = Math.round((from + interest.indexOf(Math.max(...interest)) + 0.5) * STEP_US)
        if (light < DARK) flag(light < 8 ? 'black' : 'dark', light)
        if (light > BLOWN) flag('blown_out', light)
        if (mean(sharp) < 0.3) flag('blurred', mean(sharp))
        if (mean(part(shake)) > SHAKE_LIMIT) flag('shaky', mean(part(shake)))
        if (!clip.still && mean(part(calm)) < 0.35) flag('fast_pan', 1 - mean(part(calm)))
        if (part(s.change).slice(1).every(v => v < FROZEN) && part(s.change).length > 8) flag('frozen', mean(part(s.change)))
      } else if (segment.flags.includes('black')) flag('black', segment.brightness ?? 0)
      if (segment.utility) flag('screen_or_document', 1)
      if (segment.quality !== null && segment.quality < limit) flag('low_score', segment.quality)
      if (!clip.still && room.end_us - room.start_us < SHORTEST_MOMENT_US) flag('too_short', (room.end_us - room.start_us) / 1e6)

      const living = clip.still ? 0 : livingIn(s, room)
      // The change of a photo comes only from the move over it.
      if (motion !== null && !clip.still && isPhoto(content)) motion = 0
      const composition = segment.quality === null ? null : clamp((segment.quality + 1) / 2)
      const people = segment.print === null ? null : segment.faces > 0 ? clamp(0.6 + 0.1 * segment.faces) : 0
      const opinion = clip.opinions.find(o => o.start_us === segment.start_us && o.end_us === segment.end_us)
      if (opinion?.peak_us !== undefined && opinion.peak_us >= room.start_us && opinion.peak_us <= room.end_us) peak_us = opinion.peak_us
      const parts = known([composition, technical, motion, sound, people])
      const lively = known([motion, sound])
      const base = parts.length ? mean(parts) : null
      const hook = opinion ? opinion.opening : base === null ? null : clamp(0.35 * (composition ?? base) + 0.35 * (lively.length ? Math.max(...lively) : base) + 0.15 * (people ?? base) + 0.15 * (technical ?? base))
      const closing = opinion ? opinion.ending : base === null ? null : clamp(0.5 * (composition ?? base) + 0.25 * (technical ?? base) + 0.25 * (1 - (motion ?? 0.5)))
      // Technical faults of a rare moment can be worth it, so a person who reacts or speaks saves a low picture score.
      const matters = (opinion?.opening ?? 0) >= 0.8 || (segment.faces > 0 && (speech.length > 0 || (sound ?? 0) >= 0.5))
      const moment: EditorialMoment = {
        id: `${clip.media_id}:${room.start_us === whole.start_us ? segment.start_us : room.start_us}`, media_id: clip.media_id, hash: clip.hash, label: clip.label, still: clip.still,
        room, start_us: room.start_us, end_us: room.end_us, peak_us: Math.min(room.end_us, Math.max(room.start_us, peak_us)),
        scores: { technical, composition, motion, people, sound, hook, closing },
        flags, usable: isUsable(segment, matters ? -Infinity : limit) && !flags.some(f => ['black', 'blown_out', 'blurred', 'too_short', 'screen_or_document'].includes(f.code)),
        captured_ms: clip.captured_ms, tags: segment.tags.map(t => t.name), text: segment.text, faces: segment.faces, print: vectorOf(segment.print),
        shape: clip.width > clip.height * 1.1 ? 'landscape' : clip.height > clip.width * 1.1 ? 'portrait' : 'square', width: clip.width, height: clip.height,
        curve, speech, voices, songs, living, content: content.kind, light, loud_db: loud, pan, actions, about: opinion?.about ?? null, view: viewOf(clip.views?.filter(v => clip.still || (v.at_us >= segment.start_us && v.at_us <= segment.end_us)) ?? []), confidence: parts.length / 5, version: MOMENTS_VERSION,
      }
      if (!clip.still) {
        const length = Math.min(BEST_PART_US, room.end_us - room.start_us)
        moment.start_us = bestStart(moment, length)
        moment.end_us = moment.start_us + length
      }
      return [moment]
      })
    })
  })
}

/** One unit vector for several pictures. */
export function viewOf(views: ReadonlyArray<{ vector: Float32Array }>): Float32Array | null {
  if (!views.length) return null
  const sum = new Float32Array(views[0]!.vector.length)
  for (const { vector } of views) vector.forEach((v, i) => { sum[i]! += v })
  const length = Math.hypot(...sum)
  return length ? sum.map(v => v / length) : null
}
