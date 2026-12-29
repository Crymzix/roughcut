import type { Span } from '../library/library'
import { overlapUs, type EditorialMoment } from './moments'
import { worthOf, type Role } from './story'

/** Why a shot is longer or shorter than the usual shot of the video. */
export type Motive = 'speech' | 'action' | 'hold' | 'detail' | 'energy' | 'same_scene' | 'rare' | 'ending' | 'usual'
export interface Wanted { length_us: number; motive: Motive }

const AFTER_ACTION_US = 250_000
const AFTER_WORDS_US = 200_000
const SHORTEST = 0.55
const LONGEST = 2
const RARE = 0.7

/** The length that the content of a shot asks for. The same shot always gets the same length, and nothing is by chance. */
export function wantedFor(m: EditorialMoment, usual_us: number, { role, sameScene = false, src_in_us }: { role: Role; sameScene?: boolean; src_in_us?: number }): Wanted {
  const fit = (us: number) => Math.round(Math.max(usual_us * SHORTEST, Math.min(usual_us * LONGEST, us)))
  const from = src_in_us ?? m.start_us
  const words = m.speech.filter(p => p.end_us > from + 300_000).sort((a, b) => a.start_us - b.start_us)[0]
  if (words && words.start_us - from < usual_us) return { length_us: fit(words.end_us - Math.min(from, words.start_us) + AFTER_WORDS_US), motive: 'speech' }
  if (role === 'closing') return { length_us: fit(usual_us * 1.4), motive: 'ending' }
  const action = m.actions.filter(a => a.end_us > from).sort((a, b) => Math.abs(a.peak_us - m.peak_us) - Math.abs(b.peak_us - m.peak_us))[0]
  if (action) return { length_us: fit(action.end_us - Math.min(from, action.start_us) + AFTER_ACTION_US), motive: 'action' }
  const size = m.about?.shot
  if (sameScene) return { length_us: fit(usual_us * 0.75), motive: 'same_scene' }
  if (size === 'close-up' || size === 'detail') return { length_us: fit(usual_us * 0.7), motive: 'detail' }
  if ((m.scores.motion ?? 0) > 0.75) return { length_us: fit(usual_us * 0.75), motive: 'energy' }
  if (size === 'wide' || size === 'aerial' || ((m.scores.motion ?? 0.5) < 0.35 && (m.scores.composition ?? 0) > 0.6)) return { length_us: fit(usual_us * 1.35), motive: 'hold' }
  if (worthOf(m) > RARE) return { length_us: fit(usual_us * 1.2), motive: 'rare' }
  return { length_us: usual_us, motive: 'usual' }
}

export interface Pacing {
  median_us: number; shortest_us: number; longest_us: number
  /** How much the lengths differ, as a share of the mean. */
  spread: number
  /** The most neighbours in a row with almost the same length. */
  equal_in_a_row: number
  /** Cuts that come after the end of an action or of words. */
  motivated_cuts: number
  cuts: number
  /** The mean length of a shot in each quarter of the video. */
  curve_us: number[]
}

const NEAR = 0.08

export function pacingOf(shots: ReadonlyArray<{ moment: EditorialMoment; src_in_us: number; length_us: number }>): Pacing {
  const lengths = shots.map(s => s.length_us)
  const sorted = [...lengths].sort((a, b) => a - b)
  const mean = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length)
  let run = lengths.length ? 1 : 0
  let most = run
  for (let i = 1; i < lengths.length; i++) { run = Math.abs(lengths[i]! - lengths[i - 1]!) <= NEAR * lengths[i - 1]! ? run + 1 : 1; most = Math.max(most, run) }
  const total = lengths.reduce((a, b) => a + b, 0)
  const quarters: number[][] = [[], [], [], []]
  let at = 0
  for (const l of lengths) { quarters[Math.min(3, Math.floor(4 * (at + l / 2) / Math.max(1, total)))]!.push(l); at += l }
  const ends = (s: (typeof shots)[number], parts: readonly Span[], before: number) => { const end = s.src_in_us + s.length_us; return parts.some(p => overlapUs(p, { start_us: s.src_in_us, end_us: end }) > 0 && end >= p.end_us && end - p.end_us <= before) }
  return {
    median_us: sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0, shortest_us: sorted[0] ?? 0, longest_us: sorted.at(-1) ?? 0,
    spread: mean ? Math.round(100 * Math.sqrt(lengths.reduce((n, l) => n + (l - mean) ** 2, 0) / lengths.length) / mean) / 100 : 0,
    equal_in_a_row: most, cuts: Math.max(0, shots.length - 1), motivated_cuts: shots.slice(0, -1).filter(s => ends(s, s.moment.actions, 700_000) || ends(s, s.moment.speech, 700_000)).length,
    curve_us: quarters.map(q => q.length ? Math.round(q.reduce((a, b) => a + b, 0) / q.length) : 0),
  }
}
