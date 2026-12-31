import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editorAdapter } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import type { SubjectFrame } from '../library/vision'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, type Animated, type Layer, type VideoClipParams } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import type { CameraPath } from './camera-motion'
import { ClipTools, type ClipToolDeps } from './clip-tools'
import { TARGET_LUFS } from './review'

const S = 1_000_000
const MEDIA = 'a1234567-0000-7000-8000-aaaaaaaaaaaa'
const WIDE = { width: 1920, height: 1080 }
const TALL = { width: 1080, height: 1920 }
const shaky = (step_us = S / 30): CameraPath => {
  const t = Array.from({ length: 90 }, (_, i) => i / 30)
  return { step_us, x: t.map(v => 0.006 * Math.sin(2 * Math.PI * 2.7 * v)), y: t.map(v => 0.008 * Math.sin(2 * Math.PI * 3.3 * v)), turn: t.map(() => 0), sure: 1 }
}
const calm = (): CameraPath => ({ ...shaky(), x: Array<number>(90).fill(0), y: Array<number>(90).fill(0) })
const person = (at: number, from: number, length: number): SubjectFrame[] => Array.from({ length: 12 }, (_, i) => ({ t_us: from + Math.round(i * length / 12), subjects: [{ kind: 'person', confidence: 0.9, x: at - 0.05, y: 0.2, w: 0.1, h: 0.7 }] }))

let store: AssistantStore, actor: ActorHandle, home: string, deps: ClipToolDeps, tools: ClipTools
let asked: Array<[number, number]>
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'clip-tools-'))
  const ids = seededGen()
  const p = blankProject(ids, 'reel')
  const item = mediaItemTemplate(MEDIA, 'Video', 10 * S, true)
  Object.assign(item.metadata, { video: { ...item.metadata.video, ...WIDE } })
  p.media_pool[MEDIA] = item
  store = new AssistantStore(path.join(home, 'assistant.db'))
  actor = createActor({ initial: p, idGen: ids })
  asked = []
  deps = {
    actor: () => actor, editor: editorAdapter({ actor: () => actor, client: 'Roughcut', provenance: store }),
    camera: async (_i, _s, start, length) => { asked.push([start, length]); return shaky() },
    subjects: async (_id, start, length) => person(0.8, start, length), focus: async () => [],
    heard: () => ({ file: 'sound' }), loudness: async () => ({ lufs: -24, peak_db: -12 }),
  }
  tools = new ClipTools(deps)
})
afterEach(() => { store.close(); rmSync(home, { recursive: true, force: true }) })

const lay = (canvas = WIDE) => {
  const editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance: store })
  editor.recut('Cut', { ...canvas, fade_out_us: 0, music: null, shots: [1, 5].map(s => ({ keep: null, media_id: MEDIA, src_in_us: s * S, length_us: 3 * S, focus: { x: 0.5, y: 0.5 } })) })
  return editor.getClips()[1]!.id
}
const layers = () => Object.values(actor.snapshot().compositions).flatMap(c => c.tracks.flatMap(t => t.layers))
const layer = (id: string) => layers().find(l => l.id === id)!
const clip = (id: string) => layer(id) as Layer & { params: VideoClipParams }
const sound = (id: string) => layers().find(l => l.params.kind === 'Audio' && l.t_start_us === layer(id).t_start_us)!
const undo = () => { expect(actor.dispatch('undo', {}).ok).toBe(true) }
const set = (id: string, patch: Record<string, unknown>) => { expect(actor.dispatch('update_layer_params', { layer: id, patch: { kind: 'VideoClip', ...patch } })).toMatchObject({ ok: true }) }
const last = (a: Animated<number>) => a.mode === 'Static' ? a.value : a.value.at(-1)!.value

describe('one clip', () => {
  it('becomes steady in one step that the user can undo, and only this clip changes', async () => {
    const id = lay()
    const before = actor.snapshot()
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: null })
    const { transform, src_in_us } = clip(id).params
    expect(transform.position.x?.mode).toBe('Keyframed')
    expect(last(transform.scale_x)).toBeGreaterThan(1)
    expect(transform.scale_x).toEqual(expect.objectContaining({ value: last(transform.scale_y) }))
    expect(src_in_us).toBe(5 * S)
    expect(layers().filter(l => l.id !== id)).toEqual(Object.values(before.compositions).flatMap(c => c.tracks.flatMap(t => t.layers)).filter(l => l.id !== id))
    const keys = transform.position.x!.mode === 'Keyframed' ? transform.position.x!.value : []
    expect(keys[0]!.t_us).toBe(0)
    expect(keys.at(-1)!.t_us).toBeLessThan(3 * S)
    undo()
    expect(actor.snapshot().compositions).toEqual(before.compositions)
  })

  it('stays as it is when the camera is steady already', async () => {
    const id = lay()
    deps.camera = async () => calm()
    const before = actor.snapshot()
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: 'steady_already' })
    expect(actor.snapshot()).toBe(before)
  })

  it('fills a tall frame with the subject, also when the picture is mirrored', async () => {
    const id = lay(TALL)
    const scale = 1920 / 1080
    expect(await tools.frame(id, 'reframe', false)).toEqual({ kept: null })
    const right = last(clip(id).params.transform.position.x!)
    expect(right).toBeCloseTo(540 - 0.3 * 1920 * scale, -1)
    undo()
    set(id, { flip_h: true })
    expect(await tools.frame(id, 'reframe', false)).toEqual({ kept: null })
    expect(last(clip(id).params.transform.position.x!)).toBeCloseTo(540 + 0.3 * 1920 * scale, -1)
  })

  it('fills the frame without a question when the clip still lies as a new clip does', async () => {
    const id = lay(TALL)
    for (const place of [{ scale_x: 1, scale_y: 1, x: 960, y: 540 }, { scale_x: 1080 / 1920, scale_y: 1080 / 1920, x: 540, y: 960 }]) {
      set(id, place)
      expect(await tools.frame(id, 'reframe', false)).toEqual({ kept: null })
      expect(last(clip(id).params.transform.scale_x)).toBeCloseTo(1920 / 1080, 2)
    }
    set(id, { scale_x: 1, scale_y: 1, x: 960, y: 540 })
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: null })
    expect(last(clip(id).params.transform.scale_x)).toBeGreaterThan(1920 / 1080)
  })

  it('asks before it replaces the place or the movement that the user gave', async () => {
    const id = lay()
    for (const patch of [{ scale_x: 0.4, scale_y: 0.4 }, { rotation_deg: 5 }, { x: 1300 }]) {
      set(id, patch)
      const before = actor.snapshot()
      expect(await tools.frame(id, 'steady', false)).toEqual({ kept: 'own_place' })
      expect(actor.snapshot()).toBe(before)
      undo()
    }
    set(id, { scale_x: 0.4, scale_y: 0.4, rotation_deg: 5 })
    expect(await tools.frame(id, 'steady', true)).toEqual({ kept: null })
    expect(last(clip(id).params.transform.scale_x)).toBeGreaterThan(1)
    expect(clip(id).params.transform.rotation_deg).toEqual({ mode: 'Static', value: 0 })
  })

  it('puts the keys on the time of the timeline when the clip plays at a different speed', async () => {
    const id = lay()
    expect(actor.mcpCall('retime_layers', JSON.stringify({ layer_ids: [id], target: { kind: 'Rate', value: { num: 2, den: 1 } } }))).toMatchObject({ ok: true })
    const { t_start_us, t_end_us } = layer(id)
    expect(t_end_us - t_start_us).toBe(1.5 * S)
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: null })
    expect(asked).toEqual([[5 * S, 3 * S]])
    const { x } = clip(id).params.transform.position
    const times = x!.mode === 'Keyframed' ? x!.value.map(k => k.t_us) : []
    expect(times.at(-1)).toBeGreaterThan(1.2 * S)
    expect(times.at(-1)).toBeLessThan(1.5 * S)
  })

  it('works for a clip inside a group', async () => {
    const id = lay()
    const group = actor.dispatch('groups_create', { layers: [id, sound(id).id] })
    expect(group).toMatchObject({ ok: true })
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: null })
    expect(clip(id).params.transform.position.x!.mode).toBe('Keyframed')
  })

  it('refuses a clip that has a crop, and a locked clip', async () => {
    const id = lay()
    set(id, { crop: { x: 0.1, y: 0, w: 0.5, h: 1 } })
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: 'cropped' })
    undo()
    expect(actor.dispatch('update_layer', { layer: id, patch: { locked: true } }).ok).toBe(true)
    const before = actor.snapshot()
    await expect(tools.frame(id, 'steady', false)).rejects.toThrow()
    expect(actor.snapshot()).toBe(before)
  })

  it('does nothing when the clip changed during the measurement, or when the user stops it', async () => {
    const id = lay()
    deps.camera = async () => { set(id, { opacity: 0.5 }); return shaky() }
    expect(await tools.frame(id, 'steady', false)).toEqual({ kept: 'changed' })
    deps.camera = async (_i, _s, _a, _b, _f, signal) => { tools.stop(); signal.throwIfAborted(); return shaky() }
    const before = actor.snapshot()
    await expect(tools.frame(id, 'steady', false)).rejects.toThrow()
    expect(actor.snapshot()).toBe(before)
  })
})

describe('the loudness of one clip', () => {
  it('goes to the usual level from the measured level, however often the user asks', async () => {
    const id = sound(lay()).id
    expect(await tools.loudness(id)).toMatchObject({ kept: null, from_lufs: -24, to_lufs: TARGET_LUFS, limited: false })
    expect(layer(id).params).toMatchObject({ gain_db: { mode: 'Static', value: TARGET_LUFS + 24 } })
    expect(await tools.loudness(id)).toEqual({ kept: 'level_already' })
  })

  it('says when the loudest parts leave no room', async () => {
    const id = sound(lay()).id
    deps.loudness = async () => ({ lufs: -30, peak_db: -3 })
    const answer = await tools.loudness(id)
    expect(answer).toMatchObject({ kept: null, limited: true })
    deps.loudness = async () => ({ lufs: -34, peak_db: -25 })
    expect(await tools.loudness(id)).toMatchObject({ kept: null, to_lufs: TARGET_LUFS, limited: false })
  })

  it('keeps the shape of a volume that changes', async () => {
    const id = sound(lay()).id
    const keys = (value: number[]) => ({ mode: 'Keyframed', value: value.map((v, i) => ({ t_us: i * S, value: v })) })
    expect(actor.mcpCall('set_param_track', JSON.stringify({ layer_id: id, param_key: 'gain_db', track: keys([0, -12, 0]) })).ok).toBe(true)
    await tools.loudness(id)
    const track = (layer(id).params as { gain_db: Animated<number> }).gain_db
    expect(track.mode === 'Keyframed' && track.value.map(k => k.value)).toEqual([10, -2, 10])
  })

  it('changes nothing without a sound, or while the app still makes the effect', async () => {
    const id = sound(lay()).id
    const before = actor.snapshot()
    deps.loudness = async () => ({ lufs: null, peak_db: null })
    expect(await tools.loudness(id)).toEqual({ kept: 'silent' })
    deps.heard = () => null
    expect(await tools.loudness(id)).toEqual({ kept: 'effect_pending' })
    expect(actor.snapshot()).toBe(before)
  })
})
