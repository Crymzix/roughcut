import type { MediaItem } from '../state/model'
import type { Size } from './crop-path'
import { frameToUs, type Fps } from './frames'
import { pieces, pipe } from './signals'

/** Where the content of the picture is, frame by frame, from the first frame. The first value of each list is 0. */
export interface CameraPath {
  step_us: number
  /** In shares of the width and the height of the picture. */
  x: number[]
  y: number[]
  /** In radians, clockwise. */
  turn: number[]
  /** The share of the frames in which most of the picture agrees on one movement. */
  sure: number
}
export interface Level { w: number; h: number; v: Float32Array }
interface Vector { x: number; y: number; dx: number; dy: number; weight: number }
interface Movement { dx: number; dy: number; turn: number; grow: number }

const LONG_SIDE = 384
const LEVELS = 3
const MOST_RATE = 30
const BLOCK = 16
const GAP = 8
const TURNS = 8
/** Squared gray levels for one pixel. A block below it has a border in one direction only, or none. */
const LEAST_TEXTURE = 12
const WORST_MATCH = 14
/** A dark picture has less texture than this, so the app strengthens it first. The blocks must still agree. */
const USUAL_CONTRAST = 25
const MOST_GAIN = 4
const TRIES = 60
const NEAR = 0.4
/** A block that is further from the camera movement than this has its own movement. */
const APART = 0.8
const AT_REST = 0.12
const REST_SHARE = 0.3
const LEAST_BLOCKS = 10
const LEAST_AGREEMENT = 0.45
const LEAD_FRAMES = 6
/** The renderer shows the last frame at or before a time. A decoder rounds that time by less than this. */
const ROUNDING_US = 200
const YIELD_EVERY = 4
const PATHS_KEPT = 400

/** The frame rate of the measurement: the one of the timeline, or a whole part of it. */
export function motionRate(fps: Fps): Fps { return { num: fps.num, den: fps.den * Math.max(1, Math.ceil(fps.num / fps.den / MOST_RATE - 0.01)) } }

export function gainOf(gray: Uint8Array): number {
  let [sum, square] = [0, 0]
  for (const v of gray) { sum += v; square += v * v }
  const spread = Math.sqrt(square / gray.length - (sum / gray.length) ** 2)
  return Math.min(MOST_GAIN, Math.max(1, USUAL_CONTRAST / Math.max(spread, 1e-6)))
}

export function pyramid(gray: Uint8Array, w: number, h: number, gain = 1): Level[] {
  const levels: Level[] = [{ w, h, v: Float32Array.from(gray, v => v * gain) }]
  while (levels.length < LEVELS) {
    const big = levels.at(-1)!
    const small: Level = { w: big.w >> 1, h: big.h >> 1, v: new Float32Array((big.w >> 1) * (big.h >> 1)) }
    for (let y = 0; y < small.h; y++) for (let x = 0; x < small.w; x++) {
      const i = 2 * y * big.w + 2 * x
      small.v[y * small.w + x] = (big.v[i]! + big.v[i + 1]! + big.v[i + big.w]! + big.v[i + big.w + 1]!) / 4
    }
    levels.push(small)
  }
  return levels
}

const block = new Float32Array(BLOCK * BLOCK)
const across = new Float32Array(BLOCK * BLOCK)
const down = new Float32Array(BLOCK * BLOCK)
const moved = new Float32Array(BLOCK * BLOCK)

/** Moves a block of `a` over `b` until it fits (Lucas-Kanade). A `flat` block has too little texture, and a `lost` one fits nowhere. */
function track(a: Level, b: Level, cx: number, cy: number, from: { dx: number; dy: number }, finest: boolean): { dx: number; dy: number } | 'flat' | 'lost' | 'outside' {
  const left = Math.min(a.w - BLOCK - 1, Math.max(1, Math.round(cx) - BLOCK / 2))
  const top = Math.min(a.h - BLOCK - 1, Math.max(1, Math.round(cy) - BLOCK / 2))
  let [xx, xy, yy, light] = [0, 0, 0, 0]
  for (let y = 0, n = 0; y < BLOCK; y++) for (let x = 0; x < BLOCK; x++, n++) {
    const i = (top + y) * a.w + left + x
    const gx = (a.v[i + 1]! - a.v[i - 1]!) / 2
    const gy = (a.v[i + a.w]! - a.v[i - a.w]!) / 2
    block[n] = a.v[i]!
    across[n] = gx
    down[n] = gy
    light += a.v[i]!
    xx += gx * gx; xy += gx * gy; yy += gy * gy
  }
  const size = BLOCK * BLOCK
  light /= size
  const weakest = ((xx + yy) - Math.hypot(xx - yy, 2 * xy)) / 2 / size
  if (weakest < LEAST_TEXTURE) return finest ? 'flat' : from
  const det = xx * yy - xy * xy
  let { dx, dy } = from
  let miss = Infinity
  for (let turn = 0; turn < TURNS; turn++) {
    const px = left + dx
    const py = top + dy
    if (px < 0 || py < 0 || px + BLOCK >= b.w || py + BLOCK >= b.h) return 'outside'
    const [ix, iy] = [Math.floor(px), Math.floor(py)]
    const [fx, fy] = [px - ix, py - iy]
    let now = 0
    for (let y = 0, n = 0; y < BLOCK; y++) for (let x = 0, i = (iy + y) * b.w + ix; x < BLOCK; x++, i++, n++) {
      const v = (1 - fy) * ((1 - fx) * b.v[i]! + fx * b.v[i + 1]!) + fy * ((1 - fx) * b.v[i + b.w]! + fx * b.v[i + b.w + 1]!)
      moved[n] = v
      now += v
    }
    now /= size
    let [ex, ey] = [0, 0]
    miss = 0
    for (let n = 0; n < size; n++) {
      const e = moved[n]! - now - block[n]! + light
      ex += across[n]! * e
      ey += down[n]! * e
      miss += Math.abs(e)
    }
    const sx = (yy * ex - xy * ey) / det
    const sy = (xx * ey - xy * ex) / det
    dx -= sx
    dy -= sy
    if (Math.abs(sx) + Math.abs(sy) < 0.01) break
  }
  if (Math.hypot(dx - from.dx, dy - from.dy) > BLOCK / 2) return finest ? 'lost' : from
  return finest && miss / size > WORST_MATCH ? 'lost' : { dx, dy }
}

function vectorsOf(a: readonly Level[], b: readonly Level[]): { vectors: Vector[]; lost: number } {
  const { w, h } = a[0]!
  const out: Vector[] = []
  let lost = 0
  for (let cy = BLOCK; cy <= h - BLOCK; cy += BLOCK + GAP) for (let cx = BLOCK; cx <= w - BLOCK; cx += BLOCK + GAP) {
    let at: ReturnType<typeof track> = { dx: 0, dy: 0 }
    for (let l = a.length - 1; l >= 0 && typeof at === 'object'; l--) {
      at = track(a[l]!, b[l]!, cx / 2 ** l, cy / 2 ** l, at, l === 0)
      if (typeof at === 'object' && l) at = { dx: at.dx * 2, dy: at.dy * 2 }
    }
    if (at === 'lost') lost++
    // A subject is more often in the middle, so the edges tell more about the camera.
    if (typeof at === 'object') out.push({ x: cx - w / 2, y: cy - h / 2, ...at, weight: 1 + Math.max(Math.abs(cx / w - 0.5), Math.abs(cy / h - 0.5)) * 2 })
  }
  return { vectors: out, lost }
}

const REST: Movement = { dx: 0, dy: 0, turn: 0, grow: 0 }
const missOf = (v: Vector, m: Movement) => Math.hypot(m.dx - m.turn * v.y + m.grow * v.x - v.dx, m.dy + m.turn * v.x + m.grow * v.y - v.dy)

/** The shift, turn and enlargement that fit these vectors best. */
function fit(vectors: readonly Vector[]): Movement {
  let [n, x, y, dx, dy] = [0, 0, 0, 0, 0]
  for (const v of vectors) { n += v.weight; x += v.weight * v.x; y += v.weight * v.y; dx += v.weight * v.dx; dy += v.weight * v.dy }
  x /= n; y /= n; dx /= n; dy /= n
  let [square, turn, grow] = [0, 0, 0]
  for (const v of vectors) {
    const [ax, ay, bx, by] = [v.x - x, v.y - y, v.dx - dx, v.dy - dy]
    square += v.weight * (ax * ax + ay * ay)
    turn += v.weight * (ax * by - ay * bx)
    grow += v.weight * (ax * bx + ay * by)
  }
  turn /= square || 1
  grow /= square || 1
  return { dx: dx + turn * y - grow * x, dy: dy - turn * x - grow * y, turn, grow }
}

/** The movement that most of the picture shares between two frames, or null when the picture does not say. */
export function movementOf(a: readonly Level[], b: readonly Level[]): Movement | null {
  return shared(vectorsOf(a, b).vectors)
}

/** What stays between two frames after the shift, the turn and the zoom of the camera. Null when the picture shows too little. */
export interface OwnMovement {
  /** The share of the blocks that move on their own. */
  own: number
  /** The difference of the light that the movement of the camera does not explain, as a share of the detail in the picture. */
  left: number
  /** How far the camera moved, as a share of the picture. Null when the picture does not agree on one movement. */
  camera: number | null
}
export function ownMovement(a: readonly Level[], b: readonly Level[]): OwnMovement | null {
  const { vectors, lost } = vectorsOf(a, b)
  if (vectors.length + lost < LEAST_BLOCKS) return null
  const camera = shared(vectors)
  if (!camera) return { own: 1, left: 1, camera: null }
  const apart = vectors.filter(v => missOf(v, camera) > APART).length
  return { own: (apart + lost) / (vectors.length + lost), left: leftOver(a[1]!, b[1]!, { ...camera, dx: camera.dx / 2, dy: camera.dy / 2 }),
    camera: Math.hypot(camera.dx, camera.dy) / a[0]!.w + Math.abs(camera.grow) + Math.abs(camera.turn) }
}

function leftOver(a: Level, b: Level, m: Movement): number {
  const { w, h } = a
  let [n, light] = [0, 0]
  const off = new Float32Array(w * h).fill(NaN)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const [rx, ry] = [x - w / 2, y - h / 2]
    const px = x + m.dx - m.turn * ry + m.grow * rx
    const py = y + m.dy + m.turn * rx + m.grow * ry
    if (px < 0 || py < 0 || px >= w - 1 || py >= h - 1) continue
    const [ix, iy] = [Math.floor(px), Math.floor(py)]
    const [fx, fy, i] = [px - ix, py - iy, iy * w + ix]
    const d = (1 - fy) * ((1 - fx) * b.v[i]! + fx * b.v[i + 1]!) + fy * ((1 - fx) * b.v[i + w]! + fx * b.v[i + w + 1]!) - a.v[y * w + x]!
    off[y * w + x] = d
    light += d
    n++
  }
  light /= n || 1
  let [miss, detail] = [0, 0]
  off.forEach((d, i) => {
    if (Number.isNaN(d)) return
    miss += Math.abs(d - light)
    detail += Math.abs(a.v[i + 1]! - a.v[i - 1]!) + Math.abs(a.v[i + w]! - a.v[i - w]!)
  })
  return Math.min(1, miss / Math.max(detail, n))
}

function shared(vectors: readonly Vector[]): Movement | null {
  if (vectors.length < LEAST_BLOCKS) return null
  const all = vectors.reduce((n, v) => n + v.weight, 0)
  const near = (m: Movement, limit: number) => vectors.filter(v => missOf(v, m) < limit)
  const share = (list: readonly Vector[]) => list.reduce((n, v) => n + v.weight, 0) / all
  let best: Vector[] = []
  let most = 0
  let seed = 1
  const next = () => { seed = seed * 48271 % 2147483647; return seed % vectors.length }
  for (let i = 0; i < TRIES; i++) {
    const [p, q] = [vectors[next()]!, vectors[next()]!]
    if (Math.hypot(p.x - q.x, p.y - q.y) < 2 * BLOCK) continue
    const list = near(fit([p, q]), NEAR)
    const s = share(list)
    if (s > most) { most = s; best = list }
  }
  if (best.length < LEAST_BLOCKS) return null
  for (let i = 0; i < 3; i++) best = near(fit(best), NEAR)
  if (best.length < LEAST_BLOCKS) return null
  const found = fit(best)
  // Many blocks at exact rest are not a chance. The camera is on a stand, and the larger group is a subject.
  if (Math.hypot(found.dx, found.dy) > NEAR && share(near(REST, AT_REST)) >= REST_SHARE) return REST
  return share(best) >= LEAST_AGREEMENT ? found : null
}

type Measure = (item: MediaItem, size: Size, start_us: number, length_us: number, fps: Fps, signal: AbortSignal) => Promise<CameraPath>

/** The second look and each repair ask for the same shots again. */
export function remembered(measure: Measure): Measure {
  const known = new Map<string, CameraPath>()
  return async (item, size, start_us, length_us, fps, signal) => {
    const key = [item.file_hash_blake3, start_us, length_us, fps.num, fps.den].join(':')
    const found = known.get(key) ?? await measure(item, size, start_us, length_us, fps, signal)
    if (known.size >= PATHS_KEPT) known.delete(known.keys().next().value!)
    known.set(key, found)
    return found
  }
}

/** Measures the frames that the timeline shows for this part of a file. */
export async function measureCamera(file: string, size: Size, start_us: number, length_us: number, fps: Fps, signal: AbortSignal): Promise<CameraPath> {
  const rate = motionRate(fps)
  const step_us = 1e6 * rate.den / rate.num
  const part = LONG_SIDE / Math.max(size.width, size.height)
  const w = 2 * Math.round(size.width * part / 2)
  const h = 2 * Math.round(size.height * part / 2)
  const lead = Math.min(LEAD_FRAMES, Math.floor(start_us / step_us))
  const frames = Math.max(1, Math.round(length_us / step_us))
  const from = (start_us - frameToUs(lead, rate)) / 1e6
  const out: CameraPath = { step_us, x: [], y: [], turn: [], sure: 0 }
  let before: Level[] | null = null
  let index = -lead
  let steps: Array<Movement | null> = []
  let gain = 0
  await pipe(['-hwaccel', 'auto', '-ss', String(from), '-t', String((lead + frames + 1) * step_us / 1e6), '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', `settb=1/1000000,setpts=PTS-${ROUNDING_US},fps=${rate.num}/${rate.den}:start_time=0:round=up,scale=${w}:${h}:flags=area,format=gray`, '-frames:v', String(lead + frames), '-f', 'rawvideo', '-'], signal, pieces(w * h, async raw => {
    if (index++ < 0) return
    gain ||= gainOf(raw)
    const now = pyramid(raw, w, h, gain)
    if (before) steps.push(movementOf(before, now))
    before = now
    if (index % YIELD_EVERY === 0) await new Promise(next => setImmediate(next))
  }))
  if (!before) throw new Error('This part of the video has no picture that the app can read.')
  const known = steps.filter(s => s !== null)
  out.sure = steps.length ? known.length / steps.length : 0
  steps = steps.map((s, i) => s ?? steps.slice(0, i).findLast(p => p !== null) ?? known[0] ?? REST)
  let [x, y, turn] = [0, 0, 0]
  for (const s of [REST, ...steps] as Movement[]) { x += s.dx / w; y += s.dy / h; turn += s.turn; out.x.push(x); out.y.push(y); out.turn.push(turn) }
  return out
}
