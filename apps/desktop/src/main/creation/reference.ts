import { HDR_TRANSFERS } from '../media/normalRange'
import type { MediaItem } from '../state/model'
import type { Span } from '../library/library'
import { overlapUs } from './moments'
import { measureVideo, pieces, pipe, STEP_US, type Signals } from './signals'
import type { Section } from './story'

const PARTS = 6
const FEWEST_SHOTS = 3
const SHOTS_FOR_PACING = 8
const LONGEST_REFERENCE_US = 20 * 60_000_000
const COLOR_W = 64
const COLOR_H = 36
const BLACK = 0.03
/** No movement at all, so there is no curve of the energy. */
const STILL = 0.001
const QUIET_RANGE_DB = 20
const TEMPO = { low: 0.35, high: 2.5 }
const MOST_SPREAD = 0.6
const SWING = [-0.5, 0.9, -1, 0.3, 1.1, -0.8, 0.4, -0.4]

/** Means over the video, 0 to 1. `warmth` is below 0 for a blue picture. */
export interface StyleColor { brightness: number; contrast: number; saturation: number; warmth: number }

/** What the app measured in a reference video. Null means that the app could not measure it. */
export interface StyleFacts {
  length_us: number
  shots: number
  /** The median, and the limits of the middle half. */
  shot_us: number
  short_us: number
  long_us: number
  /** How much neighbouring shots differ in length. 0 is a fixed rhythm. */
  spread: number
  opening_us: number
  /** The length of the shots in each part of the video, relative to the mean. */
  pacing: number[] | null
  /** Movement and loudness in each part, relative to the strongest part. */
  energy: number[] | null
  /** The camera movement in each step, as a share of the picture size. */
  camera: number | null
  color: StyleColor | null
}
export interface AppliedStyle { facts: StyleFacts; intensity: number }
/** The part of a style that changes the sections of a story. */
export interface Rhythm { strength: number; opening: number; spread: number; pacing: number[] | null; energy: number[] | null }

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))
const round = (v: number) => Math.round(v * 1000) / 1000
const quantile = (sorted: readonly number[], share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!

export function colorOf(rgb: Uint8Array): StyleColor {
  let light = 0, squares = 0, chroma = 0, warm = 0
  const n = rgb.length / 3
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i]! / 255, g = rgb[i + 1]! / 255, b = rgb[i + 2]! / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    light += y
    squares += y * y
    chroma += Math.max(r, g, b) - Math.min(r, g, b)
    warm += r - b
  }
  return { brightness: light / n, contrast: Math.sqrt(Math.max(0, squares / n - (light / n) ** 2)), saturation: chroma / n, warmth: warm / n }
}

export function meanColor(frames: readonly StyleColor[]): StyleColor | null {
  const lit = frames.filter(f => f.brightness > BLACK)
  if (!lit.length) return null
  const of = (key: keyof StyleColor) => round(mean(lit.map(f => f[key])))
  return { brightness: of('brightness'), contrast: of('contrast'), saturation: of('saturation'), warmth: of('warmth') }
}

function curves(shots: readonly Span[], length_us: number, s: Signals): Pick<StyleFacts, 'energy' | 'camera'> {
  const cuts = new Set(shots.slice(1).flatMap(c => [Math.floor(c.start_us / STEP_US), Math.ceil(c.start_us / STEP_US)]))
  const steps = s.change.map((_, i) => i).filter(i => i > 0 && !cuts.has(i))
  if (!steps.length) return { energy: null, camera: null }
  const camera = round(mean(steps.map(i => Math.hypot(s.pan_x[i]!, s.pan_y[i]!))))
  const inPart = (list: readonly number[], p: number) => list.filter(i => Math.min(PARTS - 1, Math.floor((i * STEP_US * PARTS) / length_us)) === p)
  const parts = Array.from({ length: PARTS }, (_, p) => inPart(steps, p))
  if (parts.some(p => !p.length)) return { energy: null, camera }
  const moves = parts.map(p => mean(p.map(i => s.change[i]!)))
  const most = Math.max(...moves)
  if (most < STILL) return { energy: null, camera }
  const heard = s.sound && parts.map((_, p) => inPart(s.sound!.map((_v, i) => i), p).map(i => 10 ** (s.sound![i]! / 10)))
  const loud = heard?.every(p => p.length) ? heard.map(p => 10 * Math.log10(mean(p) + 1e-9)) : null
  return { camera, energy: moves.map((m, p) => round(loud ? (m / most + clamp(1 + (loud[p]! - Math.max(...loud)) / QUIET_RANGE_DB, 0, 1)) / 2 : m / most)) }
}

export function factsOf(shots: readonly Span[], signals: Signals | null, color: StyleColor | null): StyleFacts {
  if (shots.length < FEWEST_SHOTS) throw new Error('no_rhythm')
  const lengths = shots.map(s => s.end_us - s.start_us)
  const sorted = [...lengths].sort((a, b) => a - b)
  const length_us = shots.at(-1)!.end_us
  const steps = lengths.slice(1).map((l, i) => Math.log(l / lengths[i]!))
  const part = length_us / PARTS
  const pacing = shots.length < SHOTS_FOR_PACING ? null : Array.from({ length: PARTS }, (_, p) => {
    const here = { start_us: p * part, end_us: (p + 1) * part }
    return round(part / shots.reduce((n, s) => n + overlapUs(s, here) / (s.end_us - s.start_us), 0) / mean(lengths))
  })
  return {
    length_us, shots: shots.length, shot_us: quantile(sorted, 0.5), short_us: quantile(sorted, 0.25), long_us: quantile(sorted, 0.75),
    spread: round(Math.min(MOST_SPREAD, Math.sqrt(mean(steps.map(s => s * s)) / 2))), opening_us: lengths[0]!, pacing,
    ...(signals ? curves(shots, length_us, signals) : { energy: null, camera: null }), color,
  }
}

async function measureColor(file: string, signal: AbortSignal): Promise<StyleColor | null> {
  const frames: StyleColor[] = []
  await pipe(['-hwaccel', 'auto', '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `fps=2,scale=${COLOR_W}:${COLOR_H}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'], signal,
    pieces(COLOR_W * COLOR_H * 3, raw => { frames.push(colorOf(raw)) }))
  return meanColor(frames)
}

export interface ReferenceTools {
  /** Reads the facts of a file. The file does not enter a project. */
  probe: (file: string) => Promise<MediaItem>
  hash: (file: string) => Promise<string>
  shots: (item: MediaItem) => Promise<Span[]>
}

export async function measureReference(file: string, tools: ReferenceTools, signal: AbortSignal): Promise<StyleFacts> {
  const probed = await tools.probe(file)
  const { duration_us, video, audio } = probed.metadata
  if (probed.kind !== 'Video' || !video || !duration_us) throw new Error('no_reference')
  if (duration_us > LONGEST_REFERENCE_US) throw new Error('long_reference')
  const shots = await tools.shots({ ...probed, file_hash_blake3: await tools.hash(file) })
  signal.throwIfAborted()
  if (shots.length < FEWEST_SHOTS) throw new Error('no_rhythm')
  const signals = await measureVideo(file, audio ? file : null, signal)
  return factsOf(shots, signals, HDR_TRANSFERS.includes(String(video.color_transfer)) ? null : await measureColor(file, signal))
}

const blend = (own: number, theirs: number, strength: number) => own ** (1 - strength) * theirs ** strength

export const shotLength = (own_us: number, style: AppliedStyle | null | undefined): number => style ? blend(own_us, style.facts.shot_us, style.intensity) : own_us

export function rhythmOf({ facts, intensity }: AppliedStyle): Rhythm {
  return { strength: intensity, opening: facts.opening_us / facts.shot_us, spread: facts.spread, pacing: facts.pacing, energy: facts.energy }
}

/** Gives each shot of the story the pace and the energy that the reference has at the same place. */
export function inRhythm(sections: readonly Section[], rhythm: Rhythm | undefined): Section[] {
  if (!rhythm) return [...sections]
  const { strength, opening, spread, pacing, energy } = rhythm
  return sections.map((s, i) => {
    const part = Math.min(PARTS - 1, Math.floor(((i + 0.5) / sections.length) * PARTS))
    const first = s.role === 'opening'
    const wanted = first ? opening : pacing?.[part] ?? s.tempo
    const tempo = blend(s.tempo, clamp(wanted, TEMPO.low, TEMPO.high), strength) * (first ? 1 : Math.exp(spread * strength * SWING[i % SWING.length]!))
    const motion = energy ? (s.wants.motion ?? 0) * (1 - strength) + 0.6 * energy[part]! * strength : s.wants.motion
    return { ...s, tempo: clamp(tempo, TEMPO.low, TEMPO.high), wants: { ...s.wants, ...(motion === undefined ? {} : { motion }) } }
  })
}
