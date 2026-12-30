import { describe, expect, it } from 'vitest'
import type { Moves, Signals } from './signals'
import { contentOf, isPhoto, livingIn } from './sourceContent'

const signals = (moves: Moves | undefined, over: Partial<Signals> = {}): Signals => {
  const n = 4 * (moves?.own.length ?? 10)
  return { light: Array(n).fill(120), clipped: Array(n).fill(0), sharp: Array(n).fill(1), change: Array(n).fill(0.05), pan_x: Array(n).fill(0), pan_y: Array(n).fill(0), sound: null, moves, ...over }
}
const run = (n: number, own: number | null, left: number | null, camera: (i: number) => number | null): Moves => ({ own: Array(n).fill(own), left: Array(n).fill(left), camera: Array.from({ length: n }, (_, i) => camera(i)) })
const kind = (s: Signals | null, more: { faces?: number; spoken?: number | null } = {}) => contentOf({ still: false, signals: s, faces: 0, spoken: null, ...more })
const even = () => 0.017
const uneven = (i: number) => 0.004 + 0.004 * (i % 3)
const rest = () => 0.0002

describe('what a file really holds', () => {
  it('sees through a camera move over a photo, also when the compression leaves some difference', () => {
    expect(kind(signals(run(12, 0, 0.1, even)))).toMatchObject({ kind: 'animated_photo', living: 0 })
    expect(kind(signals(run(12, 0.18, 0.01, even))).kind).toBe('animated_photo')
  })
  it('keeps a calm recording by hand, and says that it does not know', () => {
    const calm = kind(signals(run(12, 0.03, 0.1, uneven)))
    expect(calm.kind).toBe('unknown')
    expect(isPhoto(calm)).toBe(false)
  })
  it('knows a recording from a hand and from a stand', () => {
    expect(kind(signals(run(12, 0.4, 0.3, uneven))).kind).toBe('genuine_motion')
    expect(kind(signals(run(12, 0.2, 0.1, rest))).kind).toBe('static_live_video')
  })
  it('counts a picture without one common movement as life', () => {
    expect(kind(signals(run(12, 1, 1, () => null))).kind).toBe('genuine_motion')
  })
  it('finds a short movement in a calm clip', () => {
    const moves = run(20, 0, 0.02, rest)
    for (let i = 5; i < 10; i++) { moves.own[i] = 0.5; moves.left[i] = 0.4 }
    expect(isPhoto(kind(signals(moves)))).toBe(false)
  })
  it('knows a frozen picture, and does not call a black file frozen', () => {
    const still = run(12, 0, 0, () => 0)
    expect(kind(signals(still, { change: Array(48).fill(0) })).kind).toBe('frozen_video')
    expect(kind(signals(run(12, null, null, () => null), { change: Array(48).fill(0), light: Array(48).fill(1) })).kind).toBe('unknown')
  })
  it('knows a person who talks to the camera only when the words are known', () => {
    const talk = signals(run(12, 0.3, 0.2, rest))
    expect(kind(talk, { faces: 1, spoken: 0.8 }).kind).toBe('talking_head')
    expect(kind(talk, { faces: 1, spoken: null }).kind).toBe('static_live_video')
  })
  it('knows a screen that rests exactly between its changes', () => {
    const moves = run(20, 0, 0, () => 0)
    for (const i of [3, 9, 14]) { moves.own[i] = 0.4; moves.left[i] = 0.3 }
    expect(kind(signals(moves)).kind).toBe('screen_recording')
  })
  it('does not guess without a measurement or in the dark', () => {
    for (const s of [null, signals(undefined), signals(run(12, null, null, () => null))]) expect(kind(s)).toMatchObject({ kind: 'unknown', confidence: 0, living: null })
  })
  it('is less sure of a very short clip', () => {
    expect(kind(signals(run(3, 0, 0.1, even))).confidence).toBeLessThan(kind(signals(run(12, 0, 0.1, even))).confidence)
  })
  it('calls an image a photo without a measurement', () => {
    expect(contentOf({ still: true, signals: null, faces: 0, spoken: null }).kind).toBe('still_photo')
  })
  it('measures each part of a file on its own', () => {
    const moves = run(20, 0, 0, rest)
    for (let i = 10; i < 20; i++) { moves.own[i] = 0.5; moves.left[i] = 0.4 }
    const s = signals(moves)
    expect(livingIn(s, { start_us: 0, end_us: 5_000_000 })).toBe(0)
    expect(livingIn(s, { start_us: 5_000_000, end_us: 10_000_000 })).toBe(1)
    expect(livingIn(null, { start_us: 0, end_us: 1 })).toBeNull()
  })
})
