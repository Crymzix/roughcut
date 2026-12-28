import type { Moved, Placed } from './placed'
import { meritOf, followsWell, likeness, WEIGHTS } from './sequence'
import { bestStart, overlapUs, type EditorialMoment } from './moments'
import type { Section } from './story'

export type OpeningHow = 'replace' | 'trim' | 'two' | 'tease' | 'highlight'
export interface OpeningPlan { how: OpeningHow; moves: Moved[]; value: number; now: number }

const LOOK_US = 1_500_000
const SHORTEST_US = 800_000
const LONGEST_WINDOW_US = 5_000_000
const TALK_US = 600_000
const MOST_CHOICES = 24
/** The value that a new opening must add before the app changes the video. */
export const BETTER_OPENING = 0.03

const talksIn = (m: EditorialMoment, start_us: number, length_us: number) => m.speech.reduce((n, p) => n + overlapUs(p, { start_us, end_us: start_us + length_us }), 0)

/** How well a video starts with these shots: the interest of the first seconds, whole actions, whole phrases, and the change to the next shot. */
export function openingValue(shots: readonly Placed[], next: Placed | undefined, section: Section): number {
  const one = (p: Placed) => {
    const m = p.moment
    const end = p.src_in_us + p.length_us
    const merit = meritOf(m, section, WEIGHTS)
    const soon = m.still ? 0.4 : m.peak_us >= p.src_in_us && m.peak_us <= p.src_in_us + LOOK_US ? 1 : m.peak_us > p.src_in_us && m.peak_us < end ? 0.5 : 0
    const cut = m.actions.some(a => (a.start_us < p.src_in_us && p.src_in_us < a.peak_us) || (a.start_us < end && end < a.peak_us)) ? 1 : 0
    const words = m.speech.some(s => (p.src_in_us > s.start_us + 80_000 && p.src_in_us < s.end_us - 80_000) || (end > s.start_us + 80_000 && end < s.end_us - 80_000)) ? 1 : 0
    return merit + 0.08 * soon - 0.08 * cut - 0.12 * words
  }
  const [first, second] = shots as [Placed, Placed?]
  const value = second ? 0.7 * one(first) + 0.3 * one(second) : one(first)
  const follower = second ?? next
  return value + (follower ? 0.06 * (followsWell(first.moment, follower.moment, likeness()(first.moment, follower.moment)) - 0.5) : 0)
}

/**
 * Better ways to fill the time of the first clip, best first. The length of the video and all other places stay.
 * `free` says which clips the app can change, and `allows` says if the story keeps its events.
 */
export function openingsFor({ timeline, free, moments, section, grid, allows }: {
  timeline: readonly Placed[]; free: readonly boolean[]; moments: readonly EditorialMoment[]; section: Section
  grid: (us: number) => number; allows: (moves: readonly Moved[]) => boolean
}): OpeningPlan[] {
  const first = timeline[0]
  if (!first || !free[0] || first.length_us > LONGEST_WINDOW_US) return []
  const same = likeness()
  const room = (m: EditorialMoment) => m.still ? Infinity : m.room.end_us - m.room.start_us
  const used = (m: EditorialMoment) => timeline.some(p => p.moment.media_id === m.media_id && (m.still || overlapUs(m.room, { start_us: p.src_in_us, end_us: p.src_in_us + p.length_us }) > 0)) || timeline.some(p => same(p.moment, m))
  const next = timeline[1]
  const total = first.length_us
  const now = openingValue([first], next, section)
  const speaks = talksIn(first.moment, first.src_in_us, total) >= TALK_US && first.moment.faces > 0
  const place = (moment: EditorialMoment, length_us: number): Placed => ({ moment, length_us, src_in_us: bestStart(moment, length_us) })
  const soon = (moment: EditorialMoment, length_us: number): Placed => {
    if (moment.still) return { moment, length_us, src_in_us: 0 }
    const last = moment.room.end_us - length_us
    const from = moment.actions.find(a => a.peak_us === moment.peak_us)?.start_us ?? moment.peak_us - LOOK_US / 2
    return { moment, length_us, src_in_us: Math.round(Math.min(last, Math.max(moment.room.start_us, from))) }
  }
  const unused = moments.filter(m => m.usable && !used(m) && room(m) >= SHORTEST_US).sort((a, b) => meritOf(b, section, WEIGHTS) - meritOf(a, section, WEIGHTS)).slice(0, MOST_CHOICES)
  const plans: OpeningPlan[] = []
  const add = (how: OpeningHow, shots: Placed[], more: Moved[] = []) => {
    if (speaks && talksIn(shots[0]!.moment, shots[0]!.src_in_us, shots[0]!.length_us) < TALK_US) return
    plans.push({ how, moves: [{ index: 0, shots }, ...more], value: openingValue(shots, next, section), now })
  }
  for (const m of unused) if (room(m) >= total) { add('replace', [place(m, total)]); add('replace', [soon(m, total)]) }
  if (!first.moment.still && room(first.moment) > total) add('trim', [soon(first.moment, total)])
  if (total >= 2 * SHORTEST_US) {
    const short = grid(Math.max(SHORTEST_US, Math.min(total - SHORTEST_US, total * 0.45)))
    const rest = total - short
    for (const m of unused) if (room(m) >= short) {
      add('tease', [soon(m, short), { ...first, length_us: rest }])
      for (const n of unused) if (n !== m && room(n) >= rest && !same(m, n)) { add('two', [soon(m, short), place(n, rest)]); break }
    }
  }
  timeline.forEach((p, i) => {
    if (i < 2 || i >= timeline.length - 1 || !free[i] || room(p.moment) < total || room(first.moment) < p.length_us) return
    add('highlight', [soon(p.moment, total)], [{ index: i, shots: [place(first.moment, p.length_us)] }])
  })
  return plans.filter(p => p.value >= now + BETTER_OPENING && allows(p.moves)).sort((a, b) => b.value - a.value)
}
