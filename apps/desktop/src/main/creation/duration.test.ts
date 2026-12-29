import { describe, expect, it } from 'vitest'
import { durationOf } from './duration'
import { cutsToBeats, usToFrames } from './frames'

describe('the length that the user asked for', () => {
  it.each([[15, { num: 24000, den: 1001 }], [30, { num: 30000, den: 1001 }], [60, { num: 30, den: 1 }]])('%i seconds: one frame of the output is the limit', (s, fps) => {
    const askedFrames = usToFrames(s * 1e6, fps)
    for (const off of [-1, 0, 1]) expect(durationOf({ askedFrames, frames: askedFrames + off })).toMatchObject({ policy: 'exact', keeps: true, errorFrames: off })
    for (const off of [-2, 2, Math.round(fps.num / fps.den / 2)]) expect(durationOf({ askedFrames, frames: askedFrames + off }).keeps).toBe(false)
  })
  it('does not judge a length that the app chose', () => {
    expect(durationOf({ askedFrames: null, frames: 1234 })).toEqual({ policy: 'automatic', errorFrames: 0, keeps: true })
  })
  it('gives a flexible request more room', () => {
    expect(durationOf({ askedFrames: 900, frames: 870, flexible: true })).toMatchObject({ policy: 'flexible', keeps: true })
    expect(durationOf({ askedFrames: 900, frames: 700, flexible: true }).keeps).toBe(false)
  })
  it('says that a request is not possible when the clips of the user are longer', () => {
    expect(durationOf({ askedFrames: 450, frames: 600, leastFrames: 600 })).toEqual({ policy: 'infeasible', errorFrames: 150, keeps: true })
  })
  it('says that a request is not possible when the footage is too short, and still finds a video that wastes footage', () => {
    expect(durationOf({ askedFrames: 1800, frames: 500, mostFrames: 500 })).toMatchObject({ policy: 'infeasible', keeps: true })
    expect(durationOf({ askedFrames: 1800, frames: 300, mostFrames: 500 })).toMatchObject({ policy: 'infeasible', keeps: false })
  })
  it('keeps the length when the music moves the cuts', () => {
    const limits = [60, 60, 60].map(want => ({ want, min: 30, max: 120 }))
    const lengths = cutsToBeats([60, 60, 60], limits, [55, 118], 6)
    expect(durationOf({ askedFrames: 180, frames: lengths.reduce((a, b) => a + b, 0) }).errorFrames).toBe(0)
  })
})
