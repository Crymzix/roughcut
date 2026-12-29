import { DARK } from './moments'

/** `light` is the mean of the picture, 0 to 255, and `brightness` is the correction that the shot already has. */
export interface LitShot { light: number | null; brightness: number; fixed: boolean }

const SMALL_STEP = 1.08
const LARGE_STEP = 1.8
/** The match takes this part of the difference, so a real change of the light stays visible. */
const STRENGTH = 0.6

/** Brings the light of neighbour shots of one scene nearer to each other. A dark shot stays dark, and a large difference is a different light, not a different camera. */
export function matchLight(shots: readonly LitShot[], together: (a: number, b: number) => boolean, most: number): number[] {
  const out = shots.map(s => s.brightness)
  const shown = shots.map(s => s.light === null || s.light < DARK ? null : s.light * (1 + s.brightness / 100))
  for (let from = 0; from < shots.length;) {
    let to = from + 1
    while (to < shots.length && together(to - 1, to)) to++
    const known = shown.slice(from, to).flatMap(v => v === null ? [] : [v]).sort((a, b) => a - b)
    const middle = known.length % 2 ? known[(known.length - 1) / 2]! : (known[known.length / 2 - 1]! + known[known.length / 2]!) / 2
    if (known.length > 1) for (let i = from; i < to; i++) {
      const [light, now] = [shots[i]!.light, shown[i]!]
      const step = now === null ? 1 : Math.max(middle / now, now / middle)
      if (shots[i]!.fixed || light === null || now === null || step < SMALL_STEP || step > LARGE_STEP) continue
      out[i] = Math.round(Math.max(-most, Math.min(most, (now * (middle / now) ** STRENGTH / light - 1) * 100)))
    }
    from = to
  }
  return out
}
