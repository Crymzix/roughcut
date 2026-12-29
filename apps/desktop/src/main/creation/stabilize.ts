import type { CameraPath } from './camera-motion'
import { centreAt, cropOf, type CropPlan, type Size } from './crop-path'

export interface SteadyKey { t_us: number; at: number }
/** The middle of the crop over time, 0 to 1 from the top left, with straight lines between the keys. It replaces the crop path. */
/** `turn` is in radians, clockwise, around the middle of the picture. */
export interface Steady { zoom: number; x: SteadyKey[]; y: SteadyKey[]; turn?: SteadyKey[] }
/** `move` is a clean pan or tilt. The app corrects `shake` and `shaky_move` only. */
export type CameraWork = 'still' | 'move' | 'shake' | 'shaky_move' | 'fast' | 'unsure'
/** The shake is the usual distance from the calm way in half a second, so one start or stop of the camera is not shake. It is in pixels of a picture whose short side has 1080. */
export interface Steadied { work: CameraWork; before: number; after: number; steady: Steady | null }
type Span = readonly [number, number]
export type Aim = { t_us: number; x: Span; y: Span }
interface Bounds { low: number[]; high: number[] }

const SHORT_SIDE = 1080
export const MOST_ZOOM = 1.08
const ZOOMS = [1, 1.02, 1.04, 1.06, MOST_ZOOM]
/** The crop never moves further than this from its place, also when the picture has more room. */
const REACH = (1 - 1 / MOST_ZOOM) / 2 + 0.003
export const LEAST_SHAKE = 1
const WORTH_IT = 0.6
const GOOD_ENOUGH = 1.25
const LEAST_SURE = 0.85
const FASTEST = 0.03
const FAST_FRAMES = 0.05
const LEAST_MOVE = 0.06
/** Slower than this is the movement of the camera, faster is shake. */
const CALM_HZ = 0.4
const SHAKE_HZ = 1
const WINDOW_US = 500_000
const LARGEST_KEY_ERROR = 1
const LONGEST_KEY_GAP = 60
const ROUNDS = 200
const SUBJECT_EDGE = 0.05
const LONGEST_BREAK_US = 500_000
const MARGIN = 1e-4
const MOST_TURN = 0.05
/** The part of the spare picture that a turn can use. The shift needs the rest. */
const TURN_SHARE = 0.5

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

/** Solves (weight + D'D) p = v, where D takes the second difference. The matrix has five diagonals. */
function solver(n: number, weight: number): (v: readonly number[]) => number[] {
  const d = Array.from({ length: n }, () => weight)
  const e = new Array<number>(n).fill(0)
  const f = new Array<number>(n).fill(0)
  for (let i = 0; i + 2 < n; i++) {
    d[i]! += 1; d[i + 1]! += 4; d[i + 2]! += 1
    e[i]! -= 2; e[i + 1]! -= 2; f[i]! += 1
  }
  for (let i = 0; i < n; i++) {
    const [a, b] = [e[i]! / d[i]!, f[i]! / d[i]!]
    if (i + 1 < n) { d[i + 1]! -= a * e[i]!; e[i + 1]! -= a * f[i]! }
    if (i + 2 < n) d[i + 2]! -= b * f[i]!
    e[i] = a
    f[i] = b
  }
  return v => {
    const p = [...v]
    for (let i = 0; i < n; i++) { if (i + 1 < n) p[i + 1]! -= e[i]! * p[i]!; if (i + 2 < n) p[i + 2]! -= f[i]! * p[i]! }
    for (let i = 0; i < n; i++) p[i]! /= d[i]!
    for (let i = n - 1; i >= 0; i--) p[i]! -= (i + 1 < n ? e[i]! * p[i + 1]! : 0) + (i + 2 < n ? f[i]! * p[i + 2]! : 0)
    return p
  }
}

const weightFor = (hz: number, step_us: number) => (2 * Math.PI * hz * step_us / 1e6) ** 4

/** The slow part of a movement. A straight movement stays as it is, also at the ends. */
export function calm(v: readonly number[], step_us: number, hz = CALM_HZ): number[] {
  const weight = weightFor(hz, step_us)
  return solver(v.length, weight)(v.map(x => x * weight))
}

/** The slow part of a movement that stays inside the limits at each time. */
function calmInside(v: readonly number[], { low, high }: Bounds, step_us: number): number[] {
  const inside = (p: readonly number[]) => p.map((x, i) => clamp(x, low[i]!, high[i]!))
  const free = calm(v, step_us)
  if (free.every((x, i) => x >= low[i]! && x <= high[i]!)) return free
  const weight = weightFor(CALM_HZ, step_us)
  const pull = 10 * weight
  const solve = solver(v.length, weight + pull)
  let z = inside(free)
  let u = v.map(() => 0)
  for (let round = 0; round < ROUNDS; round++) {
    const p = solve(v.map((x, i) => weight * x + pull * (z[i]! - u[i]!)))
    z = inside(p.map((x, i) => x + u[i]!))
    u = u.map((x, i) => x + p[i]! - z[i]!)
  }
  return z
}

/** The fewest keys whose straight lines stay near all values. */
export function fewKeys(v: readonly number[], step_us: number, most_off: number): SteadyKey[] {
  const keys = [0]
  const fits = (a: number, b: number) => {
    for (let i = a + 1; i < b; i++) if (Math.abs(v[a]! + (v[b]! - v[a]!) * (i - a) / (b - a) - v[i]!) > most_off) return false
    return true
  }
  for (let a = 0; a < v.length - 1;) {
    let b = Math.min(v.length - 1, a + LONGEST_KEY_GAP)
    while (b > a + 1 && !fits(a, b)) b--
    keys.push(a = b)
  }
  return keys.map(i => ({ t_us: Math.round(i * step_us), at: v[i]! }))
}

export function keyAt(keys: readonly SteadyKey[], t_us: number): number {
  const next = keys.findIndex(k => k.t_us > t_us)
  if (next <= 0) return next === 0 ? keys[0]!.at : keys.at(-1)!.at
  const [a, b] = [keys[next - 1]!, keys[next]!]
  return a.at + (b.at - a.at) * (t_us - a.t_us) / (b.t_us - a.t_us)
}

/** Where the subject is at a time, without a small edge that a crop can cut. Null in a longer break. */
function aimAt(aims: readonly Aim[], axis: 'x' | 'y', t_us: number): Span | null {
  const next = aims.findIndex(a => a.t_us > t_us)
  const [a, b] = [aims[next < 0 ? aims.length - 1 : next - 1], aims[next]]
  const [from, to] = [a ?? b, b ?? a]
  if (!from || !to || Math.min(Math.abs(t_us - from.t_us), Math.abs(t_us - to.t_us)) > LONGEST_BREAK_US || to.t_us - from.t_us > LONGEST_BREAK_US) return null
  const part = to === from ? 0 : (t_us - from.t_us) / (to.t_us - from.t_us)
  const at = (i: 0 | 1) => from[axis][i] + (to[axis][i] - from[axis][i]) * part
  const edge = (at(1) - at(0)) * SUBJECT_EDGE
  return [at(0) + edge, at(1) - edge]
}

/** Decides if a shot needs a correction of the shake, and makes a crop that moves against it. It never shows an empty edge. */
export function steadyShot(camera: CameraPath, size: Size, canvas: Size, crop: { focus?: CropPlan['focus']; path?: CropPlan['path'] }, aims: readonly Aim[] = []): Steadied {
  const { step_us } = camera
  const n = camera.x.length
  const { axis, share } = cropOf(size, canvas)
  const shown = { x: axis === 'x' ? share : 1, y: axis === 'y' ? share : 1 }
  const unit = SHORT_SIDE / Math.min(canvas.width, canvas.height)
  const pixels = { x: canvas.width * unit / shown.x, y: canvas.height * unit / shown.y }
  const times = camera.x.map((_, i) => i * step_us)
  const crops = times.map(t => {
    const c = centreAt({ focus: crop.focus ?? { x: 0.5, y: 0.5 }, ...(crop.path ? { path: crop.path } : {}) }, t)
    return { x: clamp(c.x, shown.x / 2, 1 - shown.x / 2), y: clamp(c.y, shown.y / 2, 1 - shown.y / 2) }
  })
  // The picture turns around its middle, and the crop can be far from there.
  const content = {
    x: camera.x.map((v, i) => v - camera.turn[i]! * (crops[i]!.y - 0.5) * size.height / size.width),
    y: camera.y.map((v, i) => v + camera.turn[i]! * (crops[i]!.x - 0.5) * size.width / size.height),
  }
  // The usual distance from the middle of the picture, so a turn counts as the pixels that it moves.
  const arm = Math.hypot(canvas.width * unit, canvas.height * unit) / Math.sqrt(12)
  const window = Math.max(1, Math.round(WINDOW_US / step_us))
  const quickPart = (v: readonly number[], size: number) => { const slow = calm(v, step_us, SHAKE_HZ); return v.map((p, i) => (p - slow[i]!) * size) }
  const shakeOf = (path: { x: readonly number[]; y: readonly number[]; turn: readonly number[] }) => {
    const [x, y, turn] = [quickPart(path.x, pixels.x), quickPart(path.y, pixels.y), quickPart(path.turn, arm)]
    const parts = Array.from({ length: Math.ceil(n / window) }, (_, w) => { const part = x.slice(w * window, (w + 1) * window); return part.reduce((sum, v, i) => sum + v ** 2 + y[w * window + i]! ** 2 + turn[w * window + i]! ** 2, 0) / part.length })
    return Math.sqrt(parts.sort((a, b) => a - b)[Math.floor(parts.length / 2)]!)
  }
  const slow = { x: calm(content.x, step_us), y: calm(content.y, step_us) }
  const range = (v: readonly number[]) => Math.max(...v) - Math.min(...v)
  const before = n > 2 ? shakeOf({ ...content, turn: camera.turn }) : 0
  const moves = Math.max(range(slow.x), range(slow.y)) > LEAST_MOVE
  const answer = (work: CameraWork): Steadied => ({ work, before, after: before, steady: null })
  if (n <= 2 || camera.sure < LEAST_SURE) return answer('unsure')
  const quick = times.slice(1).filter((_, i) => Math.max(Math.abs(camera.x[i + 1]! - camera.x[i]!), Math.abs(camera.y[i + 1]! - camera.y[i]!)) > FASTEST).length
  if (quick > FAST_FRAMES * n) return answer('fast')
  if (before < LEAST_SHAKE) return answer(moves ? 'move' : 'still')

  const turns = shakeOf({ x: camera.x.map(() => 0), y: camera.y.map(() => 0), turn: camera.turn }) >= LEAST_SHAKE / 2
  /** The turn against the shake, as far as the enlarged picture has room for the corners. */
  const against = (zoom: number): SteadyKey[] | null => {
    if (!turns) return null
    const view = { x: shown.x / zoom * size.width, y: shown.y / zoom * size.height }
    const most = Math.min(MOST_TURN, TURN_SHARE * (size.height - view.y) / view.x, TURN_SHARE * (size.width - view.x) / view.y)
    if (most * arm < LEAST_SHAKE / 2) return null
    const seen = calmInside(camera.turn, { low: camera.turn.map(v => v - most), high: camera.turn.map(v => v + most) }, step_us)
    return fewKeys(seen.map((v, i) => v - camera.turn[i]!), step_us, LARGEST_KEY_ERROR / arm)
  }

  const attempt = (zoom: number): Steadied => {
    const turn = against(zoom)
    const widest = Math.max(0, ...(turn ?? []).map(k => Math.abs(k.at)))
    const keys = (a: 'x' | 'y') => {
      const other = a === 'x' ? 'y' : 'x'
      const sides = { x: size.width, y: size.height }
      const plain = shown[a] / zoom / 2
      const half = plain * Math.cos(widest) + shown[other] / zoom / 2 * sides[other] / sides[a] * Math.sin(widest)
      const limits = crops.map((c, i): Span => {
        const at = clamp(c[a], half, 1 - half)
        let [low, high] = [Math.max(half + MARGIN, at - REACH), Math.min(1 - half - MARGIN, at + REACH)]
        const aim = aimAt(aims, a, times[i]!)
        if (aim && aim[1] - aim[0] <= 2 * plain) { low = Math.max(low, Math.min(at, aim[1] - plain)); high = Math.min(high, Math.max(at, aim[0] + plain)) }
        return low < high ? [low, high] : [at, at]
      })
      const centre = crops.map(c => c[a])
      // What the viewer sees of the camera is `content` minus the way of the crop. That difference must be slow.
      const goal = calmInside(content[a], { low: limits.map((l, i) => content[a][i]! + centre[i]! - l[1]), high: limits.map((l, i) => content[a][i]! + centre[i]! - l[0]) }, step_us)
      return fewKeys(goal.map((p, i) => centre[i]! + content[a][i]! - p), step_us, LARGEST_KEY_ERROR / pixels[a])
    }
    const steady: Steady = { zoom, x: keys('x'), y: keys('y'), ...(turn ? { turn } : {}) }
    const seen = (a: 'x' | 'y') => content[a].map((v, i) => v + crops[i]![a] - keyAt(steady[a], times[i]!))
    return { work: moves ? 'shaky_move' : 'shake', before, after: shakeOf({ x: seen('x'), y: seen('y'), turn: camera.turn.map((v, i) => v + (turn ? keyAt(turn, times[i]!) : 0)) }) * zoom, steady }
  }
  const all = ZOOMS.map(attempt)
  const least = Math.min(...all.map(a => a.after))
  const best = all.find(a => a.after <= Math.max(LEAST_SHAKE / 2, least * GOOD_ENOUGH))!
  return best.after <= before * WORTH_IT ? best : { ...best, after: before, steady: null }
}
