import { alike } from '../library/similar'
import type { FootageEvent } from './events'
import { cutsToBeats, frameToUs, shareFrames, usToFrames, wholeFrames, type LengthLimits } from './frames'
import { bestStart, partOf, overlapUs, type EditorialMoment, type MomentScores } from './moments'
import type { ProjectProfile } from './profile'
import type { Direction } from './directions'
import { wantedFor } from './pacing'
import { sectionsFor, worthOf, type Coverage, type Role, type Section, type StoryBlueprint } from './story'

/** A clip that the user made or changed. It keeps its source, its length and its place among the other kept clips. */
export interface KeptClip { layer: string; moment: EditorialMoment; src_in_us: number; frames: number
  /** The user gave the clip its place. `gap` is the empty time that the user left before it. All values are frames. */
  pin?: { start: number; gap: number }
  /** The place now, for the order among the pinned clips. */
  start?: number
}
export interface Shot { moment: EditorialMoment; src_in_us: number; frames: number; role: Role; keep: string | null; start?: number }
export interface Sequence {
  shots: Shot[]
  frames: number
  target: number
  missing_events: number[]
  coverage: Coverage[]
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

/** When this moment happened. A long file covers many minutes. */
export const happenedAt = (m: EditorialMoment, src_in_us = m.room.start_us): number | null => m.captured_ms === null ? null : m.captured_ms + src_in_us / 1000

/** How many of `n` shots each event can fill before it crowds the others out. More files give an event more room, but not in proportion. */
export function sharesOf(events: readonly FootageEvent[], n: number): Map<number, number> {
  const files = events.map(e => Math.sqrt(new Set(e.moments.filter(m => m.usable).map(m => m.media_id)).size))
  const all = files.reduce((a, b) => a + b, 0) || 1
  return new Map(events.map((e, i) => [e.index, events.length < 2 ? Infinity : Math.max(2, Math.ceil(n * files[i]! / all))]))
}

/** A repair must not move the story to another time. The opening can come from any time, so it sets no limit. */
export function betweenNeighbours(at: ReadonlyArray<{ moment: EditorialMoment; src_in_us: number }>, index: number): (r: { moment: EditorialMoment; src_in_us: number }) => boolean {
  if (index === 0) return () => true
  const time = (p: { moment: EditorialMoment; src_in_us: number } | undefined) => p ? happenedAt(p.moment, p.src_in_us) : null
  const [before, now, after] = [index > 1 ? time(at[index - 1]) : null, time(at[index]), time(at[index + 1])]
  const first = Math.min(before ?? now ?? -Infinity, now ?? Infinity)
  const last = Math.max(after ?? now ?? Infinity, now ?? -Infinity)
  const own = at[index]!
  const breaks = (r: { moment: EditorialMoment; src_in_us: number }) => at.some((p, i) => {
    if (i === 0 || i === index || p.moment.media_id !== r.moment.media_id) return false
    const wrong = (from_us: number) => i < index ? from_us < p.src_in_us : from_us > p.src_in_us
    return wrong(r.src_in_us) && !(own.moment.media_id === p.moment.media_id && wrong(own.src_in_us))
  })
  return r => { const t = time(r); return !breaks(r) && (t === null || (t >= first - LONG_AGO_MS && t <= last + LONG_AGO_MS)) }
}

const BEAM = 20
const MOST_REPEATS = 10
/** Inside one event, different files that are nearer in time than this can go in each order. */
const LONG_AGO_MS = 3 * 60_000
const LONG_AGO_COST = 0.9
const RETURN_COST = 0.08
const SMEARED_COST = 0.3
/** For each shot of one event above its share. */
const CROWD_COST = 0.12
const MOST_EXCHANGES = 3
const REACH = 8
const ENERGY = 0.08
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
  const smeared = m.flags.some(f => f.code === 'fast_pan') ? SMEARED_COST : 0
  return (total ? known.reduce((n, [v, w]) => n + v * w, 0) / total : 0.5) - smeared
}

/** One look at each pair, because the search asks for the same pairs again. */
function eachPair<T>(look: (a: EditorialMoment, b: EditorialMoment) => T): (a: EditorialMoment, b: EditorialMoment) => T {
  const seen = new Map<EditorialMoment, Map<EditorialMoment, T>>()
  return (a, b) => {
    let row = seen.get(a)
    if (!row) seen.set(a, row = new Map())
    let value = row.get(b)
    if (value === undefined) row.set(b, value = look(a, b))
    return value
  }
}

export const likeness = () => eachPair((a, b) => alike(a.print, b.print))

const PAN = 0.006
const LIGHT_JUMP = 80
const SIZES = ['wide', 'aerial', 'medium', 'point of view', 'close-up', 'detail']
const near = (a: Float32Array | null, b: Float32Array | null) => a && b ? a.reduce((n, v, i) => n + v * b[i]!, 0) : null

/** Views closer than this show a viewer nearly the same scene again. */
const ECHO = 0.85
const MOST_ECHO_COST = 0.35
const RARE_GAIN = 0.12
const OTHER_CHAPTER = 2
const SCENE_RUN = 3
const rarities = new WeakMap<readonly EditorialMoment[], Map<string, number>>()

/** 0 to 1: how much a moment differs from all other files, against the usual difference in this footage. Nothing for footage without a picture analysis. */
export function rarityOf(moments: readonly EditorialMoment[]): Map<string, number> {
  let known = rarities.get(moments)
  if (!known) rarities.set(moments, known = rare(moments.filter(m => m.usable)))
  return known
}

function rare(moments: readonly EditorialMoment[]): Map<string, number> {
  const seen = moments.filter(m => m.view)
  if (new Set(seen.map(m => m.media_id)).size < 4) return new Map()
  const nearest = seen.map(m => Math.max(...seen.filter(o => o.media_id !== m.media_id).map(o => near(m.view, o.view)!)))
  const mean = nearest.reduce((a, b) => a + b, 0) / nearest.length
  const spread = Math.sqrt(nearest.reduce((n, v) => n + (v - mean) ** 2, 0) / nearest.length)
  return new Map(seen.map((m, i) => [m.id, spread < 0.01 ? 0 : Math.max(0, Math.min(1, (mean - nearest[i]!) / (2 * spread)))]))
}

const JUMP_VIEW = 0.93
/** A cut between two almost equal views of one file looks like a mistake. */
const jumps = (last: EditorialMoment, next: EditorialMoment, same: boolean): boolean =>
  last.media_id === next.media_id && !last.still && (last.view && next.view ? near(last.view, next.view)! > JUMP_VIEW : same)

/** One longer shot in place of two that jump, where the source has the time for it. */
function joinJumps(shots: readonly Shot[], fps: ProjectProfile['fps'], same: (a: EditorialMoment, b: EditorialMoment) => boolean): Shot[] {
  const out = [...shots]
  for (let i = 0; i < out.length - 1;) {
    const [a, b] = [out[i]!, out[i + 1]!]
    const frames = a.frames + b.frames
    const length_us = frameToUs(frames, fps)
    const free = (m: EditorialMoment, start_us: number) => !out.some(o => o !== a && o !== b && o.moment.media_id === m.media_id && overlapUs({ start_us, end_us: start_us + length_us }, { start_us: o.src_in_us, end_us: o.src_in_us + frameToUs(o.frames, fps) }) > 0)
    const joined = i > 0 && jumps(a.moment, b.moment, same(a.moment, b.moment))
      ? [a, b].filter(s => length_us <= mostOf(s.moment)).sort((x, y) => worthOf(y.moment) - worthOf(x.moment)).map(s => ({ ...s, frames, src_in_us: bestStart(s.moment, length_us), role: b.role === 'closing' ? b.role : a.role })).find(s => free(s.moment, s.src_in_us))
      : undefined
    if (joined) out.splice(i, 2, joined); else i++
  }
  return out
}

/** How well `next` follows `last`: 1 is a good change of view, 0 is almost the same view. An unknown value does not count. */
export function followsWell(last: EditorialMoment, next: EditorialMoment, same: boolean): number {
  if (same) return 0
  const shared = next.tags.filter(t => last.tags.includes(t)).length / Math.max(1, Math.min(last.tags.length, next.tags.length))
  let value = (last.media_id === next.media_id ? 0.3 : 0.7) + 0.3 * (1 - shared)
  if (last.media_id === next.media_id && (near(last.view, next.view) ?? 0) > JUMP_VIEW) value -= 0.2
  if (last.pan !== null && next.pan !== null && last.pan * next.pan < 0 && Math.min(Math.abs(last.pan), Math.abs(next.pan)) > PAN) value -= 0.25
  if (last.light !== null && next.light !== null && Math.abs(last.light - next.light) > LIGHT_JUMP) value -= 0.12
  if (last.about?.shot && next.about?.shot) {
    const step = SIZES.indexOf(next.about.shot) - SIZES.indexOf(last.about.shot)
    value += step === 0 ? -0.1 : step > 0 ? 0.08 : 0
  }
  return Math.max(0, Math.min(1, value))
}

/** One value for each ordered pair, because the search asks for the same pairs again. */

/** The longest time that one shot can fill. */
export const mostOf = (m: EditorialMoment): number => m.still ? STILL_US.max : Math.min(LONGEST_US, m.room.end_us - m.room.start_us)

const limitsOf = (m: EditorialMoment, section: Section, want_us: number, profile: ProjectProfile, last?: { sameScene: boolean } | null): LengthLimits => {
  const room = mostOf(m)
  const max = Math.max(1, wholeFrames(section.role === 'opening' ? Math.min(room, LONGEST_OPENING_US) : room, profile.fps))
  const min = Math.min(max, usToFrames(m.still ? STILL_US.min : Math.min(SHORTEST_US, want_us), profile.fps))
  const want = want_us * section.tempo
  const motive = last && section.role !== 'closing' ? wantedFor(m, want, { role: section.role, sameScene: last.sameScene }) : null
  return { min, max, want: usToFrames(motive ? motive.length_us : want, profile.fps) }
}

interface Path { picks: EditorialMoment[]; value: number; events: Set<number> }

export interface SequenceInput {
  moments: readonly EditorialMoment[]
  events: readonly FootageEvent[]
  profile: ProjectProfile
  blueprint: (shots: number) => StoryBlueprint
  style: Style
  direction?: Direction
  /** The kind of scene of each file. */
  scenes?: ReadonlyMap<string, number>
  /** The shots that a story plan wants at the start and at the end. */
  ends?: { opening: string | null; closing: string | null }
  seed: number
  people?: boolean
  /** The content of a shot decides its length. Without it, all shots of one part have the same length. */
  motivated?: boolean
  /** Views that look alike count less, and unique ones count more. */
  variety?: boolean
  beats_us?: readonly number[]
  kept?: readonly KeptClip[]
  /** Footage that another part of the video shows. */
  shown?: ReadonlyArray<Pick<KeptClip, 'moment' | 'src_in_us' | 'frames'>>
  /** Sources that the video must not use, for example an opening that the user refused. */
  avoid?: ReadonlySet<string>
}

export function makeSequence(input: SequenceInput): Sequence {
  return input.kept?.some(k => k.pin) ? makeAround(input) : makeOne(input)
}

const SHORTEST_FILL_US = 400_000

/** Fills only the free time around the clips that the user placed. Their places and the gaps before them stay. */
function makeAround(input: SequenceInput): Sequence {
  const { profile, events } = input
  const kept = input.kept!
  const pins = kept.filter(k => k.pin).sort((a, b) => a.pin!.start - b.pin!.start)
  const loose = kept.filter(k => !k.pin)
  const target = Math.max(usToFrames(profile.target_us, profile.fps), ...pins.map(p => p.pin!.start + p.frames))
  const rooms: Array<{ from: number; to: number; kept: KeptClip[] }> = []
  let from = 0
  for (const p of [...pins, null]) {
    const to = p ? Math.max(from, p.pin!.start - p.pin!.gap) : target
    rooms.push({ from, to, kept: loose.filter(k => (k.start ?? 0) >= from && (!p || (k.start ?? 0) < p.pin!.start)) })
    if (p) from = p.pin!.start + p.frames
  }
  const shown: Array<Pick<KeptClip, 'moment' | 'src_in_us' | 'frames'>> = [...kept]
  const shots: Shot[] = pins.map(p => ({ moment: p.moment, src_in_us: p.src_in_us, frames: p.frames, role: 'build', keep: p.layer, start: p.pin!.start }))
  let value = 0
  let carried: KeptClip[] = []
  rooms.forEach((room, i) => {
    const length = room.to - room.from
    const here: KeptClip[] = []
    const waiting = [...carried, ...room.kept]
    carried = []
    let taken = 0
    for (const k of waiting) {
      if (!carried.length && (i === rooms.length - 1 || taken + k.frames <= length)) { here.push(k); taken += k.frames } else carried.push(k)
    }
    const all = Math.max(length, taken)
    if (!here.length && all < usToFrames(SHORTEST_FILL_US, profile.fps)) return
    const part = events.slice(Math.floor((room.from / target) * events.length), Math.max(1, Math.ceil((room.to / target) * events.length)))
    const near = profile.chronological && part.some(e => e.moments.some(m => m.usable)) ? part.flatMap(e => e.moments) : input.moments
    const made = makeOne({ ...input, moments: near, kept: here, shown: shown.filter(s => !here.includes(s as KeptClip)), profile: { ...profile, target_us: frameToUs(all, profile.fps) },
      ...(input.beats_us ? { beats_us: input.beats_us.map(b => b - frameToUs(room.from, profile.fps)).filter(b => b > 0) } : {}) })
    let over = made.frames - all
    while (over > 0) {
      const longest = made.shots.filter(s => !s.keep).reduce<Shot | null>((a, b) => !a || b.frames > a.frames ? b : a, null)
      if (!longest) break
      const cut = Math.min(over, longest.frames)
      longest.frames -= cut
      over -= cut
      if (!longest.frames) made.shots.splice(made.shots.indexOf(longest), 1)
    }
    let at = room.from
    for (const s of made.shots) { shots.push({ ...s, role: s.role === 'opening' && at > 0 ? 'build' : s.role === 'closing' && i < rooms.length - 1 ? 'build' : s.role, start: at }); at += s.frames }
    shown.push(...made.shots.filter(s => !s.keep))
    value += made.value * made.shots.length
  })
  shots.sort((a, b) => a.start! - b.start!)
  const { coverage } = input.blueprint(shots.length)
  return { shots, frames: Math.max(0, ...shots.map(s => s.start! + s.frames)), target, value: value / Math.max(1, shots.length), coverage, missing_events: missingIn(shots, coverage, events) }
}

function missingIn(shots: readonly Shot[], coverage: readonly Coverage[], events: readonly FootageEvent[]): number[] {
  const shown = new Set(events.filter(e => e.moments.some(m => shots.some(s => s.moment.id === m.id))).map(e => e.index))
  return coverage.filter(c => c.need === 'required' && !shown.has(c.event)).map(c => c.event)
}

function makeOne(input: SequenceInput): Sequence {
  const { profile, style, seed, kept = [], avoid, shown = [] } = input
  const target = usToFrames(profile.target_us, profile.fps)
  const keptFrames = kept.reduce((n, k) => n + k.frames, 0)
  const free = Math.max(0, target - keptFrames)
  const shot_us = profile.shot_us * style.pace
  const weights: Weights = { ...WEIGHTS, ...input.direction?.weights, ...style.weights, ...(input.people ? { people: 55 } : {}) }
  const eventOf = new Map(input.events.flatMap(e => e.moments.map(m => [m.id, e.index] as const)))
  const sceneOf = (m: EditorialMoment) => input.scenes?.get(m.media_id)
  const same = likeness()
  const follows = eachPair((a, b) => followsWell(a, b, same(a, b)))
  const rare = input.variety ? rarityOf(input.moments) : new Map<string, number>()
  const echo = eachPair((a, b) => Math.max(0, ((near(a.view, b.view) ?? 0) - ECHO) / (1 - ECHO)))
  const usedByUser = (m: EditorialMoment) => [...kept, ...shown].some(k => k.moment.media_id === m.media_id && (m.still || overlapUs(m.room, { start_us: k.src_in_us, end_us: k.src_in_us + frameToUs(k.frames, profile.fps) }) > 0))
  const good = input.moments.filter(m => m.usable && !avoid?.has(m.id) && !usedByUser(m))
  const random = dice(seed)
  const elsewhere = [...kept, ...shown]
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
    // With one scene in the whole video, a neighbour of the same scene says nothing.
    const mixed = new Set(path.picks.map(sceneOf)).size > 1
    const limits = path.picks.map((m, i) => limitsOf(m, sections[i]!, shot_us, profile, input.motivated ? { sameScene: mixed && i > 0 && sceneOf(m) !== undefined && sceneOf(m) === sceneOf(path.picks[i - 1]!) } : null))
    const lengths = shareFrames(limits, free)
    const got = lengths.reduce((n, v) => n + v, 0)
    const onBeat = input.beats_us?.length && !kept.length ? cutsToBeats(lengths, limits, input.beats_us.map(b => usToFrames(b, profile.fps)), usToFrames(BEAT_REACH_US, profile.fps)) : lengths
    shots = path.picks.map((moment, i) => ({ moment, frames: onBeat[i]!, role: sections[i]!.role, keep: null, src_in_us: bestStart(moment, frameToUs(onBeat[i]!, profile.fps)) }))
    if (got < free && count < good.length) count = Math.min(good.length, count + Math.max(1, Math.ceil(((free - got) / free) * count)))
    else if (got > free && count > 1) count--
    else break
  }

  shots = joinJumps(shots, profile.fps, same)
  const all = placeKept(shots, kept, eventOf, input.events)
  return { shots: all, frames: all.reduce((n, s) => n + s.frames, 0), target, value: path.value / Math.max(1, path.picks.length), coverage, missing_events: missingIn(all, coverage, input.events) }

  function search(blueprint: StoryBlueprint, n: number): Path {
    const sections = sectionsFor(blueprint, n)
    const need = new Map(blueprint.coverage.map(c => [c.event, c.need]))
    const required = blueprint.coverage.filter(c => c.need === 'required').length
    const keptEvents = new Set(kept.map(k => eventOf.get(k.moment.id)).filter((e): e is number => e !== undefined))
    const choices = shortlist(good, input.events, n)
    const merits = sections.map(section => new Map(choices.map(m => [m, meritOf(m, section, weights) + luck.get(m.id)! - ENERGY * Math.abs((m.scores.motion ?? section.energy) - section.energy) - (section.events && !section.events.includes(eventOf.get(m.id)!) ? OTHER_CHAPTER : 0)])))
    const shares = sharesOf(input.events, n)
    const twins = new Set(choices.filter(m => elsewhere.some(k => same(k.moment, m))))
    let beam: Path[] = [{ picks: [], value: 0, events: keptEvents }]
    for (let i = 0; i < n; i++) {
      const next: Array<{ path: Path; m: EditorialMoment; value: number }> = []
      for (const path of beam) {
        const lastEvent = latest(path)
        for (const m of choices) if (!path.picks.includes(m)) next.push({ path, m, value: path.value + valueOf(path, m, i, lastEvent) })
      }
      beam = next.sort((a, b) => b.value - a.value).slice(0, BEAM).map(({ path, m }) => step(path, m, i))
    }
    const covered = (p: Path) => blueprint.coverage.filter(c => c.need === 'required' && p.events.has(c.event)).length
    const total = (p: Path) => p.value + covered(p) / Math.max(1, required)
    const start: Path = { picks: [], value: 0, events: keptEvents }
    // A late event pays at once and its cost comes later, so the search alone can take it too early.
    if (blueprint.chronological) beam.push(...[Infinity, LONG_AGO_MS, 1].flatMap(near_ms => beam.map(p => inTime(p.picks, near_ms).reduce<Path>((path, m, i) => step(path, m, i), start))))
    let best = beam.reduce((a, b) => total(b) > total(a) ? b : a)
    // The search fills the places from the first to the last, so an exchange of two places can still be better.
    for (let pass = 0; pass < MOST_EXCHANGES && n > 2; pass++) {
      let better = total(best) + 1e-9
      let found: EditorialMoment[] | null = null
      const paths = best.picks.reduce<Path[]>((list, m, i) => [...list, step(list.at(-1)!, m, i)], [start])
      for (let a = 0; a < n - 1; a++) for (let b = a + 1; b < Math.min(n, a + REACH); b++) {
        const picks = [...best.picks]
        ;[picks[a], picks[b]] = [picks[b]!, picks[a]!]
        // After this place each shot has the same shots before it, and the same neighbours. The first shot counts differently.
        const same = a ? Math.min(n, b + SCENE_RUN + 1) : n
        let path = paths[a]!
        for (let i = a; i < same; i++) path = step(path, picks[i]!, i)
        const now = total({ ...path, value: path.value + paths[n]!.value - paths[same]!.value, events: paths[n]!.events })
        if (now > better) { better = now + 1e-9; found = picks }
      }
      if (!found) break
      best = found.reduce<Path>((path, m, i) => step(path, m, i), start)
    }
    return best

    /** The opening can come from any time, and so can an ending that the story plan wants. */
    function inTime([opening, ...rest]: readonly EditorialMoment[], near_ms: number): EditorialMoment[] {
      const period = (m: EditorialMoment) => Math.floor((happenedAt(m) ?? 0) / near_ms)
      const ending = rest.at(-1)?.id === input.ends?.closing ? rest.splice(-1) : []
      return [...(opening ? [opening] : []), ...rest.sort((a, b) => (eventOf.get(a.id) ?? 0) - (eventOf.get(b.id) ?? 0) || period(a) - period(b)), ...ending]
    }

    function latest(path: Path): number { return path.picks.reduce((e, m, i) => i ? Math.max(e, eventOf.get(m.id) ?? 0) : e, 0) }

    function step(path: Path, m: EditorialMoment, i: number): Path {
      const event = eventOf.get(m.id) ?? 0
      return { picks: [...path.picks, m], value: path.value + valueOf(path, m, i, latest(path)), events: path.events.has(event) ? path.events : new Set([...path.events, event]) }
    }

    function valueOf(path: Path, m: EditorialMoment, i: number, lastEvent: number): number {
      const last = path.picks.at(-1)
      const event = eventOf.get(m.id) ?? 0
      const twin = twins.has(m) || path.picks.some(p => same(p, m))
      const again = path.picks.reduce((k, p) => k + (p.media_id === m.media_id ? 1 : 0), 0)
      let value = merits[i]!.get(m)!
      if (input.ends && ((i === 0 && m.id === input.ends.opening) || (i === n - 1 && m.id === input.ends.closing))) value += 0.4
      value += (weights.uniqueness / 100) * (twin ? -6 : 1 - 0.3 * Math.min(MOST_REPEATS, again) * (1 + Math.min(MOST_REPEATS, again)))
      if (again && last && last.media_id !== m.media_id) value -= RETURN_COST
      const crowd = path.picks.reduce((k, p) => k + (eventOf.get(p.id) === event ? 1 : 0), 0) + 1 - (shares.get(event) ?? Infinity)
      if (crowd > 0) value -= CROWD_COST * crowd
      value += RARE_GAIN * (rare.get(m.id) ?? 0)
      if (input.variety) value -= MOST_ECHO_COST * Math.min(1, path.picks.reduce((n, p) => n + echo(p, m), 0))
      if (last) value += (weights.adjacency / 100) * 2 * (follows(last, m) - 0.5)
      if (last) value += sceneValue(path.picks, m)
      if (!path.events.has(event)) {
        const wanted = need.get(event)
        value += (weights.story / 100) * (wanted === 'required' ? 1.6 : wanted === 'preferred' ? 0.8 : 0.2)
      }
      if (m.shape !== 'square' && profile.shape !== '1:1' && (m.shape === 'portrait') !== (profile.shape === '9:16')) value -= 0.12
      if (blueprint.chronological && i > 0) {
        const back = lastEvent - event
        if (back > 0) value -= Math.min(1.2, 0.5 + 0.2 * back)
        else if (path.picks.some((p, k) => k > 0 && eventOf.get(p.id) === event && (happenedAt(p) ?? 0) - (happenedAt(m) ?? Infinity) > (p.media_id === m.media_id ? 0 : LONG_AGO_MS))) value -= LONG_AGO_COST
        const left = blueprint.coverage.filter(c => c.need === 'required' && c.event < event && !path.events.has(c.event)).length
        value -= 0.15 * left
      }
      return value
    }
  }

  /** A mix changes the kind of scene at each cut. Chapters stay in one kind and do not come back to it. */
  function sceneValue(picks: readonly EditorialMoment[], m: EditorialMoment): number {
    const how = input.direction?.scenes ?? 'free'
    const scene = input.scenes?.get(m.media_id)
    if (scene === undefined) return 0
    const past = picks.slice(1).map(p => input.scenes!.get(p.media_id))
    if (how === 'chapters') return !past.length || past.at(-1) === scene ? 0 : past.includes(scene) ? -0.6 : -0.05
    const run = [...past].reverse().findIndex(s => s !== scene)
    const inARow = run === -1 ? past.length : run
    return how === 'mix' ? (inARow ? -0.4 : 0.05) : inARow >= SCENE_RUN ? -0.08 : 0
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

/** Parts that the video does not show, of clips that it shows in another place. */
export function otherPartsFor(length_us: number, used: ReadonlyArray<{ moment: EditorialMoment; src_in_us: number; length_us: number }>, moments: readonly EditorialMoment[], neighbours: readonly EditorialMoment[], section: Section): Array<{ moment: EditorialMoment; src_in_us: number; value: number }> {
  return moments.filter(m => m.usable && !m.still && !m.flags.some(f => f.code === 'frozen') && !neighbours.some(n => n.media_id === m.media_id)).flatMap(m => {
    const taken = used.filter(u => u.moment.media_id === m.media_id).map(u => ({ start_us: u.src_in_us, end_us: u.src_in_us + u.length_us })).sort((a, b) => a.start_us - b.start_us)
    const parts: Array<{ start_us: number; end_us: number }> = []
    let from = m.room.start_us
    for (const t of [...taken, { start_us: m.room.end_us, end_us: m.room.end_us }]) {
      const end = Math.min(t.start_us, m.room.end_us)
      if (end - from >= length_us) parts.push({ start_us: from, end_us: end })
      from = Math.max(from, t.end_us)
    }
    return parts.map(room => ({ moment: m, src_in_us: bestStart(partOf(m, room), length_us), value: meritOf(m, section, WEIGHTS) }))
  }).sort((a, b) => b.value - a.value || a.moment.id.localeCompare(b.moment.id))
}

/** Other shots for one place, best first. Each one is long enough, and the video does not use it yet. */
export function replacementsFor(place: { moment: EditorialMoment | null; length_us: number; role: Role }, used: ReadonlyArray<{ moment: EditorialMoment; src_in_us: number; length_us: number }>, moments: readonly EditorialMoment[], neighbours: readonly EditorialMoment[], section: Section): Array<{ moment: EditorialMoment; src_in_us: number; value: number }> {
  const same = likeness()
  const inUse = (m: EditorialMoment) => used.some(u => u.moment.media_id === m.media_id && (m.still || overlapUs(m.room, { start_us: u.src_in_us, end_us: u.src_in_us + u.length_us }) > 0))
  return moments.filter(m => m.usable && (m.still || m.room.end_us - m.room.start_us >= place.length_us) && !inUse(m) && !used.some(u => same(u.moment, m)))
    .map(moment => ({ moment, src_in_us: bestStart(moment, place.length_us), value: meritOf(moment, section, WEIGHTS) - neighbours.filter(n => n.media_id === moment.media_id).length * 0.05 }))
    .sort((a, b) => b.value - a.value || a.moment.id.localeCompare(b.moment.id))
}
