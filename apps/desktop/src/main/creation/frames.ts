export interface Fps { num: number; den: number }

export const frameToUs = (frame: number, fps: Fps): number => Math.round((frame * 1e6 * fps.den) / fps.num)
export const usToFrames = (us: number, fps: Fps): number => Math.round((us * fps.num) / (1e6 * fps.den))
export const wholeFrames = (us: number, fps: Fps): number => Math.floor((us * fps.num) / (1e6 * fps.den) + 1e-6)

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

export interface LengthLimits { want: number; min: number; max: number }

/** Lengths in frames that add up to `total`. Without a solution, the sum is as near as the limits allow. */
export function shareFrames(shots: readonly LengthLimits[], total: number): number[] {
  if (!shots.length) return []
  const low = shots.reduce((n, s) => n + s.min, 0)
  const high = shots.reduce((n, s) => n + s.max, 0)
  if (total <= low) return shots.map(s => s.min)
  if (total >= high) return shots.map(s => s.max)
  const lengths = (k: number) => shots.map(s => clamp(s.want * k, s.min, s.max))
  let a = 0
  let b = Math.max(...shots.map(s => s.max / Math.max(s.want, 1e-6)))
  for (let i = 0; i < 60; i++) {
    const k = (a + b) / 2
    if (lengths(k).reduce((n, v) => n + v, 0) < total) a = k; else b = k
  }
  const exact = lengths(b)
  const out = exact.map(Math.floor)
  let rest = total - out.reduce((n, v) => n + v, 0)
  const order = exact.map((v, i) => ({ i, part: v - Math.floor(v) })).sort((x, y) => y.part - x.part || x.i - y.i)
  while (rest > 0) for (const { i } of order) if (rest > 0 && out[i]! < shots[i]!.max) { out[i]!++; rest-- }
  return out
}

/** Moves each inner cut to a near beat. The total length stays the same, and each shot stays inside its limits. */
export function cutsToBeats(lengths: readonly number[], shots: readonly LengthLimits[], beats: readonly number[], reach: number): number[] {
  const out = [...lengths]
  let start = 0
  for (let i = 0; i < out.length - 1; i++) {
    const cut = start + out[i]!
    let best = 0
    let distance = reach + 1
    for (const beat of beats) {
      const move = beat - cut
      const left = out[i]! + move
      const right = out[i + 1]! - move
      if (Math.abs(move) < distance && left >= shots[i]!.min && left <= shots[i]!.max && right >= shots[i + 1]!.min && right <= shots[i + 1]!.max) { best = move; distance = Math.abs(move) }
    }
    out[i]! += best
    out[i + 1]! -= best
    start += out[i]!
  }
  return out
}
