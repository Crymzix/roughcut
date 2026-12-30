import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { BEAT_RATE } from '../library/beats'
import { editorAdapter, type CutShot } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import type { EditorialMoment } from './moments'
import { songFrom, type SongFacts } from './songs'
import { bedsFor, silentShare, type BedShot } from './soundBeds'

const S = 1_000_000
const moment = (id: string, loud_db: number | null, over: Partial<EditorialMoment> = {}) => ({ id, media_id: id, still: false, room: { start_us: 0, end_us: 10 * S }, start_us: 0, end_us: 10 * S, speech: [], voices: [], songs: [], loud_db, ...over }) as unknown as EditorialMoment
const shot = (m: EditorialMoment, length = 2, src = 0): BedShot => ({ moment: m, src_in_us: src * S, length_us: length * S })
/** The first letter is the scene. */
const related = (a: EditorialMoment, b: EditorialMoment) => a.media_id[0] === b.media_id[0]

describe('background sound for shots without sound', () => {
  const [loud, quiet, other] = [moment('a1', -20), moment('a2', null), moment('b1', -20)]

  it('lets the sound of the same scene go on, without a second use of a part', () => {
    const shots = [shot(loud), shot(quiet), shot(quiet, 2, 3)]
    const beds = bedsFor(shots, [loud, quiet, other], related)
    expect([...beds]).toMatchObject([[1, { media_id: 'a1', src_in_us: 2 * S, fade_in: true, fade_out: false }], [2, { media_id: 'a1', src_in_us: 4 * S, fade_in: false, fade_out: true }]])
    expect(silentShare(shots, beds)).toBe(0)
  })
  it('never takes a sound from a different scene, and leaves the silence for the report', () => {
    const shots = [shot(other), shot(quiet)]
    const beds = bedsFor(shots, [other, quiet], related)
    expect(beds.size).toBe(0)
    expect(silentShare(shots, beds)).toBe(0.5)
  })
  it('takes nothing when the app does not know if somebody speaks', () => {
    expect(bedsFor([shot(quiet)], [moment('a3', -20, { voices: null }), quiet], related).size).toBe(0)
  })
  it('never takes words', () => {
    const talks = moment('a3', -20, { speech: [{ start_us: 0.5 * S, end_us: 9.5 * S }] })
    expect(bedsFor([shot(quiet)], [talks, quiet], related).size).toBe(0)
  })
  it('leaves the clips of the user and shots with a sound', () => {
    expect(bedsFor([{ ...shot(quiet), keep: 'yours' }, shot(loud)], [loud, quiet], related).size).toBe(0)
  })
  it('does not use a sound that a person cannot hear', () => { expect(bedsFor([shot(quiet)], [moment('a4', -58)], related).size).toBe(0) })
})

describe('background sound on the timeline', () => {
  const ids = seededGen()
  const project = blankProject(ids, 'bed')
  for (const n of [1, 2, 3]) {
    const item = mediaItemTemplate(`0000000${n}-0000-7000-8000-000000000000`, 'Video', 10 * S, n === 1)
    Object.assign(item.metadata, { video: { ...item.metadata.video, width: 1080, height: 1920 }, ...(n > 1 ? { audio: null } : {}) })
    project.media_pool[item.id] = item
  }
  const actor = createActor({ initial: project, idGen: ids })
  const editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance: new AssistantStore(path.join(mkdtempSync(path.join(tmpdir(), 'beds-')), 'assistant.db')) })
  const media = Object.keys(project.media_pool)
  const root = () => actor.snapshot().compositions[actor.snapshot().root_id]!
  const sounds = () => root().tracks.flatMap(t => t.layers).filter(l => l.params.kind === 'Audio').sort((a, b) => a.t_start_us - b.t_start_us)
  const cut = (n: number, bed?: CutShot['bed']): CutShot => ({ keep: null, media_id: media[n]!, src_in_us: 0, length_us: 2 * S, ...(bed ? { bed } : {}) })
  const bed = (src: number): NonNullable<CutShot['bed']> => ({ media_id: media[0]!, src_in_us: src * S, length_us: 2 * S, gain_db: -6, fade_in: src === 2, fade_out: src === 4 })
  const make = () => editor.recut('Make', { width: 1080, height: 1920, fade_out_us: 0, music: null, shots: [cut(0), cut(1, bed(2)), cut(2, bed(4)), cut(0)] })
  const remove = (at: number) => {
    const clip = editor.getClips()[at]!
    const link = root().links.find(l => l.members.includes(clip.id))
    return actor.mcpCall('delete_layers', JSON.stringify({ layer_ids: link?.members ?? [clip.id], ripple: true }))
  }

  it('belongs to its clip, so each clip can go away and the gap can close', () => {
    for (const at of [0, 1, 2, 3]) {
      make()
      expect(sounds()).toHaveLength(4)
      expect(remove(at)).toMatchObject({ ok: true })
      const clips = editor.getClips()
      expect(clips.map(c => c.t_start_us)).toEqual([0, 2 * S, 4 * S])
      expect(sounds().map(l => [l.t_start_us, l.t_end_us]), 'each clip still has its own sound').toEqual(clips.map(c => [c.t_start_us, c.t_end_us]))
    }
  })
  it('is the work of the app, so a new cut replaces it', () => {
    make()
    expect(editor.getClips().every(c => c.mine)).toBe(true)
    expect(editor.getEdited().size).toBe(0)
    make()
    expect(sounds()).toHaveLength(4)
  })
  it('goes away with a replaced picture, and the new one brings its own', () => {
    make()
    editor.swap('Swap', [{ clip: editor.getClips()[1]!.id, shots: [cut(2, bed(6))] }])
    expect(sounds().map(l => l.params.kind === 'Audio' && l.params.src_in_us)).toEqual([0, 6 * S, 4 * S, 0])
  })
  it('keeps a song that goes on when another picture comes into its place', () => {
    editor.recut('Make', { width: 1080, height: 1920, fade_out_us: 0, music: null, shots: [cut(0), { ...cut(0, bed(2)), src_in_us: 7 * S, silent: true }] })
    const played = () => sounds().flatMap(l => l.params.kind === 'Audio' && !l.params.mute ? [l.params.src_in_us] : [])
    expect(played()).toEqual([0, 2 * S])
    editor.swap('Swap', [{ clip: editor.getClips()[1]!.id, shots: [{ ...cut(0), src_in_us: 5 * S }] }])
    expect(editor.getClips()[1]!.src_in_us).toBe(5 * S)
    expect(played()).toEqual([0, 2 * S])
    expect(editor.getClips().every(c => c.mine)).toBe(true)
  })
})

describe('music from the folder of the user', () => {
  const wish = { target_us: 30 * S, shot_us: 2 * S, talk: 0 }
  const deps = (known = new Map<string, SongFacts>()) => ({
    rate: BEAT_RATE, files: async () => ['/music/short.mp3', '/music/broken.mp3', '/music/long.mp3'], hash: async (f: string) => f,
    samples: vi.fn(async (f: string) => { if (f.includes('broken')) throw new Error('broken'); return new Float32Array(BEAT_RATE * (f.includes('long') ? 60 : 8)).fill(0.1) }),
    beats: async () => ({ bpm: 120, beats_us: [] }), known: (h: string) => known.get(h) ?? null, remember: (h: string, f: SongFacts) => { known.set(h, f) },
  })
  it('takes the file that fits the length, and goes on after a file that it cannot read', async () => { expect(await songFrom('/music', wish, deps())).toBe('/music/long.mp3') })
  it('measures each file one time', async () => {
    const known = new Map<string, SongFacts>()
    await songFrom('/music', wish, deps(known))
    const again = deps(known)
    await songFrom('/music', wish, again)
    expect(again.samples.mock.calls.map(c => c[0])).toEqual(['/music/broken.mp3'])
  })
  it('gives nothing for an empty folder', async () => { expect(await songFrom('/music', wish, { ...deps(), files: async () => [] })).toBeNull() })
})
