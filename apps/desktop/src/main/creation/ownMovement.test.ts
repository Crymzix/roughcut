import { describe, expect, it } from 'vitest'
import { ownMovement, pyramid } from './camera-motion'

const SIDE = 288
const hash = (x: number, y: number) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v) }
/** Smooth spots with detail in each direction, defined at each point, so a move of the camera needs no pixels of a file. */
function scene(x: number, y: number): number {
  const [cx, cy] = [Math.floor(x / 9), Math.floor(y / 9)]
  const [fx, fy] = [x / 9 - cx, y / 9 - cy].map(v => v * v * (3 - 2 * v)) as [number, number]
  return 30 + 190 * ((1 - fy) * ((1 - fx) * hash(cx, cy) + fx * hash(cx + 1, cy)) + fy * ((1 - fx) * hash(cx, cy + 1) + fx * hash(cx + 1, cy + 1)))
}
const frame = (at: (x: number, y: number) => number) => pyramid(Uint8Array.from({ length: SIDE * SIDE }, (_, i) => at(i % SIDE, Math.floor(i / SIDE))), SIDE, SIDE)
const camera = ({ dx = 0, dy = 0, turn = 0, zoom = 1, light = 0 }) => frame((x, y) => {
  const [rx, ry] = [(x - SIDE / 2) / zoom, (y - SIDE / 2) / zoom]
  return scene(SIDE / 2 + rx * Math.cos(turn) + ry * Math.sin(turn) - dx, SIDE / 2 - rx * Math.sin(turn) + ry * Math.cos(turn) - dy) + light
})

describe('movement without the camera', () => {
  const start = camera({})
  it.each([['a pan', { dx: 5, dy: 2 }], ['a zoom', { zoom: 1.02 }], ['a turn', { turn: 0.02 }], ['a pan with a zoom and a turn', { dx: 3, zoom: 1.015, turn: 0.01 }]])('is absent in %s over a still scene', (_, move) => {
    const found = ownMovement(start, camera(move))!
    expect(found.own).toBeLessThan(0.1)
    expect(found.camera).toBeGreaterThan(0)
  })
  it('is absent when only the light changes', () => {
    const found = ownMovement(start, camera({ light: 12 }))!
    expect(found.own).toBe(0)
    expect(found.left).toBeLessThan(0.05)
  })
  it('is there when a subject crosses, with and without a pan', () => {
    const subject = (at: number, pan: number) => frame((x, y) => x > at && x < at + 110 && y > 80 && y < 220 ? scene(x - at + 900, y + 500) : scene(x - pan, y))
    for (const pan of [0, 4]) expect(ownMovement(subject(80, 0), subject(88, pan))!.own).toBeGreaterThan(0.1)
  })
  it('is unknown for a plain picture', () => {
    expect(ownMovement(frame(() => 80), frame(() => 80))).toBeNull()
  })
})
