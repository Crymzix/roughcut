import { describe, expect, it } from 'vitest'
import { blankProject, type Layer } from '../state/model'
import { seededGen } from '../state/ids'
import { mediaItemTemplate } from '../state/mutations/media'
import { LEVEL_STEP_US, continuityOf, sceneOf, soundCost, type PicturePart, type SoundPart, songBreaks } from './audioContinuity'

const S = 1_000_000
const part = (from: number, to: number, over: Partial<SoundPart> = {}): SoundPart => ({ layer: `${from}`, start_us: from * S, end_us: to * S, kind: 'ambience', speech: [], muted: false, yours: false, source_db: -20, offset_us: 0, ...over })
const picture = (from: number, to: number, source: PicturePart['source'] = 'none'): PicturePart => ({ layer: `p${from}`, start_us: from * S, end_us: to * S, source })
/** Levels from [seconds, dB] pairs in a row. */
const levels = (...runs: Array<[number, number]>) => runs.flatMap(([s, db]) => Array.from({ length: Math.round(s * S / LEVEL_STEP_US) }, () => db))
const look = (length: number, parts: SoundPart[], db: number[] | null, { chosen = false, pictures = [picture(0, length)] }: { chosen?: boolean; pictures?: PicturePart[] } = {}) => continuityOf({ length_us: length * S, parts, pictures }, db, { chosen })
const codes = (r: ReturnType<typeof look>) => r.findings.map(f => f.code)

describe('what a listener hears', () => {
  it('finds a long silence in the middle, with its time and its cause', () => {
    const r = look(20, [part(0, 4), part(14, 20)], levels([4, -20], [10, -120], [6, -20]))
    expect(r).toMatchObject({ silent_us: 10 * S, missing_us: 10 * S, longest_silence_us: 10 * S, audible_us: 10 * S, ambience_us: 10 * S })
    expect(r.findings.find(f => f.code === 'unexpected_silence')).toMatchObject({ severity: 'high', start_us: 4 * S, end_us: 14 * S, value: 10 })
    expect(r.intervals[1]).toMatchObject({ kind: 'silence', expected: false, reason: 'no_source_sound' })
    expect(codes(r)).toEqual(expect.arrayContaining(['excessive_silence', 'missing_soundtrack']))
  })
  it('calls a video almost without sound a critical fault', () => {
    expect(look(55, [part(6, 9)], levels([6, -120], [3, -20], [46, -120])).findings[0]).toMatchObject({ code: 'excessive_silence', severity: 'critical' })
  })
  it('hears a quiet natural background that a clip owns', () => {
    expect(look(10, [part(0, 10, { source_db: -55 })], levels([10, -55]))).toMatchObject({ silent_us: 0, ambience_us: 10 * S, findings: [] })
  })
  it('does not count the noise of the encoder as sound', () => { expect(look(10, [], levels([10, -55])).silent_us).toBe(10 * S) })
  it('accepts a short pause', () => { expect(look(10, [part(0, 5), part(5.6, 10)], levels([5, -20], [0.6, -120], [4.4, -20]))).toMatchObject({ missing_us: 0, findings: [] }) })
  it('accepts the silence that the user chose', () => {
    expect(look(10, [], levels([10, -120]), { chosen: true })).toMatchObject({ missing_us: 0, findings: [] })
    const muted = look(10, [part(0, 10, { muted: true, yours: true })], levels([10, -120]))
    expect(muted).toMatchObject({ missing_us: 0, findings: [] })
    expect(muted.intervals).toEqual([{ start_us: 0, end_us: 10 * S, kind: 'silence', expected: true, reason: 'muted' }])
  })
  it('does not accept a sound that the app turned off', () => { expect(look(10, [part(0, 10, { muted: true })], levels([10, -120])).intervals[0]).toMatchObject({ expected: false, reason: 'muted' }) })
  it('finds a sound that the timeline has and the finished video lost', () => {
    expect(codes(look(10, [part(0, 5), part(5, 10)], levels([5, -20], [5, -120])))).toContain('source_audio_missing')
  })
  it('says when footage with sound is not used', () => {
    expect(look(10, [part(0, 5)], levels([5, -20], [5, -120]), { pictures: [picture(0, 5, 'sound'), picture(5, 10, 'sound')] }).intervals[1]).toMatchObject({ reason: 'not_used' })
  })
  it('finds music that ends before the video', () => { expect(codes(look(20, [part(0, 12, { kind: 'music' })], levels([12, -18], [8, -120])))).toEqual(expect.arrayContaining(['music_ends_early'])) })
  it('finds a cut sentence, and not a sentence that continues over other pictures', () => {
    const speech = [{ start_us: 2 * S, end_us: 6 * S }]
    expect(codes(look(8, [part(0, 4, { kind: 'dialogue', speech })], null))).toContain('dialogue_interrupted')
    expect(codes(look(8, [part(0, 7, { kind: 'dialogue', speech })], null, { pictures: [picture(0, 4), picture(4, 8)] }))).not.toContain('dialogue_interrupted')
  })
  it('finds words that a person cannot hear, and uneven words', () => {
    const talk = (from: number, to: number) => part(from, to, { kind: 'dialogue' })
    expect(codes(look(10, [talk(0, 10)], levels([10, -44])))).toContain('inaudible_dialogue')
    expect(codes(look(10, [talk(0, 5), talk(5, 10)], levels([5, -16], [5, -30])))).toContain('inconsistent_dialogue_level')
  })
  it('finds music that hides the words', () => {
    const music = part(0, 10, { kind: 'music' })
    const words = part(5, 10, { kind: 'dialogue' })
    expect(codes(look(10, [music, words], levels([5, -18], [5, -18])))).toContain('excessive_music')
    expect(codes(look(10, [music, words], levels([5, -24], [5, -16])))).not.toContain('excessive_music')
  })
  it('finds a hard jump of the background, and sound that is not at its picture', () => {
    expect(codes(look(10, [part(0, 5), part(5, 10)], levels([5, -14], [5, -36])))).toContain('ambient_discontinuity')
    expect(codes(look(10, [part(0, 10, { offset_us: 120_000 })], levels([10, -20])))).toContain('audio_video_desync')
  })
  it('knows less without the finished video, and says so', () => { expect(look(10, [part(0, 5)], null)).toMatchObject({ measured: false, confidence: 0.4, missing_us: 5 * S }) })
  it('covers the whole video one time with its intervals', () => {
    const { intervals } = look(20.05, [part(0, 4), part(9, 12, { kind: 'music' })], levels([4, -20], [5, -120], [3, -20], [8.1, -120]))
    intervals.forEach((v, i) => { expect(v.start_us).toBe(i ? intervals[i - 1]!.end_us : 0) })
    expect(intervals.at(-1)!.end_us).toBe(20.05 * S)
  })
  it('gives a video without sound a lower value, and a whole sound no cost', () => {
    expect(soundCost(look(10, [part(0, 10)], levels([10, -20])))).toBe(0)
    expect(soundCost(look(10, [], levels([10, -120])))).toBe(25)
  })
})

describe('who owns a sound', () => {
  const ids = seededGen()
  const project = blankProject(ids, 'sound')
  const video = mediaItemTemplate('v', 'Video', 10 * S, true)
  project.media_pool = { v: video, m: mediaItemTemplate('m', 'Audio', 60 * S, true) }
  const root = project.compositions[project.root_id]!
  const value = (v: number) => ({ mode: 'Static', value: v })
  const audio = (id: string, media: string, role: string, over: object = {}) => ({ id, enabled: true, t_start_us: 0, t_end_us: 4 * S, effects: [], params: { kind: 'Audio', media, role, src_in_us: 2 * S, src_out_us: 6 * S, gain_db: value(0), mute: false, ...over } }) as unknown as Layer
  const clip = { id: 'c', enabled: true, t_start_us: 0, t_end_us: 4 * S, effects: [], params: { kind: 'VideoClip', media: 'v', src_in_us: 2 * S } } as unknown as Layer
  const track = (id: string, layers: Layer[], over: object = {}) => ({ ...root.tracks[0]!, id, enabled: true, muted: false, solo: false, layers, ...over })
  const scene = (tracks: ReturnType<typeof track>[]) => {
    root.tracks = tracks
    root.links = [{ id: 'l', members: ['c', 'a'] }] as typeof root.links
    return sceneOf(project, { speech: () => [{ start_us: 3 * S, end_us: 4 * S }], level: () => -20, edited: new Set() })
  }

  it('moves the words to the times of the video, and tells words from music', () => {
    const { parts, length_us } = scene([track('1', [clip]), track('2', [audio('a', 'v', 'dialogue')]), track('3', [audio('m', 'm', 'music')])])
    expect(length_us).toBe(4 * S)
    expect(parts).toMatchObject([{ kind: 'dialogue', speech: [{ start_us: S, end_us: 2 * S }], offset_us: 0 }, { kind: 'music', speech: [] }])
  })
  it('measures the sync of the sound of a shot, but not of a background sound under it', () => {
    const late = { src_in_us: 0, src_out_us: 4 * S }
    const offsets = (role: string) => scene([track('1', [clip]), track('2', [audio('a', 'v', role, late)])]).parts.map(p => p.offset_us)
    expect(offsets('dialogue')).toEqual([2 * S])
    expect(offsets('sfx')).toEqual([0])
  })
  it('knows a silent track, a track that plays alone, and a clip without sound', () => {
    expect(scene([track('1', [clip]), track('2', [audio('a', 'v', 'dialogue')], { muted: true })]).parts[0]).toMatchObject({ muted: true })
    expect(scene([track('1', [clip]), track('2', [audio('a', 'v', 'dialogue')]), track('3', [audio('m', 'm', 'music')], { solo: true })]).parts.map(p => p.muted)).toEqual([true, false])
    expect(scene([track('1', [clip]), track('2', [audio('a', 'v', 'dialogue', { mute: true })])]).parts[0]).toMatchObject({ muted: true })
  })
})

describe('music of the place at a cut', () => {
  const song = (from: number, to: number, over: Partial<SoundPart> = {}) => part(from, to, { media: `${from}`, src_in_us: 0, songs: [{ start_us: from * S, end_us: to * S }], ...over })
  it('breaks when each clip brings another part of it', () => {
    expect(songBreaks([song(0, 3), song(3, 6), part(6, 9)])).toEqual([3 * S])
  })
  it('does not break when the same recording goes on, also under a silent clip', () => {
    expect(songBreaks([song(0, 3), song(3, 6, { media: '0', src_in_us: 3 * S })])).toEqual([])
    expect(songBreaks([song(0, 3), song(3, 6, { muted: true }), { ...song(3, 6), layer: 'bed', media: '0', src_in_us: 3 * S }])).toEqual([])
  })
  it('does not count under a soundtrack', () => {
    expect(songBreaks([song(0, 3), song(3, 6), part(0, 9, { kind: 'music' })])).toEqual([])
  })
})

describe('a voice in the finished video', () => {
  const scene = (parts: SoundPart[]) => ({ length_us: 8 * S, parts, pictures: [] })
  const levels = Array(80).fill(-20)
  const codes = (parts: SoundPart[], voice: number[] | null) => continuityOf(scene(parts), levels, { chosen: false, voice }).findings.map(f => f.code)
  it('is a finding when no clip of the timeline has words there', () => {
    expect(codes([part(0, 8)], [0, 0.9, 0.9, 0.9, 0, 0, 0, 0])).toContain('stray_voice')
  })
  it('is right where somebody speaks, and is not judged without a measurement', () => {
    expect(codes([part(0, 8, { kind: 'dialogue', speech: [{ start_us: S, end_us: 4 * S }] })], [0, 0.9, 0.9, 0.9, 0, 0, 0, 0])).not.toContain('stray_voice')
    expect(codes([part(0, 8)], null)).not.toContain('stray_voice')
  })
})
