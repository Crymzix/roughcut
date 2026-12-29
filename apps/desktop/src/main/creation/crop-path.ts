import type { Subject, SubjectFrame } from '../library/vision'

export interface Size { width: number; height: number }
export interface CropKey { t_us: number; x: number; y: number }
/** The middle of the crop over time, 0 to 1 from the top left. The times start with the shot. */
export interface CropPath { ease: 'linear' | 'ease_in_out_sine'; keys: CropKey[] }
export interface Retention {
  /** The share of the times with a subject in which the crop keeps the subject, or the part of a wide subject that matters most. */
  subject: number
  faces: number | null
  /** What no crop of this shape can show in full. */
  too_wide: 'subject' | 'group' | null
}
export interface CropPlan { focus: { x: number; y: number }; path?: CropPath; kept: Retention }

type Span = readonly [number, number]
interface Item { box: Subject; face: Subject | null; person: boolean; confidence: number }
interface Seen { t_us: number; item: Item }
interface Found { seen: Seen[]; score: number; size: number; presence: number; person: boolean; steady: boolean }
interface Cast { primary: Found; group: Found[]; frames: readonly SubjectFrame[] }
interface Goal { t_us: number; aim: Span; box: Span; face: Span | null; faces: Span[]; group: Span | null }
interface Track { ease: CropPath['ease']; keys: Array<{ t_us: number; at: number }> }

const SURE = { face: 0.5, person: 0.5, object: 0.3 }
const LEAST_PRESENCE = { person: 0.3, object: 0.6 }
const LEAST_SAMPLES = 3
const LONGEST_BREAK_US = 2_000_000
/** An object whose box changes more than this is a different part of the view each time, not a subject. */
const MOST_CHANGE = 1.6
const INSIDE = 0.9
export const ENOUGH = 0.9
const FULL = 0.95
const WORTH_A_MOVE = 0.1
const SMALLEST_MOVE = 0.15
/** In sizes of the canvas, for one second. */
export const FASTEST = 1
export const HARDEST = 3
const SINE_PEAK_SPEED = 1.59
const SINE_PEAK_FORCE = 4.88
const PLACES = 33
const MOST_TIMES = 14
const MOST_PARTS = 4
const PART_COST = 0.02
const MOVE_COST = 0.12
const WAY_COST = 0.06
const EDGE_US = 150_000

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
const mean = (v: readonly number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]))
const middle = (s: Span) => (s[0] + s[1]) / 2
const shown = (s: Span, from: number, share: number) => overlap(s, [from, from + share]) / Math.max(1e-6, Math.min(s[1] - s[0], share))

/** The direction in which a crop that fills the canvas can move, and the share of the picture that it shows. */
export function cropOf(size: Size, canvas: Size): { axis: 'x' | 'y'; share: number } {
  const ratio = (canvas.width / canvas.height) / (size.width / size.height)
  return ratio < 1 ? { axis: 'x', share: ratio } : { axis: 'y', share: 1 / ratio }
}

function whole(s: Subject): Subject {
  const x = clamp(s.x, 0, 1)
  const y = clamp(s.y, 0, 1)
  return { ...s, x, y, w: clamp(s.x + s.w, 0, 1) - x, h: clamp(s.y + s.h, 0, 1) - y }
}

function itemsOf(all: readonly Subject[]): Item[] {
  const sure = all.filter(s => s.confidence >= SURE[s.kind]).map(whole).filter(s => s.w > 0 && s.h > 0)
  const people = sure.filter(s => s.kind === 'person').map((box): Item => ({ box, face: null, person: true, confidence: box.confidence })).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)
  for (const face of sure.filter(s => s.kind === 'face')) {
    const x = face.x + face.w / 2
    const y = face.y + face.h / 2
    const owner = people.find(({ box: b, face: f }) => !f && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h)
    if (owner) owner.face = face
    else people.push({ box: face, face, person: true, confidence: face.confidence })
  }
  return [...people, ...sure.filter(s => s.kind === 'object').map((box): Item => ({ box, face: null, person: false, confidence: box.confidence }))]
}

/** How far two boxes are from each other, where 1 is the limit for the same subject. */
function apart(a: Subject, b: Subject, seconds: number): number {
  // After a longer break, only a subject near the same place counts as the same one.
  const reach = 0.02 + (seconds > 1 ? 0.1 : 0.4 * seconds)
  return Math.max(Math.abs(a.x + a.w / 2 - b.x - b.w / 2) / (0.5 * Math.max(a.w, b.w) + reach), Math.abs(a.y + a.h / 2 - b.y - b.h / 2) / (0.5 * Math.max(a.h, b.h) + reach))
}

function follow(frames: readonly SubjectFrame[]): Found[] {
  const lines: Seen[][] = []
  for (const { t_us, subjects } of frames) {
    const items = itemsOf(subjects)
    const pairs = lines.flatMap((line, l) => items.flatMap((item, i) => {
      const last = line.at(-1)!
      const d = last.item.person === item.person ? apart(last.item.box, item.box, (t_us - last.t_us) / 1e6) : Infinity
      return t_us - last.t_us <= LONGEST_BREAK_US && d < 1 ? [{ l, i, d }] : []
    })).sort((a, b) => a.d - b.d || a.l - b.l || a.i - b.i)
    const usedLines = new Set<number>()
    const usedItems = new Set<number>()
    for (const { l, i } of pairs) {
      if (usedLines.has(l) || usedItems.has(i)) continue
      usedLines.add(l)
      usedItems.add(i)
      lines[l]!.push({ t_us, item: items[i]! })
    }
    items.forEach((item, i) => { if (!usedItems.has(i)) lines.push([{ t_us, item }]) })
  }
  return lines.map(seen => {
    const { person } = seen[0]!.item
    const size = Math.sqrt(mean(seen.map(({ item: { box } }) => box.w * box.h * (box.kind === 'face' ? 6 : 1))))
    const presence = seen.length / frames.length
    const widths = seen.map(s => s.item.box.w).sort((a, b) => a - b)
    const steady = widths[Math.floor(widths.length * 0.75)]! <= MOST_CHANGE * widths[Math.floor(widths.length * 0.25)]!
    return { seen, person, size, presence, steady, score: presence * mean(seen.map(s => s.item.confidence)) * size * (person ? 1.5 : 1) }
  }).sort((a, b) => b.score - a.score)
}

/** `like` names the subject by a box that it had. Without it, the strongest subject counts. Null means that the evidence is weak. */
function castOf(frames: readonly SubjectFrame[], like?: Seen): Cast | null {
  const found = follow(frames)
  const strong = found.filter(f => f.seen.length >= Math.min(LEAST_SAMPLES, frames.length) && (f.person ? f.presence >= LEAST_PRESENCE.person : f.steady && f.presence >= LEAST_PRESENCE.object))
  const near = (f: Found) => Math.min(...f.seen.filter(s => Math.abs(s.t_us - like!.t_us) < 250_000 && s.item.person === like!.item.person).map(s => apart(s.item.box, like!.item.box, 0.2)))
  const primary = like ? found.filter(f => near(f) < 1).sort((a, b) => near(a) - near(b))[0] : strong[0]
  if (!primary) return null
  return { primary, frames, group: primary.person ? strong.filter(f => f === primary || (f.person && f.size >= 0.5 * primary.size)) : [primary] }
}

function goalsOf({ primary, group }: Cast, axis: 'x' | 'y', share: number, from: number, to: number): Goal[] {
  const span = (b: Subject): Span => axis === 'x' ? [b.x, b.x + b.w] : [b.y, b.y + b.h]
  const wide = (s: Span) => s[1] - s[0] > share
  const headroom = (s: Span, room: number): Span => [Math.max(0, s[0] - room), s[1]]
  return primary.seen.filter(s => s.t_us >= from && s.t_us < to).map(({ t_us, item }) => {
    const box = span(item.box)
    const face = item.face && span(item.face)
    let aim = box
    if (wide(box) && face) {
      const more = (face[1] - face[0]) * (axis === 'x' ? 0.25 : 0.5)
      aim = [Math.max(0, face[0] - more), Math.min(1, face[1] + more)]
    } else if (axis === 'y' && item.person) aim = wide(box) ? headroom([box[0], box[0] + share * 0.8], share * 0.1) : headroom(box, Math.min(share * 0.08, share - (box[1] - box[0])))
    const others = group.flatMap(g => g.seen.filter(s => s.t_us === t_us).map(s => s.item))
    const spans = others.map(o => span(o.box))
    return { t_us: t_us - from, aim, box, face, faces: others.flatMap(o => o.face ? [span(o.face)] : []),
      group: spans.length > 1 ? [Math.min(...spans.map(s => s[0])), Math.max(...spans.map(s => s[1]))] : null }
  })
}

function priceOf(g: Goal, at: number, share: number): number {
  const off = Math.abs(middle(g.aim) - at - share / 2) / (share / 2)
  return 6 * (1 - shown(g.aim, at, share)) + 0.5 * (1 - shown(g.box, at, share)) + 0.3 * Math.max(0, off - 0.35) + 0.02 * off
    + (g.face ? 3 * (1 - shown(g.face, at, share)) : 0) + (g.group && g.group[1] - g.group[0] <= share ? 1.5 * (1 - shown(g.group, at, share)) : 0)
}

/** The curve of the `ease_in_out_sine` preset, a Bezier curve from (0, 0) to (1, 1) with the handles (0.37, 0) and (0.63, 1). */
function sine(x: number): number {
  let low = 0
  let high = 1
  for (let i = 0; i < 40; i++) {
    const s = (low + high) / 2
    if (1.11 * s * (1 - s) ** 2 + 1.89 * s * s * (1 - s) + s ** 3 < x) low = s; else high = s
  }
  return 3 * low * low - 2 * low ** 3
}

function placeAt({ ease, keys }: Track, t_us: number): number {
  const next = keys.findIndex(k => k.t_us > t_us)
  if (next === 0) return keys[0]!.at
  if (next < 0) return keys.at(-1)!.at
  const [a, b] = [keys[next - 1]!, keys[next]!]
  const part = (t_us - a.t_us) / (b.t_us - a.t_us)
  return a.at + (b.at - a.at) * (ease === 'linear' ? part : sine(part))
}

/** The middle of the crop at a time of the shot. */
export function centreAt({ focus, path }: Pick<CropPlan, 'focus' | 'path'>, t_us: number): { x: number; y: number } {
  if (!path) return focus
  const at = (axis: 'x' | 'y') => placeAt({ ease: path.ease, keys: path.keys.map(k => ({ t_us: k.t_us, at: k[axis] })) }, t_us)
  return { x: at('x'), y: at('y') }
}

const kept = (goals: readonly Goal[], track: Track, share: number) => mean(goals.map(g => shown(g.aim, placeAt(track, g.t_us), share) >= INSIDE ? 1 : 0))

function still(goals: readonly Goal[], share: number): Track {
  let best = 0
  let low = Infinity
  for (let i = 0; i <= 200; i++) {
    const at = (1 - share) * i / 200
    const cost = goals.reduce((n, g) => n + priceOf(g, at, share), 0)
    if (cost < low - 1e-9) { low = cost; best = at }
  }
  return { ease: 'linear', keys: [{ t_us: 0, at: best }] }
}

/** The cheapest path of a few parts. Each part rests or moves, and a part that would move too fast is not a choice. */
function moving(goals: readonly Goal[], length_us: number, share: number): Track | null {
  const inner = goals.map(g => g.t_us).filter(t => t >= EDGE_US && t <= length_us - EDGE_US)
  const step = Math.ceil(inner.length / MOST_TIMES) || 1
  const times = [0, ...inner.filter((_, i) => i % step === 0), length_us]
  const places = Array.from({ length: PLACES }, (_, i) => (1 - share) * i / (PLACES - 1))
  const fine = 8
  const prices = goals.map(g => Array.from({ length: (PLACES - 1) * fine + 1 }, (_, i) => priceOf(g, (1 - share) * i / ((PLACES - 1) * fine), share)))
  const curve = (i: number, j: number) => goals.flatMap((g, n) => g.t_us >= times[i]! && (g.t_us < times[j]! || j === times.length - 1) ? [{ n, part: (g.t_us - times[i]!) / (times[j]! - times[i]!) }] : [])
  const partCost = (points: Array<{ n: number; part: number }>, a: number, b: number) => {
    let sum = goals.length * (PART_COST + (a === b ? 0 : MOVE_COST + WAY_COST * Math.abs(places[a]! - places[b]!) / share))
    for (const { n, part } of points) sum += prices[n]![Math.round((a + (b - a) * part) * fine)]!
    return sum
  }
  const allowed = (a: number, b: number, seconds: number, speed: number, force: number) => {
    const way = Math.abs(places[a]! - places[b]!) / share
    return a === b || (way >= SMALLEST_MOVE && way * speed <= FASTEST * seconds && way * force <= HARDEST * seconds ** 2)
  }

  let line: Track | null = null
  let lineCost = Infinity
  const last = times.length - 1
  const all = curve(0, last)
  for (let a = 0; a < PLACES; a++) for (let b = 0; b < PLACES; b++) {
    if (a === b || !allowed(a, b, length_us / 1e6, 1, 0)) continue
    const cost = partCost(all, a, b)
    if (cost < lineCost - 1e-9) { lineCost = cost; line = { ease: 'linear', keys: [{ t_us: 0, at: places[a]! }, { t_us: length_us, at: places[b]! }] } }
  }

  type Step = { cost: number; from: Step | null; t: number; at: number }
  let layer: Array<Array<Step | null>> = times.map((_, j) => places.map((_, b) => j === 0 ? { cost: 0, from: null, t: 0, at: b } : null))
  let best: Step | null = null
  const parts = times.map((_, i) => times.map((_, j) => {
    if (i >= j) return []
    const points = curve(i, j).map(p => ({ n: p.n, part: sine(p.part) }))
    const seconds = (times[j]! - times[i]!) / 1e6
    return places.flatMap((_, a) => places.flatMap((_, b) => allowed(a, b, seconds, SINE_PEAK_SPEED, SINE_PEAK_FORCE) ? [{ a, b, price: partCost(points, a, b) }] : []))
  }))
  for (let k = 0; k < MOST_PARTS; k++) {
    const next: typeof layer = times.map(() => places.map(() => null))
    for (let i = 0; i < last; i++) for (let j = i + 1; j <= last; j++) for (const { a, b, price } of parts[i]![j]!) {
      const from = layer[i]![a]
      if (from && from.cost + price < (next[j]![b]?.cost ?? Infinity) - 1e-9) next[j]![b] = { cost: from.cost + price, from, t: j, at: b }
    }
    for (const s of next[last]!) if (s && s.cost < (best?.cost ?? Infinity) - 1e-9) best = s
    layer = next
  }
  if (!best || lineCost <= best.cost) return line
  const keys: Track['keys'] = []
  for (let s: Step | null = best; s; s = s.from) keys.unshift({ t_us: times[s.t]!, at: places[s.at]! })
  return { ease: 'ease_in_out_sine', keys: keys.filter((k, i) => i === 0 || i === keys.length - 1 || keys[i - 1]!.at !== k.at || keys[i + 1]!.at !== k.at) }
}

function planOf(cast: Cast, size: Size, canvas: Size, from: number, length_us: number): CropPlan | null {
  const { axis, share } = cropOf(size, canvas)
  const goals = goalsOf(cast, axis, share, from, from + length_us)
  if (!goals.length) return null
  let track = still(goals, share)
  if (kept(goals, track, share) < FULL) {
    const path = moving(goals, length_us, share)
    if (path && kept(goals, path, share) >= kept(goals, track, share) + WORTH_A_MOVE) track = path
  }
  const point = (at: number) => axis === 'x' ? { x: at + share / 2, y: 0.5 } : { x: 0.5, y: at + share / 2 }
  const widest = (spans: Span[]) => spans.length ? spans.map(s => s[1] - s[0]).sort((a, b) => a - b)[Math.floor(spans.length / 2)]! * INSIDE : 0
  const faces = goals.flatMap(g => g.faces.map(f => shown(f, placeAt(track, g.t_us), share) >= INSIDE ? 1 : 0))
  return {
    focus: point(track.keys[0]!.at),
    ...(track.keys.length > 1 ? { path: { ease: track.ease, keys: track.keys.map(k => ({ t_us: k.t_us, ...point(k.at) })) } } : {}),
    kept: { subject: kept(goals, track, share), faces: faces.length ? mean(faces) : null,
      too_wide: widest(goals.map(g => g.box)) > share ? 'subject' : widest(goals.flatMap(g => g.group ? [g.group] : [])) > share ? 'group' : null },
  }
}

/** The crop for one shot, or null when no subject is clear. The frames have source times. */
export function planCrop(frames: readonly SubjectFrame[], size: Size, canvas: Size, start_us: number, length_us: number): CropPlan | null {
  const cast = castOf(frames.filter(f => f.t_us >= start_us && f.t_us < start_us + length_us))
  return cast && planOf(cast, size, canvas, start_us, length_us)
}

/** The part of the picture that shows the subject over time, for a small move of the crop. The times start with the shot. */
export function aimsOf(frames: readonly SubjectFrame[], size: Size, canvas: Size, start_us: number, length_us: number): Array<{ t_us: number; x: readonly [number, number]; y: readonly [number, number] }> {
  const cast = castOf(frames.filter(f => f.t_us >= start_us && f.t_us < start_us + length_us))
  if (!cast) return []
  const { axis, share } = cropOf(size, canvas)
  const [x, y] = (['x', 'y'] as const).map(a => goalsOf(cast, a, a === axis ? share : 1, start_us, start_us + length_us))
  return x!.map((g, i) => ({ t_us: g.t_us, x: g.aim, y: y![i]!.aim }))
}

/** The nearest start in `frames` from which a crop keeps the same subject for the whole shot. */
export function betterStart(frames: readonly SubjectFrame[], size: Size, canvas: Size, start_us: number, length_us: number, allowed: (start_us: number) => boolean): { start_us: number; plan: CropPlan } | null {
  const inside = (from: number) => frames.filter(f => f.t_us >= from && f.t_us < from + length_us)
  const now = castOf(inside(start_us))
  const cast = now && castOf(frames, now.primary.seen[Math.floor(now.primary.seen.length / 2)])
  if (!cast) return null
  for (const t of frames.map(f => f.t_us).filter(t => t !== start_us && allowed(t)).sort((a, b) => Math.abs(a - start_us) - Math.abs(b - start_us) || a - b)) {
    const times = inside(t)
    const there = cast.primary.seen.filter(s => s.t_us >= t && s.t_us < t + length_us).length
    if (there < times.length * ENOUGH) continue
    const plan = planOf(cast, size, canvas, t, length_us)
    if (plan && plan.kept.subject >= FULL) return { start_us: t, plan }
  }
  return null
}
