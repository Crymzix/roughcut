import { BEAT_RATE } from '../library/beats'

/** With an end this near and a level this close to the best, the music can finish by itself. */
const NEAR_THE_END_US = 1_000_000
const REAL_ENDING = 0.85
const BEATS_IN_A_SHOT = 4
const STEP = Math.round(BEAT_RATE / 10)

/** Where the music starts, so that its strongest part plays. The start is on a beat, and the music does not end before the video. */
export function musicStart(samples: Float32Array, beats_us: readonly number[], length_us: number, video_us: number): number {
  const spare = length_us - video_us
  if (spare <= 0) return 0
  const loud: number[] = [0]
  for (let i = 0; i + STEP <= samples.length; i += STEP) {
    let sum = 0
    for (let j = i; j < i + STEP; j++) sum += samples[j]! ** 2
    loud.push(loud.at(-1)! + sum / STEP)
  }
  const at = (us: number) => Math.min(loud.length - 1, Math.max(0, Math.round((us / 1e6) * 10)))
  const power = (from: number, to: number) => (loud[at(to)]! - loud[at(from)]!) / Math.max(1, at(to) - at(from))
  let best = 0
  let high = power(0, video_us) * 1.05
  let last = 0
  for (const beat of beats_us) {
    if (beat > spare) break
    last = beat
    const value = power(beat, beat + video_us)
    if (value > high) { high = value; best = beat }
  }
  return spare - last < NEAR_THE_END_US && power(last, last + video_us) >= high * REAL_ENDING ? last : best
}

export interface Sound { length_us: number; bpm: number | null; loud: { mean_db: number; spread_db: number }
  /** The share of the time with a singer, or null when the app does not know. */
  sung?: number | null
}

/** The level of the music, and how much it changes. Music that hardly changes is better under speech. */
export function loudnessOf(samples: Float32Array): Sound['loud'] {
  const levels: number[] = []
  for (let i = 0; i + BEAT_RATE <= samples.length; i += BEAT_RATE) {
    let sum = 0
    for (let j = i; j < i + BEAT_RATE; j++) sum += samples[j]! ** 2
    levels.push(Math.max(-60, 10 * Math.log10(sum / BEAT_RATE + 1e-9)))
  }
  if (!levels.length) return { mean_db: -60, spread_db: 0 }
  const mean_db = levels.reduce((a, b) => a + b, 0) / levels.length
  return { mean_db, spread_db: Math.sqrt(levels.reduce((n, l) => n + (l - mean_db) ** 2, 0) / levels.length) }
}

/** How well a piece of music fits, 0 to 1. The length counts the most, then the tempo for the length of the shots, then a steady level under speech. A singer disturbs the words of other people. */
export function fitOf({ length_us, bpm, loud, sung }: Sound, { target_us, shot_us, talk }: { target_us: number; shot_us: number; talk: number }): number {
  const wanted = Math.min(140, Math.max(75, 60 * BEATS_IN_A_SHOT / (shot_us / 1e6)))
  const tempo = bpm === null ? 0.4 : Math.exp(-((Math.log2(bpm / wanted) / 0.6) ** 2))
  const steady = Math.exp(-((loud.spread_db / 6) ** 2))
  const heard = loud.mean_db > -45 ? 1 : 0
  return heard * (0.5 * Math.min(1, length_us / target_us) + (0.4 - 0.2 * talk) * tempo + (0.1 + 0.2 * talk) * steady) * (1 - 0.6 * talk * (sung ?? 0))
}
