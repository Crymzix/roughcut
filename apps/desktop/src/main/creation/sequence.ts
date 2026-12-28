import { alike } from '../library/similar'
import type { FootageEvent } from './events'
import { cutsToBeats, frameToUs, shareFrames, usToFrames, wholeFrames, type LengthLimits } from './frames'
import { bestStart, overlapUs, type EditorialMoment, type MomentScores } from './moments'
import type { ProjectProfile } from './profile'
import { sectionsFor, worthOf, type Role, type Section, type StoryBlueprint } from './story'

/** A clip that the user made or changed. It keeps its source, its length and its place among the other kept clips. */
export interface KeptClip { layer: string; moment: EditorialMoment; src_in_us: number; frames: number }
export interface Shot { moment: EditorialMoment; src_in_us: number; frames: number; role: Role; keep: string | null }
export interface Sequence {
  shots: Shot[]
  frames: number
  target: number
  missing_events: number[]
  value: number
}

/** Shares of the total. An unknown score leaves the sum, so it does not count against a moment. */
export interface Weights { story: number; people: number; composition: number; technical: number; uniqueness: number; motion: number; adjacency: number }
export const WEIGHTS: Weights = { story: 25, people: 20, composition: 15, technical: 10, uniqueness: 10, motion: 10, adjacency: 10 }

export interface Style { name: 'balanced' | 'lively' | 'calm'; pace: number; weights: Partial<Weights> }
export const STYLES: readonly Style[] = [
  { name: 'balanced', pace: 1, weights: {} },
  { name: 'lively', pace: 0.82, weights: { motion: 20, composition: 10 } },
  { name: 'calm', pace: 1.2, weights: { composition: 25, motion: 4 } },
]

const BEAM = 20
const MOST_CHOICES = 90
const SHORTEST_US = 700_000
const LONGEST_US = 5_500_000
const LONGEST_OPENING_US = 3_000_000
const STILL_US = { min: 1_200_000, max: 4_000_000 }
const BEAT_REACH_US = 350_000

/** Repeatable numbers from 0 to 1. */
export function dice(seed: number): () => number {
  let s = (seed + 0x6d2b79f5) >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function meritOf(m: EditorialMoment, section: Section, weights: Weights): number {
  const parts: Array<[number | null, number]> = [
    [m.scores.composition, weights.composition], [m.scores.technical, weights.technical], [m.scores.motion, weights.motion], [m.scores.people, weights.people],
    ...(Object.entries(section.wants) as Array<[keyof MomentScores, number]>).map(([k, w]): [number | null, number] => [m.scores[k], w * 100]),
  ]
  const known = parts.filter((p): p is [number, number] => p[0] !== null)
  const total = known.reduce((n, [, w]) => n + w, 0)
  return total ? known.reduce((n, [v, w]) => n + v * w, 0) / total : 0.5
}

/** One comparison of each pair, because the search asks for the same pairs again. */
export function likeness(): (a: EditorialMoment, b: EditorialMoment) => boolean {
  const seen = new Map<string, boolean>()
  return (a, b) => {
    const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
    let same = seen.get(key)
    if (same === undefined) { same = alike(a.print, b.print); seen.set(key, same) }
    return same
  }
}

/** How well `next` follows `last`: 1 is a good change of view, 0 is almost the same view. */
function followsWell(last: EditorialMoment, next: EditorialMoment, same: boolean): number {
  if (same) return 0
  const shared = next.tags.filter(t => last.tags.includes(t)).length / Math.max(1, Math.min(last.tags.length, next.tags.length))
  return (last.media_id === next.media_id ? 0.3 : 0.7) + 0.3 * (1 - shared)
}

const limitsOf = (m: EditorialMoment, section: Section, want_us: number, profile: ProjectProfile): LengthLimits => {
  const room = m.still ? STILL_US.max : Math.min(LONGEST_US, m.room.end_us - m.room.start_us)
  const max = Math.max(1, wholeFrames(section.role === 'opening' ? Math.min(room, LONGEST_OPENING_US) : room, profile.fps))
  const min = Math.min(max, usToFrames(m.still ? STILL_US.min : Math.min(SHORTEST_US, want_us), profile.fps))
  return { min, max, want: usToFrames(want_us * section.tempo, profile.fps) }
}

interface Path { picks: EditorialMoment[]; value: number; events: Set<number> }

export interface SequenceInput {
  moments: readonly EditorialMoment[]
  events: readonly FootageEvent[]
  profile: ProjectProfile
  blueprint: (shots: number) => StoryBlueprint
  style: Style
  seed: number
  people?: boolean
  beats_us?: readonly number[]
  kept?: readonly KeptClip[]
  /** Sources that the video must not use, for example an opening that the user refused. */
  avoid?: ReadonlySet<string>
}

export function makeSequence(input: SequenceInput): Sequence {
  const { profile, style, seed, kept = [], avoid } = input
  const target = usToFrames(profile.target_us, profile.fps)
  const keptFrames = kept.reduce((n, k) => n + k.frames, 0)
  const free = Math.max(0, target - keptFrames)
  const shot_us = profile.shot_us * style.pace
  const weights: Weights = { ...WEIGHTS, ...style.weights, ...(input.people ? { people: 55 } : {}) }
  const eventOf = new Map(input.events.flatMap(e => e.moments.map(m => [m.id, e.index] as const)))
  const same = likeness()
  const usedByUser = (m: EditorialMoment) => kept.some(k => k.moment.media_id === m.media_id && (m.still || overlapUs(m.room, { start_us: k.src_in_us, end_us: k.src_in_us + frameToUs(k.frames, profile.fps) }) > 0))
  const good = input.moments.filter(m => m.usable && !avoid?.has(m.id) && !usedByUser(m))
  const random = dice(seed)
  const luck = new Map(good.map(m => [m.id, seed ? (random() - 0.5) * 0.3 : 0]))

  let count = Math.min(good.length, Math.round(free / Math.max(1, usToFrames(shot_us, profile.fps))))
  if (free > 0 && good.length) count = Math.max(1, count)
  let shots: Shot[] = []
  let path: Path = { picks: [], value: 0, events: new Set() }
  let coverage = input.blueprint(count + kept.length).coverage
  for (let attempt = 0; attempt < 6 && count > 0; attempt++) {
    const blueprint = input.blueprint(count + kept.length)
    coverage = blueprint.coverage
    path = search(blueprint, count)
    const sections = sectionsFor(blueprint, path.picks.length)
    const limits = path.picks.map((m, i) => limitsOf(m, sections[i]!, shot_us, profile))
    const lengths = shareFrames(limits, free)
    const got = lengths.reduce((n, v) => n + v, 0)
    const onBeat = input.beats_us?.length && !kept.length ? cutsToBeats(lengths, limits, input.beats_us.map(b => usToFrames(b, profile.fps)), usToFrames(BEAT_REACH_US, profile.fps)) : lengths
    shots = path.picks.map((moment, i) => ({ moment, frames: onBeat[i]!, role: sections[i]!.role, keep: null, src_in_us: bestStart(moment, frameToUs(onBeat[i]!, profile.fps)) }))
    if (got < free && count < good.length) count = Math.min(good.length, count + Math.max(1, Math.ceil(((free - got) / free) * count)))
    else if (got > free && count > 1) count--
    else break
  }

  const all = placeKept(shots, kept, eventOf, input.events)
  const shown = new Set(all.map(s => eventOf.get(s.moment.id)).filter((e): e is number => e !== undefined))
  return { shots: all, frames: all.reduce((n, s) => n + s.frames, 0), target, value: path.value / Math.max(1, path.picks.length), missing_events: coverage.filter(c => c.need === 'required' && !shown.has(c.event)).map(c => c.event) }

  function search(blueprint: StoryBlueprint, n: number): Path {
    const sections = sectionsFor(blueprint, n)
    const need = new Map(blueprint.coverage.map(c => [c.event, c.need]))
    const required = blueprint.coverage.filter(c => c.need === 'required').length
    const keptEvents = new Set(kept.map(k => eventOf.get(k.moment.id)).filter((e): e is number => e !== undefined))
    const choices = shortlist(good, input.events, n)
    let beam: Path[] = [{ picks: [], value: 0, events: keptEvents }]
    for (let i = 0; i < n; i++) {
      const section = sections[i]!
      const merit = new Map(choices.map(m => [m.id, meritOf(m, section, weights) + luck.get(m.id)!]))
      const next: Path[] = []
      for (const path of beam) {
        const last = path.picks.at(-1)
        const lastEvent = path.picks.slice(1).reduce((e, m) => Math.max(e, eventOf.get(m.id) ?? 0), 0)
        for (const m of choices) {
          if (path.picks.includes(m)) continue
          const event = eventOf.get(m.id) ?? 0
          const twin = path.picks.some(p => same(p, m)) || kept.some(k => same(k.moment, m))
          const again = path.picks.filter(p => p.media_id === m.media_id).length
          let value = merit.get(m.id)!
          value += (weights.uniqueness / 100) * (twin ? -6 : 1 - 0.6 * Math.min(3, again))
          if (last) value += (weights.adjacency / 100) * 2 * (followsWell(last, m, same(last, m)) - 0.5)
          if (!path.events.has(event)) {
            const wanted = need.get(event)
            value += (weights.story / 100) * (wanted === 'required' ? 1.6 : wanted === 'preferred' ? 0.8 : 0.2)
          }
          if (m.shape !== 'square' && profile.shape !== '1:1' && (m.shape === 'portrait') !== (profile.shape === '9:16')) value -= 0.12
          if (blueprint.chronological && i > 1) {
            const back = lastEvent - event
            if (back > 0) value -= Math.min(1.2, 0.5 + 0.2 * back)
            const left = blueprint.coverage.filter(c => c.need === 'required' && c.event < event && !path.events.has(c.event)).length
            value -= 0.15 * left
          }
          next.push({ picks: [...path.picks, m], value: path.value + value, events: path.events.has(event) ? path.events : new Set([...path.events, event]) })
        }
      }
      beam = next.sort((a, b) => b.value - a.value).slice(0, BEAM)
    }
    const covered = (p: Path) => blueprint.coverage.filter(c => c.need === 'required' && p.events.has(c.event)).length
    return beam.reduce((a, b) => b.value + covered(b) / Math.max(1, required) > a.value + covered(a) / Math.max(1, required) ? b : a)
  }
}

/** The best moments of each event, so a large event cannot push a small event out. */
export function shortlist(moments: readonly EditorialMoment[], events: readonly FootageEvent[], shots: number): EditorialMoment[] {
  if (moments.length <= MOST_CHOICES) return [...moments]
  const allowed = new Set(moments)
  const each = Math.max(2, Math.ceil(shots / Math.max(1, events.length)) + 1)
  const best = (list: readonly EditorialMoment[]) => [...list].sort((a, b) => worthOf(b) - worthOf(a))
  const picked = new Set(events.flatMap(e => best(e.moments.filter(m => allowed.has(m))).slice(0, each)))
  for (const m of best(moments)) { if (picked.size >= Math.max(MOST_CHOICES, shots * 2)) break; picked.add(m) }
  return best([...picked]).slice(0, Math.max(MOST_CHOICES, shots * 2))
}

/** Puts the clips of the user between the new shots, at the event where they belong and in their own order. */
function placeKept(shots: Shot[], kept: readonly KeptClip[], eventOf: Map<string, number>, events: readonly FootageEvent[]): Shot[] {
  if (!kept.length) return shots
  const out = [...shots]
  let after = 0
  kept.forEach((k, i) => {
    const event = eventOf.get(k.moment.id) ?? Math.round((i / kept.length) * events.length)
    const even = Math.round(((i + 1) / (kept.length + 1)) * out.length)
    const later = out.findIndex((s, j) => j >= Math.max(1, after) && (eventOf.get(s.moment.id) ?? 0) > event)
    const at = Math.max(after, i === 0 && !shots.length ? 0 : later === -1 ? even : later)
    out.splice(at, 0, { moment: k.moment, src_in_us: k.src_in_us, frames: k.frames, role: 'build', keep: k.layer })
    after = at + 1
  })
  return out
}

/** Other shots for one place, best first. Each one is long enough, and the video does not use it yet. */
export function replacementsFor(place: { moment: EditorialMoment | null; length_us: number; role: Role }, used: ReadonlyArray<{ moment: EditorialMoment; src_in_us: number; length_us: number }>, moments: readonly EditorialMoment[], neighbours: readonly EditorialMoment[], section: Section): Array<{ moment: EditorialMoment; src_in_us: number; value: number }> {
  const same = likeness()
  const inUse = (m: EditorialMoment) => used.some(u => u.moment.media_id === m.media_id && (m.still || overlapUs(m.room, { start_us: u.src_in_us, end_us: u.src_in_us + u.length_us }) > 0))
  return moments.filter(m => m.usable && (m.still || m.room.end_us - m.room.start_us >= place.length_us) && !inUse(m) && !used.some(u => same(u.moment, m)))
    .map(moment => ({ moment, src_in_us: bestStart(moment, place.length_us), value: meritOf(moment, section, WEIGHTS) - neighbours.filter(n => n.media_id === moment.media_id).length * 0.05 }))
    .sort((a, b) => b.value - a.value || a.moment.id.localeCompare(b.moment.id))
}
