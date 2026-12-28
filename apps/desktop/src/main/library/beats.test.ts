import { describe, expect, it } from 'vitest'
import { BEAT_RATE, findBeats } from './beats'

/** A song without a recording: a kick on each beat, a hat between beats, and a held chord. */
function song(bpm: number, seconds: number, first = 0.3): { samples: Float32Array; beats: number[] } {
  const samples = new Float32Array(seconds * BEAT_RATE)
  for (let i = 0; i < samples.length; i++) samples[i] = 0.05 * (Math.sin(i * 0.12) + Math.sin(i * 0.151))
  const beats: number[] = []
  const hit = (at: number, tone: number, level: number, decay: number) => {
    const s = Math.round(at * BEAT_RATE)
    for (let i = 0; i < decay * 5 * BEAT_RATE && s + i < samples.length; i++) samples[s + i]! += level * Math.exp(-i / (decay * BEAT_RATE)) * Math.sin(i * tone)
  }
  for (let t = first; t < seconds; t += 60 / bpm) { beats.push(t); hit(t, 0.04, 0.8, 0.05); hit(t + 30 / bpm, 2.1, 0.15, 0.01) }
  return { samples, beats }
}

describe('findBeats', () => {
  it.each([84, 100, 120, 128, 150])('puts its beats on the kicks at %i bpm', async bpm => {
    const { samples, beats } = song(bpm, 20)
    const found = await findBeats(samples)
    const half = found.bpm! < bpm * 0.75
    expect(Math.abs(found.bpm! * (half ? 2 : 1) - bpm), 'the tempo, or each second beat of it').toBeLessThan(2)
    const inside = found.beats_us.filter(b => b > 1e6 && b < 19e6)
    expect(inside.length).toBeGreaterThan(((half ? 8 : 17) * bpm) / 60)
    for (const b of inside) expect(Math.min(...beats.map(t => Math.abs(t - b / 1e6)))).toBeLessThan(0.05)
  })

  it('finds no beat in noise, silence, or a short sound', async () => {
    let seed = 7
    const noise = Float32Array.from({ length: 20 * BEAT_RATE }, () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 })
    expect((await findBeats(noise)).beats_us).toEqual([])
    expect((await findBeats(new Float32Array(20 * BEAT_RATE))).beats_us).toEqual([])
    expect((await findBeats(song(120, 2).samples)).beats_us).toEqual([])
  })
})
