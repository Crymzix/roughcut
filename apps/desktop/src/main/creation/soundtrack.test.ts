import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BEAT_RATE, decodeMono, findBeats } from '../library/beats'
import { fitSong, joinSong, lastSoundUs, type SongEdit } from './soundtrack'

const S = 1e6
const BEAT = 0.5
/** Four bars with their own chords, again and again, and one long last chord. */
const CHORDS = [[220, 277, 330], [147, 185, 220], [165, 208, 247], [220, 262, 330]]
function song(bars: number, tail_s = 3, chords = CHORDS): Float32Array {
  const out = new Float32Array(Math.round((bars * 4 * BEAT + tail_s + 1) * BEAT_RATE))
  const note = (from: number, long: number, hz: number, gain: number) => {
    for (let i = 0; i < long * BEAT_RATE; i++) {
      const at = Math.round(from * BEAT_RATE) + i
      if (at < out.length) out[at]! += gain * Math.exp(-3 * i / (long * BEAT_RATE)) * Math.sin(2 * Math.PI * hz * i / BEAT_RATE)
    }
  }
  for (let beat = 0; beat < bars * 4; beat++) {
    for (const hz of chords[Math.floor(beat / 4) % chords.length]!) note(beat * BEAT, BEAT, hz, 0.12)
    note(beat * BEAT, 0.08, beat % 4 ? 1800 : 70, 0.4)
  }
  for (const hz of chords[0]!) note(bars * 4 * BEAT, tail_s, hz, 0.2)
  return out
}
const lengthOf = (e: SongEdit) => e.parts.at(-1)!.t_start_us + e.parts.at(-1)!.length_us
const edit = async (samples: Float32Array, video_s: number) => fitSong(samples, (await findBeats(samples)).beats_us, samples.length / BEAT_RATE * S, video_s * S)
const joins = (e: SongEdit) => e.parts.slice(1).map((p, i) => ({ out: e.parts[i]!.src_in_us + e.parts[i]!.length_us, into: p.src_in_us, at: p.t_start_us }))

describe('a song that fits the video', () => {
  it.each([24, 37, 60, 90])('keeps the start and the own ending of a long song in %i seconds', async video_s => {
    const samples = song(80)
    const e = await edit(samples, video_s)
    expect(e.ending).toBe('own')
    expect(lengthOf(e)).toBeLessThanOrEqual(video_s * S)
    expect(lengthOf(e), 'at most one bar without music').toBeGreaterThan(video_s * S - 4 * BEAT * S - 200_000)
    const last = e.parts.at(-1)!
    expect(last.src_in_us + last.length_us).toBeCloseTo(lastSoundUs(samples), -5)
    for (const { out, into } of joins(e)) {
      const beats = (into - out) / S / BEAT
      expect(Math.abs(beats / 16 - Math.round(beats / 16)), 'the same chord goes on').toBeLessThan(0.02)
    }
  })

  it('plays a part of a short song again, and still ends with its ending', async () => {
    const e = await edit(song(16), 58)
    expect(e.parts.length).toBeGreaterThan(1)
    expect(e.ending).toBe('own')
    expect(lengthOf(e)).toBeGreaterThan(58 * S - 4 * BEAT * S - 200_000)
    expect(lengthOf(e)).toBeLessThanOrEqual(58 * S)
  })

  it('has no gap and no overlap between the parts, and gives the beats in the time of the video', async () => {
    const e = await edit(song(80), 45)
    e.parts.slice(1).forEach((p, i) => { expect(p.t_start_us).toBe(e.parts[i]!.t_start_us + e.parts[i]!.length_us) })
    const gaps = e.beats_us.slice(1).map((b, i) => b - e.beats_us[i]!)
    expect(Math.max(...gaps)).toBeLessThan(BEAT * S * 1.25)
    expect(Math.min(...gaps)).toBeGreaterThan(BEAT * S * 0.75)
  })

  it('does not join two places that do not sound the same', async () => {
    const never = Array.from({ length: 40 }, (_, i) => [110 * 2 ** ((i * 7 % 24) / 12), 130 * 2 ** ((i * 5 % 31) / 12)])
    expect((await edit(song(40, 3, never), 30)).parts).toHaveLength(1)
  })

  it('leaves music without a beat in one piece, and says that a very short song stops early', () => {
    const noise = Float32Array.from({ length: 60 * BEAT_RATE }, (_, i) => 0.1 * Math.sin(i / 9))
    expect(fitSong(noise, [], 60 * S, 20 * S)).toMatchObject({ parts: [{ t_start_us: 0, length_us: 20 * S }], ending: 'faded' })
    expect(fitSong(noise.slice(0, 10 * BEAT_RATE), [], 10 * S, 60 * S).ending).toBe('short')
  })
})

it('writes the parts as one file, without a silence or a jump of the level at the join', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'song-'))
  try {
    const samples = song(40)
    const raw = path.join(dir, 'a.f32'), file = path.join(dir, 'My song.wav')
    writeFileSync(raw, Buffer.from(samples.buffer))
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(BEAT_RATE), '-ac', '1', '-i', raw, '-ar', '48000', file])
    const e = await edit(samples, 45)
    expect(e.parts.length).toBeGreaterThan(1)
    const made = await decodeMono(await joinSong({ file, label: 'My song.wav' }, e.parts, path.join(dir, 'out'), new AbortController().signal))
    expect(made.length / BEAT_RATE).toBeCloseTo(lengthOf(e) / S, 1)
    const { beats_us } = await findBeats(made)
    const gaps = beats_us.slice(1).map((b, i) => (b - beats_us[i]!) / S)
    expect(Math.max(...gaps), 'the beat goes on over the join').toBeLessThan(BEAT * 1.15)
    const power = (at: number) => { const p = made.slice((at - BEAT / 2) * BEAT_RATE, (at + BEAT / 2) * BEAT_RATE); return 10 * Math.log10(p.reduce((n, v) => n + v * v, 0) / p.length) }
    for (const { at } of joins(e)) expect(Math.abs(power(at / S) - power(at / S - 8 * BEAT))).toBeLessThan(3)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
