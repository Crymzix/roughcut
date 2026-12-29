import type { PlanChange } from '../../shared/creation'
import { checked, hybridPlanOf, sceneKey, type CreativeConstraint, type HybridCreativePlan, type Known, type Refused } from './creativeConstraints'
import { cutsToBeats, frameToUs, shareFrames, usToFrames, type LengthLimits } from './frames'
import { bestStart, overlapUs, type EditorialMoment } from './moments'
import { wantedFor } from './pacing'
import { MOST_LONGER, type Plan } from './plan'
import type { ProjectProfile } from './profile'
import { followsWell, likeness, mostOf, type Sequence } from './sequence'
import { heard } from './soundBeds'
import { worthOf, type Role } from './story'

export interface Change { code: PlanChange; moment: string; by: string | null }
export interface Hybrid { sequence: Sequence; plan: HybridCreativePlan; changes: Change[]; refused: Refused[]; unmet: CreativeConstraint[] }

const SHORTEST_US = 700_000
const SHORTEST_VIDEO_US = 3_000_000
const BEAT_REACH_US = 200_000
const MOST_IN_A_ROW = 3
const LEAST_KEPT = 0.6
const MOST_ADDED = 3
/** A shot without words or an action does not hold a viewer for longer. */
const MOST_QUIET_US = 4_000_000
const BREATH_US = 150_000
const EVEN = 0.08
const OTHER_VIEW = 0.75
const LONG_RUN = 4

interface Item { moment: EditorialMoment; from_us: number; length_us: number }

/**
 * Makes the exact cut from the story of the director. The order, the opening, the ending and the good shots stay.
 * The app replaces only a shot with a fault that it can name, by footage of the same scene, and says why.
 */
export function optimize(plan: Plan, known: Known, profile: ProjectProfile, about: {
  exact: boolean
  beats_us?: readonly number[] | undefined
  music: boolean
  /** Events that the video must show, best first. */
  important?: readonly string[]
  /** The share of the time that the crop keeps the subject, for the files where the app knows it. */
  kept?: ReadonlyMap<string, number>
  extra?: readonly CreativeConstraint[]
}): Hybrid | null {
  const { fps } = profile
  const hybrid = hybridPlanOf(plan, known, profile.target_us)
  if (!hybrid) return null
  const at = new Map(known.moments.map(m => [m.id, m]))
  const { kept: rules, refused } = checked([...hybrid.constraints, ...about.extra ?? []], new Set(at.keys()))
  hybrid.constraints = rules
  const has = (type: CreativeConstraint['type'], id: string, strength?: CreativeConstraint['strength']) => rules.some(c => c.type === type && c.moments.includes(id) && (!strength || c.strength === strength))
  const banned = new Set(rules.filter(c => c.type === 'must_exclude').flatMap(c => c.moments))
  const same = likeness()
  const key = (m: EditorialMoment) => sceneKey(m, known)
  const changes: Change[] = []
  const badCrop = (m: EditorialMoment) => (about.kept?.get(m.media_id) ?? 1) < LEAST_KEPT
  const items: Item[] = plan.shots.flatMap(s => { const moment = at.get(s.moment); return moment ? [{ moment, from_us: s.from_us, length_us: s.length_us }] : [] })

  const value = (m: EditorialMoment, last: EditorialMoment | undefined, next: EditorialMoment | undefined) =>
    worthOf(m) + (about.music || !heard(m) ? 0 : 0.15) + 0.2 * (last ? followsWell(last, m, same(last, m)) : 0.5) + 0.2 * (next ? followsWell(m, next, same(m, next)) : 0.5)
  /** 0 to 1: how much two shots belong together, so how much a shot between them breaks. */
  const joined = (a: EditorialMoment | undefined, b: EditorialMoment | undefined) => !a || !b ? 0 : key(a) === key(b) ? 1 : a.view && b.view ? Math.max(0, a.view.reduce((n, v, i) => n + v * b.view![i]!, 0)) : 0
  const others = (index: number) => items.filter((_, i) => i !== index).map(i => i.moment)
  const free = (m: EditorialMoment, used: readonly EditorialMoment[]) => m.usable && !banned.has(m.id) && !badCrop(m) && !used.some(u => u.media_id === m.media_id || same(u, m))
  const instead = (index: number) => {
    const { moment } = items[index]!
    const used = [...others(index), moment]
    return known.moments.filter(m => key(m) === key(moment) && free(m, used) && mostOf(m) >= SHORTEST_US)
      .sort((a, b) => value(b, items[index - 1]?.moment, items[index + 1]?.moment) - value(a, items[index - 1]?.moment, items[index + 1]?.moment) || a.id.localeCompare(b.id))[0] ?? null
  }
  const fix = (index: number, code: PlanChange, { drop }: { drop: boolean }): boolean => {
    const old = items[index]!
    const next = instead(index)
    if (next) items[index] = { moment: next, from_us: bestStart(next, Math.min(old.length_us, mostOf(next))), length_us: Math.min(old.length_us, mostOf(next)) }
    else if (drop && items.length > 2) items.splice(index, 1)
    else return false
    changes.push({ code, moment: old.moment.id, by: next?.id ?? null })
    return !next
  }

  for (let i = 0; i < items.length; i++) {
    const { moment: m } = items[i]!
    const wanted = has('must_include', m.id, 'required') || has('preserve_dialogue', m.id, 'required')
    const code: PlanChange | null = banned.has(m.id) ? 'not_wanted' : !m.usable ? 'unusable' : items.slice(0, i).some(o => same(o.moment, m)) ? 'repeat' : !wanted && badCrop(m) ? 'crop' : null
    if (code && fix(i, code, { drop: code !== 'crop' })) i--
  }

  // One scene that goes on for too long loses its weakest shots, and never its words. A shot with its own action or another view tells more, so it can stay.
  const repeats = (x: Item, run: readonly Item[]) => !x.moment.actions.some(a => a.peak_us >= x.from_us && a.peak_us <= x.from_us + x.length_us)
    && run.some(o => o !== x && (!x.moment.view || !o.moment.view || x.moment.view.reduce((n, v, k) => n + v * o.moment.view![k]!, 0) > OTHER_VIEW))
  for (let i = 0; i < items.length;) {
    let j = i + 1
    while (j < items.length && key(items[j]!.moment) === key(items[i]!.moment)) j++
    const most = rules.find(c => c.type === 'maximum_repetition' && c.moments.includes(items[i]!.moment.id))?.most ?? MOST_IN_A_ROW
    while (j - i > most && new Set(items.map(x => key(x.moment))).size > 1) {
      const weak = items.slice(i, j).filter(x => !has('must_include', x.moment.id, 'required') && !has('preserve_dialogue', x.moment.id) && repeats(x, items.slice(i, j))).sort((a, b) => worthOf(a.moment) - worthOf(b.moment))[0]
      if (!weak) break
      items.splice(items.indexOf(weak), 1)
      changes.push({ code: 'saturated', moment: weak.moment.id, by: null })
      j--
    }
    i = j
  }

  const eventOf = (m: EditorialMoment) => known.events.find(e => e.moments.some(x => x.id === m.id))
  let added = 0
  for (const id of about.important ?? []) {
    const event = known.events.find(e => e.id === id)
    if (!event || added >= MOST_ADDED || items.some(x => eventOf(x.moment)?.id === id)) continue
    const used = items.map(x => x.moment)
    const best = event.moments.filter(m => free(m, used) && mostOf(m) >= SHORTEST_US).sort((a, b) => worthOf(b) - worthOf(a))[0]
    const usual = usualOf(items)
    const total = items.reduce((n, x) => n + x.length_us, 0) + usual
    if (!best || (!about.exact && total > profile.target_us * MOST_LONGER) || (about.exact && (items.length + 1) * SHORTEST_US > profile.target_us)) continue
    // The opening and the ending belong to the director, so new footage goes between them, where the pictures fit.
    const places = Array.from({ length: Math.max(1, items.length - 1) }, (_, i) => i + 1)
    const fits = (i: number) => value(best, items[i - 1]?.moment, items[i]?.moment) - joined(items[i - 1]?.moment, items[i]?.moment)
    const place = places.sort((a, b) => fits(b) - fits(a) || a - b)[0]!
    const length_us = Math.min(usual, mostOf(best))
    items.splice(place, 0, { moment: best, from_us: bestStart(best, length_us), length_us })
    changes.push({ code: 'added', moment: best.id, by: null })
    added++
  }
  if (!items.length) return null

  const usual = usualOf(items)
  const mixed = new Set(items.map(x => key(x.moment))).size > 1
  const roles = items.map((_, i): Role => i === 0 ? 'opening' : i === items.length - 1 ? 'closing' : 'build')
  const even = evenPlaces(items)
  const limits = items.map((x, i): LengthLimits => {
    const { moment: m } = x
    const span = { start_us: x.from_us, end_us: x.from_us + x.length_us }
    const exact = rules.flatMap(c => c.type === 'preserve_range' && c.moments.includes(m.id) && c.range ? [c.range] : [])
    const words = exact.length ? exact : m.speech.filter(p => overlapUs(p, span) > Math.min(300_000, (p.end_us - p.start_us) / 2))
    const room = m.still ? mostOf(m) : m.room.end_us - m.room.start_us
    if (words.length && !m.still) {
      // The whole phrase stays, also when the director cut into it.
      const from = Math.max(m.room.start_us, Math.min(x.from_us, words[0]!.start_us - (exact.length ? 0 : BREATH_US)))
      const end = Math.min(m.room.end_us, Math.max(...words.map(w => w.end_us)) + BREATH_US)
      if (from < x.from_us - BREATH_US || end > span.end_us + BREATH_US) changes.push({ code: 'whole_words', moment: m.id, by: null })
      x.from_us = from
      x.length_us = Math.max(x.length_us, end - from)
      const least = Math.max(1, usToFrames(end - from, fps))
      return { min: least, max: Math.max(least, usToFrames(Math.min(room, Math.max(end - from, x.length_us) + 500_000), fps)), want: usToFrames(x.length_us, fps) }
    }
    const { length_us, motive } = wantedFor(m, usual, { role: roles[i]!, sameScene: mixed && i > 0 && key(items[i - 1]!.moment) === key(m), src_in_us: x.from_us })
    const calm = motive === 'action' ? room : Math.min(room, MOST_QUIET_US)
    const want = Math.max(SHORTEST_US, Math.min(calm, even.has(i) ? length_us : x.length_us))
    if (even.has(i) && Math.abs(want - x.length_us) > EVEN * x.length_us) changes.push({ code: 'rhythm', moment: m.id, by: null })
    if (want < x.length_us - 500_000) changes.push({ code: 'shorter', moment: m.id, by: null })
    const max = Math.max(1, usToFrames(calm, fps))
    return { min: Math.min(max, usToFrames(SHORTEST_US, fps)), max, want: usToFrames(want, fps) }
  })
  const asked = limits.reduce((n, l) => n + Math.max(l.min, Math.min(l.max, l.want)), 0)
  const target = usToFrames(profile.target_us, fps)
  const total = about.exact ? target : Math.min(Math.round(target * MOST_LONGER), Math.max(usToFrames(SHORTEST_VIDEO_US, fps), asked))
  const shared = shareFrames(limits, total)
  const lengths = about.beats_us?.length ? cutsToBeats(shared, limits, about.beats_us.map(b => usToFrames(b, fps)), usToFrames(BEAT_REACH_US, fps)) : shared
  const frames = lengths.reduce((n, v) => n + v, 0)
  const shown = new Set(items.map(x => eventOf(x.moment)?.index))
  const sequence: Sequence = {
    shots: items.map(({ moment: m, from_us }, i) => {
      const length_us = frameToUs(lengths[i]!, fps)
      return { moment: m, frames: lengths[i]!, role: roles[i]!, keep: null, src_in_us: m.still ? 0 : Math.max(m.room.start_us, Math.min(from_us, m.room.end_us - length_us)) }
    }),
    frames, target: about.exact ? target : frames, missing_events: [], value: 0,
    coverage: known.events.map(e => ({ event: e.index, need: !e.moments.some(m => m.usable) ? 'unavailable' : shown.has(e.index) ? 'required' : 'excluded' })),
  }
  return { sequence, plan: hybrid, changes, refused, unmet: rules.filter(c => c.strength === 'required' && !holds(c)) }

  function holds(c: CreativeConstraint): boolean {
    const place = (id: string | undefined) => sequence.shots.findIndex(s => s.moment.id === id)
    const spans = (id: string | undefined) => sequence.shots.filter(s => s.moment.id === id).map(s => ({ s, start_us: s.src_in_us, end_us: s.src_in_us + frameToUs(s.frames, fps) }))
    switch (c.type) {
      case 'must_include': return c.moments.every(m => place(m) >= 0)
      case 'preserve_range': return c.moments.every(id => spans(id).some(x => !c.range || (x.start_us <= c.range.start_us + 50_000 && x.end_us >= c.range.end_us - 50_000)))
      case 'must_exclude': return c.moments.every(m => place(m) < 0)
      case 'before': return place(c.moments[0]) >= 0 && place(c.moments[0]) < place(c.moments[1])
      case 'after': return place(c.moments[1]) >= 0 && place(c.moments[0]) > place(c.moments[1])
      case 'preserve_action': return c.moments.every(id => spans(id).some(x => x.s.moment.actions.some(a => a.peak_us >= x.start_us && a.peak_us <= x.end_us)))
      case 'preserve_dialogue': return c.moments.every(id => spans(id).some(x => x.s.moment.speech.some(p => overlapUs(p, x) >= p.end_us - p.start_us - 50_000)))
      case 'maximum_repetition': return sequence.shots.filter(s => c.moments.includes(s.moment.id)).length <= (c.most ?? MOST_IN_A_ROW)
    }
  }
}

/** The places in a run of shots with almost the same length, which a viewer feels as a machine. */
function evenPlaces(items: readonly Item[]): Set<number> {
  const out = new Set<number>()
  for (let i = 0; i < items.length;) {
    let j = i + 1
    while (j < items.length && Math.abs(items[j]!.length_us - items[j - 1]!.length_us) <= EVEN * items[j - 1]!.length_us) j++
    if (j - i >= LONG_RUN) for (let k = i; k < j; k++) out.add(k)
    i = j
  }
  return out
}

function usualOf(items: readonly Item[]): number {
  const lengths = items.map(i => i.length_us).sort((a, b) => a - b)
  return Math.min(3_000_000, lengths[Math.floor(lengths.length / 2)] ?? 2_000_000)
}
