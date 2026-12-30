import { execFile } from 'node:child_process'

export const BEAT_RATE = 11_025
const LONGEST_S = 600
const SIZE = 512
const HOP = 128
const FRAMES_PER_S = BEAT_RATE / HOP
const BANDS = 24
const SLOWEST_BPM = 60
const FASTEST_BPM = 200
/** Below this share of the onset energy, the best period is chance: speech, waves, or free rhythm. */
const CLEAR_BEAT = 0.2
const TIGHTNESS = 100
const YIELD_EVERY = 1_000

export interface Beats { bpm: number | null; beats_us: number[] }
export const NO_BEATS: Beats = { bpm: null, beats_us: [] }

export function decodeMono(file: string): Promise<Float32Array> {
  const args = ['-v', 'error', '-i', file, '-t', String(LONGEST_S), '-vn', '-ac', '1', '-ar', String(BEAT_RATE), '-f', 'f32le', '-']
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: LONGEST_S * BEAT_RATE * 4 + 1024 * 1024, timeout: 120_000 }, (error, out) => {
      if (error) reject(new Error(`This music cannot be read: ${error.message}`))
      else resolve(new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength - (out.byteLength % 4))))
    })
  })
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = (-2 * Math.PI) / len
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(step * k)
      const wi = Math.sin(step * k)
      for (let i = k; i < n; i += len) {
        const j = i + len / 2
        const xr = re[j]! * wr - im[j]! * wi
        const xi = re[j]! * wi + im[j]! * wr
        re[j] = re[i]! - xr; im[j] = im[i]! - xi
        re[i] = re[i]! + xr; im[i] = im[i]! + xi
      }
    }
  }
}

const FINE = 2048

/** The energy of each frequency in the time from `from_us` to `to_us`. */
export function spectra(samples: Float32Array, from_us: number, to_us: number): Array<{ hz: number; energy: Float64Array }> {
  const out: Array<{ hz: number; energy: Float64Array }> = []
  const from = Math.round(from_us / 1e6 * BEAT_RATE)
  for (let start = from; start === from || start + FINE / 2 < to_us / 1e6 * BEAT_RATE; start += FINE) {
    const re = Float64Array.from({ length: FINE }, (_, i) => (samples[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FINE)))
    const im = new Float64Array(FINE)
    fft(re, im)
    out.push({ hz: BEAT_RATE / FINE, energy: Float64Array.from({ length: FINE / 2 }, (_, k) => re[k]! ** 2 + im[k]! ** 2) })
  }
  return out
}

/** How much louder each band gets from one frame to the next. */
async function onsets(samples: Float32Array): Promise<Float64Array> {
  const count = Math.max(0, Math.floor((samples.length - SIZE) / HOP) + 1)
  const out = new Float64Array(count)
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.round((SIZE / 2) ** (b / BANDS)))
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  let before = new Float64Array(BANDS)
  for (let f = 0; f < count; f++) {
    if (f % YIELD_EVERY === YIELD_EVERY - 1) await new Promise(next => setImmediate(next))
    for (let i = 0; i < SIZE; i++) { re[i] = samples[f * HOP + i]! * window[i]!; im[i] = 0 }
    fft(re, im)
    const now = new Float64Array(BANDS)
    let rise = 0
    for (let b = 0; b < BANDS; b++) {
      let energy = 0
      for (let k = edges[b]!; k < Math.max(edges[b]! + 1, edges[b + 1]!); k++) energy += re[k]! ** 2 + im[k]! ** 2
      now[b] = Math.log(1 + 100 * energy)
      if (f > 0) rise += Math.max(0, now[b]! - before[b]!)
    }
    out[f] = rise
    before = now
  }
  return out
}

/** The beats of a piece of music, by dynamic programming over the onsets (Ellis, 2007). */
export async function findBeats(samples: Float32Array): Promise<Beats> {
  const raw = await onsets(samples)
  if (raw.length < FRAMES_PER_S * 4) return NO_BEATS
  const mean = raw.reduce((a, b) => a + b, 0) / raw.length
  const flux = raw.map(v => v - mean)
  const power = flux.reduce((a, v) => a + v * v, 0)
  if (power <= 1e-6) return NO_BEATS

  const strength = (lag: number) => {
    let sum = 0
    for (let i = lag; i < flux.length; i++) sum += flux[i]! * flux[i - lag]!
    return sum / power
  }
  let period = 0
  let best = 0
  let share = 0
  for (let lag = Math.round((60 / FASTEST_BPM) * FRAMES_PER_S); lag <= (60 / SLOWEST_BPM) * FRAMES_PER_S; lag++) {
    const s = strength(lag)
    const score = s * Math.exp(-0.5 * Math.log2((lag / FRAMES_PER_S) / 0.5) ** 2)
    if (score > best) { best = score; period = lag; share = s }
  }
  if (share < CLEAR_BEAT) return NO_BEATS

  const deviation = Math.sqrt(power / flux.length)
  const total = new Float64Array(flux.length)
  const from = new Int32Array(flux.length).fill(-1)
  for (let i = 0; i < flux.length; i++) {
    let gain = 0
    for (let j = Math.max(0, i - 2 * period); j <= i - Math.round(period / 2); j++) {
      const s = total[j]! - TIGHTNESS * Math.log((i - j) / period) ** 2
      if (from[i] === -1 || s > gain) { gain = s; from[i] = j }
    }
    if (gain < 0) { gain = 0; from[i] = -1 }
    total[i] = flux[i]! / deviation + gain
  }
  let end = total.length - 1
  for (let i = Math.max(0, total.length - period); i < total.length; i++) if (total[i]! > total[end]!) end = i
  const frames: number[] = []
  for (let i = end; i >= 0; i = from[i]!) frames.unshift(i)
  if (frames.length < 4) return NO_BEATS
  const bpm = (60 * FRAMES_PER_S * (frames.length - 1)) / (frames.at(-1)! - frames[0]!)
  return { bpm: Math.round(bpm * 10) / 10, beats_us: frames.map(f => Math.round(((f * HOP + SIZE / 2) / BEAT_RATE) * 1e6)) }
}
