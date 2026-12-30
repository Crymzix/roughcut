import { describe, expect, it } from 'vitest'
import { regionsOf, songsIn, voicesIn } from './audioRegions'

const S = 1_000_000
const kinds = (speech: number[], singing = speech.map(() => 0), music = speech.map(() => 0)) => ({ speech, singing, music, crowd: speech.map(() => 0) })
const span = (from: number, to: number) => ({ start_us: from * S, end_us: to * S })

describe('sound that can play under other pictures', () => {
  it('does not read a missing transcript as a clip without a voice', () => {
    expect(voicesIn({ kinds: null, transcribed: false, phrases: [] })).toBeNull()
    expect(regionsOf({ room: span(0, 8), speech: [], voices: null }, S)).toEqual([{ ...span(0, 8), eligible: false, why: 'voice_unknown' }])
  })
  it('hears a person that the transcript does not know', () => {
    const voices = voicesIn({ kinds: kinds([0, 0, 0.8, 0.9, 0, 0, 0, 0]), transcribed: true, phrases: [] })
    const regions = regionsOf({ room: span(0, 8), speech: [], voices }, S)
    expect(regions.map(r => r.why ?? 'free')).toEqual(['free', 'voice', 'free'])
    expect(regions.filter(r => r.eligible).every(r => r.end_us <= 2 * S || r.start_us >= 4 * S)).toBe(true)
  })
  it('keeps the words of a transcript out when the sound analysis failed', () => {
    const regions = regionsOf({ room: span(0, 8), speech: [span(1, 7.5)], voices: voicesIn({ kinds: null, transcribed: true, phrases: [span(1, 7.5)] }) }, S)
    expect(regions.some(r => r.eligible)).toBe(false)
    expect(regions.map(r => r.why)).toContain('words')
  })
  it('counts a song as a voice, and music without a voice not', () => {
    expect(voicesIn({ kinds: kinds([0, 0], [0.9, 0], [0.9, 0.9]), transcribed: false, phrases: [] })).toEqual([span(0, 1)])
  })
  it('sees one song through a quiet moment', () => {
    expect(songsIn(kinds([0, 0, 0, 0, 0, 0, 0, 0, 0], undefined, [0.9, 0.9, 0.2, 0.8, 0.1, 0.1, 0.1, 0.1, 0.9]))).toEqual([span(0, 4), span(8, 9)])
    expect(songsIn(null)).toEqual([])
  })
})
