import { BEAT_RATE } from '../library/beats'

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
  for (const beat of beats_us) {
    if (beat > spare) break
    const value = power(beat, beat + video_us)
    if (value > high) { high = value; best = beat }
  }
  return best
}
