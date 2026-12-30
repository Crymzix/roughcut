import { spawn } from 'node:child_process'
import type { Readable } from 'node:stream'
import { normalRange } from '../media/normalRange'
import type { SoundKinds } from '../library/vision'
import { gainOf, ownMovement, pyramid, type Level } from './camera-motion'

export const SIGNALS_VERSION = 3
export const STEP_US = 125_000
const RATE = 1e6 / STEP_US
const W = 160
const H = 90
const SOUND_RATE = 8_000
const REACH = 12
const YIELD_EVERY = 64
export const MOVES_STEP_US = 500_000
const MOVES_SIDE = 288
/** After this time, the app measures each second step. A short clip needs each one. */
const ALL_MOVES = 24

/** Measurements of one video, one value for each step of `STEP_US`. */
export interface Signals {
  light: number[]
  /** The share of the picture that is fully black or fully white. */
  clipped: number[]
  sharp: number[]
  /** How much the picture changes from one step to the next, 0 to 1. */
  change: number[]
  /** The movement of the camera, as a share of the picture size. */
  pan_x: number[]
  pan_y: number[]
  /** Loudness in dBFS, or null for a file without sound. */
  sound: number[] | null
  /** What moves in the picture without the camera, one value for each `MOVES_STEP_US`. Absent when the app did not measure it. */
  moves?: Moves
  /** What kind of sound each second holds. Null when the app could not tell, which is not the same as silence. */
  kinds?: SoundKinds | null
}
/** Null: the app did not measure this step, or the picture shows too little. See `OwnMovement`. */
export interface Moves { own: Array<number | null>; left: Array<number | null>; camera: Array<number | null> }

export function pipe(args: string[], signal: AbortSignal, take: (chunk: Buffer) => Promise<void> | void, second?: (chunk: Buffer) => Promise<void> | void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe', ...(second ? ['pipe' as const] : [])], signal })
    let problem = ''
    child.stderr!.on('data', (d: Buffer) => { problem = (problem + d.toString()).slice(-2000) })
    const drain = async (from: Readable, to: typeof take) => { for await (const chunk of from) await to(chunk as Buffer) }
    const read = Promise.all([drain(child.stdout!, take), ...(second ? [drain(child.stdio[3] as Readable, second)] : [])])
    read.catch(() => child.kill())
    child.on('error', reject)
    child.on('close', code => {
      read.then(() => code === 0 ? resolve() : reject(new Error(`The app could not measure this video: ${problem.trim().split('\n').at(-1) || `code ${code}`}`)), reject)
    })
  })
}

/** Cuts a stream into pieces of `size` bytes. */
export function pieces(size: number, each: (piece: Buffer) => Promise<void> | void) {
  let rest: Buffer = Buffer.alloc(0)
  return async (chunk: Buffer) => {
    rest = rest.length ? Buffer.concat([rest, chunk]) : chunk
    let at = 0
    for (; at + size <= rest.length; at += size) await each(rest.subarray(at, at + size))
    rest = Buffer.from(rest.subarray(at))
  }
}

/** The shift between two brightness profiles, with a part of a step from a parabola. */
function shiftOf(a: Float64Array, b: Float64Array): number {
  const cost = (s: number) => {
    let sum = 0
    let n = 0
    for (let i = Math.max(0, -s); i < Math.min(a.length, a.length - s); i++) { sum += Math.abs(a[i]! - b[i + s]!); n++ }
    return sum / n
  }
  let best = 0
  let low = cost(0)
  for (let s = 1; s <= REACH; s++) for (const v of [s, -s]) { const c = cost(v); if (c < low * 0.98) { low = c; best = v } }
  if (Math.abs(best) === REACH) return best
  const left = cost(best - 1)
  const right = cost(best + 1)
  const bend = left - 2 * low + right
  return bend > 1e-9 ? best + (left - right) / (2 * bend) : best
}

export function measureFrame(frame: Uint8Array, before: { frame: Uint8Array; columns: Float64Array; rows: Float64Array } | null) {
  const columns = new Float64Array(W)
  const rows = new Float64Array(H)
  let sum = 0
  let squares = 0
  let clipped = 0
  let edges = 0
  let change = 0
  for (let y = 0, i = 0; y < H; y++) {
    for (let x = 0; x < W; x++, i++) {
      const v = frame[i]!
      sum += v
      squares += v * v
      if (v < 6 || v > 249) clipped++
      columns[x]! += v / H
      rows[y]! += v / W
      if (x > 0 && y > 0 && x < W - 1 && y < H - 1) edges += Math.abs(4 * v - frame[i - 1]! - frame[i + 1]! - frame[i - W]! - frame[i + W]!)
      if (before) change += Math.abs(v - before.frame[i]!)
    }
  }
  const n = W * H
  const light = sum / n
  const spread = Math.sqrt(Math.max(0, squares / n - light * light))
  return {
    columns, rows, light, clipped: clipped / n, sharp: edges / n / (spread + 8), change: change / n / 255,
    pan_x: before ? shiftOf(before.columns, columns) / W : 0,
    pan_y: before ? shiftOf(before.rows, rows) / H : 0,
  }
}

const round = (v: number) => Math.round(v * 10_000) / 10_000

/** `soundFile` is the file with the sound, or null. A small copy of the picture gives the same values faster. */
export async function measureVideo(file: string, soundFile: string | null, signal: AbortSignal): Promise<Signals> {
  const out: Signals = { light: [], clipped: [], sharp: [], change: [], pan_x: [], pan_y: [], sound: soundFile ? [] : null }
  let before: Parameters<typeof measureFrame>[1] = null
  let count = 0
  const moves: Moves = { own: [], left: [], camera: [] }
  let last: { raw: Buffer; levels: Level[] | null; gain: number } | null = null
  const range = await normalRange(file)
  const picture = pipe(['-hwaccel', 'auto', '-i', file, '-an', '-sn', '-dn',
    '-filter_complex', `[0:v:0]split=2[a][b];[a]fps=${RATE},scale=${W}:${H}:flags=area${range},format=gray[small];[b]fps=${1e6 / MOVES_STEP_US},crop='min(iw,ih)':'min(iw,ih)',scale=${MOVES_SIDE}:${MOVES_SIDE}:flags=area${range},format=gray[square]`,
    '-map', '[small]', '-f', 'rawvideo', 'pipe:1', '-map', '[square]', '-f', 'rawvideo', 'pipe:3'], signal, pieces(W * H, async raw => {
    const frame = Uint8Array.from(raw)
    const m = measureFrame(frame, before)
    before = { frame, columns: m.columns, rows: m.rows }
    for (const key of ['light', 'clipped', 'sharp', 'change', 'pan_x', 'pan_y'] as const) out[key].push(round(m[key]))
    if (++count % YIELD_EVERY === 0) await new Promise(next => setImmediate(next))
  }), pieces(MOVES_SIDE * MOVES_SIDE, async raw => {
    const now = { raw: Buffer.from(raw), levels: null as Level[] | null, gain: 1 }
    if (last) {
      const step = moves.own.length
      const measure = step < ALL_MOVES || step % 2 === 0
      const gain = measure ? gainOf(last.raw) : 1
      const found = measure ? ownMovement(last.levels && last.gain === gain ? last.levels : pyramid(last.raw, MOVES_SIDE, MOVES_SIDE, gain), now.levels = pyramid(raw, MOVES_SIDE, MOVES_SIDE, now.gain = gain)) : null
      for (const key of ['own', 'left', 'camera'] as const) moves[key].push(found?.[key] == null ? null : round(found[key]))
      await new Promise(next => setImmediate(next))
    }
    last = now
  }))
  const samples = SOUND_RATE / RATE
  const sound = soundFile ? pipe(['-i', soundFile, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(SOUND_RATE), '-f', 's16le', '-'], signal, pieces(samples * 2, raw => {
    let power = 0
    for (let i = 0; i < samples; i++) power += (raw.readInt16LE(i * 2) / 32768) ** 2
    out.sound!.push(Math.round(Math.max(-90, 10 * Math.log10(power / samples + 1e-9)) * 10) / 10)
  })) : Promise.resolve()
  await Promise.all([picture, sound])
  out.moves = moves
  if (!out.light.length) throw new Error('This video has no picture that the app can read.')
  return out
}
