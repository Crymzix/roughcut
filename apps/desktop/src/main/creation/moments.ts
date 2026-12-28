import { isUsable, scoreLimit } from '../library/usable'
import type { StoredSegment } from '../library/store'
import { vectorOf } from '../library/similar'
import type { Span } from '../library/library'
import { STEP_US, type Signals } from './signals'

export const MOMENTS_VERSION = 1

export type FlagCode = 'black' | 'dark' | 'blown_out' | 'blurred' | 'shaky' | 'frozen' | 'screen_or_document' | 'low_score' | 'too_short'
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
  light: number | null
  loud_db: number | null
  confidence: number
  version: number
}

export interface Clip {
  media_id: string; hash: string; label: string; still: boolean; width: number; height: number; length_us: number
  captured_ms: number | null
  segments: readonly StoredSegment[]
  signals: Signals | null
  speech: readonly Span[]
  /** What a local model wrote about each part, when the user has such a model. */
  opinions: ReadonlyArray<Span & { opening: number; ending: number }>
}

const SHORTEST_MOMENT_US = 700_000
const BEST_PART_US = 3_000_000
const HANDLE_US = 150_000
const SHAKE_LIMIT = 0.028
const DARK = 22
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

/** The start of the best part with this length inside the shot. */
export function bestStart(m: Pick<EditorialMoment, 'room' | 'curve' | 'speech' | 'peak_us' | 'still'>, length_us: number): number {
  const { start_us, end_us } = m.room
  if (m.still) return start_us
  const last = Math.max(start_us, end_us - length_us)
  if (!m.curve?.length) return Math.min(last, Math.max(start_us, Math.round(m.peak_us - length_us / 2)))
  const cutsSpeech = (t: number) => m.speech.some(p => t > p.start_us + 80_000 && t < p.end_us - 80_000) ? 0.3 : 0
  let best = start_us
  let high = -Infinity
  for (let t = start_us; ; t = Math.min(last, t + STEP_US)) {
    const from = Math.round((t - start_us) / STEP_US)
    const part = m.curve.slice(from, Math.max(from + 1, Math.round((t + length_us - start_us) / STEP_US)))
    const middle = 1 - Math.abs(t + length_us / 2 - m.peak_us) / (end_us - start_us + 1)
    const value = mean(part) + 0.4 * Math.min(...part) + 0.12 * middle - cutsSpeech(t) - cutsSpeech(t + length_us)
    if (value > high + 1e-9) { high = value; best = t }
    if (t >= last) break
  }
  return best
}

export function momentsOf(clips: readonly Clip[]): EditorialMoment[] {
  const measured = clips.flatMap(c => c.signals ? [c.signals] : [])
  const usualChange = at(measured.flatMap(s => s.change), 0.9) || 0.05
  const usualSharp = at(measured.flatMap(s => s.sharp), 0.75) || 1
  const limit = scoreLimit(clips.flatMap(c => c.segments))
  return clips.flatMap(clip => {
    const { signals: s } = clip
    const shake = s && shakeOf(s)
    const usualSound = s?.sound ? at(s.sound, 0.5) : null
    return clip.segments.flatMap((segment): EditorialMoment[] => {
      const flags: Flag[] = []
      const flag = (code: FlagCode, value: number) => { flags.push({ code, value: Math.round(value * 1000) / 1000 }) }
      const inside = segment.end_us - segment.start_us > 4 * HANDLE_US ? HANDLE_US : 0
      const room = clip.still ? { start_us: 0, end_us: 0 }
        : { start_us: segment.start_us + (segment.start_us > 0 ? inside : 0), end_us: segment.end_us - (segment.end_us < clip.length_us ? inside : 0) }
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
      let loud: number | null = null
      if (s && shake && part(s.light).length) {
        const sharp = part(s.sharp).map(v => clamp(v / usualSharp))
        const steady = part(shake).map(v => clamp(1 - v / (2 * SHAKE_LIMIT)))
        const open = part(s.light).map((v, i) => clamp(1 - Math.max(0, DARK - v) / DARK - 2 * part(s.clipped)[i]!))
        // A shaking camera changes the picture too, but it is not action.
        const active = part(s.change).map((v, i) => clamp(v / usualChange) * steady[i]!)
        const heard = s.sound && usualSound !== null ? part(s.sound).map(v => clamp((v - usualSound) / 18)) : null
        curve = sharp.map((v, i) => 0.35 * v + 0.25 * steady[i]! + 0.15 * open[i]! + 0.18 * active[i]! + 0.07 * (heard?.[i] ?? 0))
        technical = clamp(0.4 * mean(sharp) + 0.35 * mean(steady) + 0.25 * mean(open))
        motion = clamp(mean(active))
        sound = heard && mean(heard)
        light = Math.round(mean(part(s.light)))
        loud = s.sound && part(s.sound).length ? Math.round(10 * Math.log10(mean(part(s.sound).map(v => 10 ** (v / 10)))) * 10) / 10 : null
        const interest = active.map((v, i) => 0.6 * v + 0.4 * (heard?.[i] ?? 0) + 0.3 * curve![i]!)
        peak_us = Math.round((from + interest.indexOf(Math.max(...interest)) + 0.5) * STEP_US)
        if (light < DARK) flag(light < 8 ? 'black' : 'dark', light)
        if (light > BLOWN) flag('blown_out', light)
        if (mean(sharp) < 0.3) flag('blurred', mean(sharp))
        if (mean(part(shake)) > SHAKE_LIMIT) flag('shaky', mean(part(shake)))
        if (part(s.change).slice(1).every(v => v < FROZEN) && part(s.change).length > 8) flag('frozen', mean(part(s.change)))
      } else if (segment.flags.includes('black')) flag('black', segment.brightness ?? 0)
      if (segment.utility) flag('screen_or_document', 1)
      if (segment.quality !== null && segment.quality < limit) flag('low_score', segment.quality)
      if (!clip.still && room.end_us - room.start_us < SHORTEST_MOMENT_US) flag('too_short', (room.end_us - room.start_us) / 1e6)

      const composition = segment.quality === null ? null : clamp((segment.quality + 1) / 2)
      const people = segment.print === null ? null : segment.faces > 0 ? clamp(0.6 + 0.1 * segment.faces) : 0
      const opinion = clip.opinions.find(o => o.start_us === segment.start_us && o.end_us === segment.end_us)
      const parts = known([composition, technical, motion, sound, people])
      const lively = known([motion, sound])
      const base = parts.length ? mean(parts) : null
      const hook = opinion ? opinion.opening : base === null ? null : clamp(0.35 * (composition ?? base) + 0.35 * (lively.length ? Math.max(...lively) : base) + 0.15 * (people ?? base) + 0.15 * (technical ?? base))
      const closing = opinion ? opinion.ending : base === null ? null : clamp(0.5 * (composition ?? base) + 0.25 * (technical ?? base) + 0.25 * (1 - (motion ?? 0.5)))
      const moment: EditorialMoment = {
        id: `${clip.media_id}:${segment.start_us}`, media_id: clip.media_id, hash: clip.hash, label: clip.label, still: clip.still,
        room, start_us: room.start_us, end_us: room.end_us, peak_us: Math.min(room.end_us, Math.max(room.start_us, peak_us)),
        scores: { technical, composition, motion, people, sound, hook, closing },
        flags, usable: isUsable(segment, limit) && !flags.some(f => ['black', 'blown_out', 'blurred', 'too_short', 'screen_or_document'].includes(f.code)),
        captured_ms: clip.captured_ms, tags: segment.tags.map(t => t.name), text: segment.text, faces: segment.faces, print: vectorOf(segment.print),
        shape: clip.width > clip.height * 1.1 ? 'landscape' : clip.height > clip.width * 1.1 ? 'portrait' : 'square', width: clip.width, height: clip.height,
        curve, speech, light, loud_db: loud, confidence: parts.length / 5, version: MOMENTS_VERSION,
      }
      if (!clip.still) {
        const length = Math.min(BEST_PART_US, room.end_us - room.start_us)
        moment.start_us = bestStart(moment, length)
        moment.end_us = moment.start_us + length
      }
      return [moment]
    })
  })
}
