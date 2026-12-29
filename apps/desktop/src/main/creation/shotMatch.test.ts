import { describe, expect, it } from 'vitest'
import { matchLight, type LitShot } from './shotMatch'

const shot = (light: number | null, more: Partial<LitShot> = {}): LitShot => ({ light, brightness: 0, fixed: false, ...more })
const same = () => true
const shown = (shots: LitShot[], out: number[]) => shots.map((s, i) => s.light! * (1 + out[i]! / 100))
const range = (v: number[]) => Math.max(...v) - Math.min(...v)

describe('the light of neighbour shots', () => {
  it('comes nearer in one scene, and keeps its order', () => {
    const shots = [shot(100), shot(120), shot(108)]
    const now = shown(shots, matchLight(shots, same, 14))
    expect(range(now)).toBeLessThan(20)
    expect(now[1]).toBeGreaterThan(now[0]!)
  })
  it('stays between two scenes', () => {
    expect(matchLight([shot(100), shot(130)], () => false, 14)).toEqual([0, 0])
  })
  it('stays for a dark shot, an unknown shot, a clip of the user and a different light', () => {
    expect(matchLight([shot(20), shot(100), shot(100)], same, 14)).toEqual([0, 0, 0])
    expect(matchLight([shot(null), shot(100), shot(100)], same, 14)).toEqual([0, 0, 0])
    expect(matchLight([shot(125, { fixed: true }), shot(100), shot(100)], same, 14)).toEqual([0, 0, 0])
    expect(matchLight([shot(60), shot(150), shot(150)], same, 14)).toEqual([0, 0, 0])
  })
  it('never exceeds the limit, and counts the correction that a shot has', () => {
    const shots = [shot(60, { brightness: 5 }), shot(100), shot(100)]
    for (const v of matchLight(shots, same, 14)) expect(Math.abs(v)).toBeLessThanOrEqual(14)
    expect(matchLight([shot(95, { brightness: 5 }), shot(100), shot(100)], same, 14)).toEqual([5, 0, 0])
  })
})
