import type { FootageEvent } from './events'
import type { EditorialMoment } from './moments'
import type { Plan } from './plan'
import { profileOf } from './profile'
import { dice } from './sequence'

export const S = 1_000_000
const print = (n: number) => { const r = dice(n + 1); return Int8Array.from({ length: 64 }, () => Math.round(r() * 200 - 100)) }

export function shotOf(i: number, more: Partial<EditorialMoment> & { good?: number } = {}): EditorialMoment {
  const { good = 0.5, ...over } = more
  const room = over.room ?? { start_us: 0, end_us: 8 * S }
  return {
    id: `m${i}:0`, media_id: `m${i}`, hash: i.toString(16).padStart(64, '0'), label: '', still: false, room, ...room, peak_us: 2 * S,
    scores: { technical: 0.7, composition: good, motion: 0.5, people: null, sound: null, hook: good, closing: good }, flags: [], usable: true,
    captured_ms: null, tags: [], text: [], faces: 0, print: print(i), shape: 'portrait', width: 1080, height: 1920,
    curve: null, speech: [], voices: [], songs: [], living: null, content: 'unknown', light: 120, loud_db: -20, pan: null, actions: [], about: null, view: null, confidence: 1, version: 2, ...over,
  }
}
/** Each list is one event. */
export function footage(...groups: EditorialMoment[][]) {
  const events = groups.map((moments, index): FootageEvent => ({ index, id: `e${index}`, moments, dated: false, firm: true }))
  return { moments: groups.flat(), events, scenes: new Map(groups.flatMap((g, i) => g.map(m => [m.media_id, i] as const))) }
}
export const profile = (length_s: number, moments: readonly EditorialMoment[], events: readonly FootageEvent[]) => ({ ...profileOf({ moments, events, dated: false, rates: [30], options: { pace: 0, people: false, music: true, captions: false, steady: true, seed: 0 } }), target_us: length_s * S })
export const planOf = (...shots: Array<[number, number?, number?]>): Plan => ({ title: 'day', story: 'One day.', look: 'natural', shots: shots.map(([n, from = 0, length = 2]) => ({ moment: `m${n}:0`, from_us: from * S, length_us: length * S })) })
