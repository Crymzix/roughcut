import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CREATION_STAGES, type CreationStage } from '../../shared/creation'
import { editorAdapter, type EditorAdapter } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import type { FootageLibrary } from '../library/library'
import { VisionFailed } from '../library/vision'
import type { Phrase } from '../ai/speech'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, type Project } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { CreationEngine, type EngineDeps } from './engine'
import { usToFrames } from './frames'
import type { StyleFacts } from './reference'
import type { PreviewFacts } from './review'
import { dice } from './sequence'
import { CreationStore } from './store'

const S = 1_000_000
const hash = (n: number) => n.toString(16).padStart(64, '0')
const idOf = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-7000-8000-000000000000`

let dir: string, actor: ActorHandle, editor: EditorAdapter, provenance: AssistantStore, open: boolean, facts: PreviewFacts, files: string[]
let speech: Phrase[] = []
const engines: CreationEngine[] = []
const ids = seededGen()

/** Files 0 to 8 are 6 s videos. A lower number has a better picture. File 9 is a song. */
function put(file: string): string {
  const n = Number(/(\d+)\.\w+$/.exec(file)![1])
  const id = idOf(n + 1)
  if (!actor.snapshot().media_pool[id]) {
    const item = mediaItemTemplate(id, file.endsWith('m4a') ? 'Audio' : 'Video', (file.endsWith('m4a') ? 60 : 6) * S, true)
    Object.assign(item, { label: path.basename(file), path_abs: file, file_hash_blake3: hash(n + 1) })
    if (item.kind === 'Video') Object.assign(item.metadata, { video: { ...item.metadata.video, width: 1080, height: 1920 } })
    const p = structuredClone(actor.snapshot()) as Project
    p.media_pool[id] = item
    actor.replaceState(p)
  }
  return id
}
const library = () => ({
  analyze: vi.fn(), resume: vi.fn(), cancel: vi.fn(), viewsOf: () => [], watchedOf: () => [], unseen: () => 0, progress: () => ({ done: 1, total: 1 }), failures: () => new Map(), notesOf: () => ({ speech, moments: [] }), focus: async () => [],
  music: () => Object.values(actor.snapshot().media_pool).filter(m => m.kind === 'Audio'), beats: async () => ({ beats_us: Array.from({ length: 120 }, (_, i) => i * S / 2) }),
  nearness: async (text: string) => ({ seen: !text.includes('submarine'), parts: files.map((_, i) => ({ media_id: idOf(i + 1), start_us: 0, end_us: 6 * S, near: text.includes(`file ${i}`) ? 3 : 0 })) }),
  segments: (id: string) => {
    const n = parseInt(id.slice(0, 8), 16)
    const r = dice(n)
    return [{ start_us: 0, end_us: 6 * S, keyframe_us: 3 * S, print: Buffer.from(Int8Array.from({ length: 64 }, () => r() * 200 - 100).buffer).toString('base64'), tags: [], text: [], faces: 0, quality: 1 - n / 10, utility: false, brightness: 0.5, motion: 0.3, sharpness: 0.1, flags: [] }]
  },
}) as unknown as FootageLibrary

function engine(over: Partial<EngineDeps> = {}): CreationEngine {
  const e = new CreationEngine({
    store: new CreationStore(path.join(dir, 'creation.db')), library, editor, previews: dir, locked: () => false, send: () => {},
    project: () => open ? actor.snapshot() : null, dir: () => open ? '/projects/demo' : null, parentFolder: () => dir,
    createProject: async () => { open = true; return { dir: '/projects/demo' } },
    setCanvas: patch => { const a = actor.mcpCall('update_composition', JSON.stringify({ patch })); if (!a.ok) throw new Error(a.error.message) },
    importFile: async file => put(file), measure: async () => { throw new Error('no video here') }, captured: async file => Date.UTC(2024, 0, 1, Number(/(\d+)\./.exec(file)![1])),
    measureReference: async () => { throw new Error('no reference here') }, sound: async () => new Float32Array(11025 * 60).fill(0.1), render: async file => { writeFileSync(file, 'video') }, check: async () => facts, removeFile: async () => {}, exists: () => true, ...over,
  })
  engines.push(e)
  return e
}
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'creation-'))
  open = false
  speech = []
  facts = { length_us: 10 * S, black: [], lufs: -14, peak_db: -3 }
  actor = createActor({ initial: blankProject(ids, 'demo'), idGen: ids })
  provenance = new AssistantStore(path.join(dir, 'assistant.db'))
  editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance })
  files = Array.from({ length: 9 }, (_, i) => path.join(dir, `clip-${i}.mp4`))
  for (const f of files) writeFileSync(f, 'x')
})
afterEach(() => { for (const e of engines.splice(0)) e.close(); provenance.close() })

const layers = () => Object.values(actor.snapshot().compositions).flatMap(c => c.tracks.flatMap(t => t.layers))
const rootTracks = () => actor.snapshot().compositions[actor.snapshot().root_id]!.tracks
const spans = () => editor.getClips().map(c => [c.id, c.t_start_us, c.t_end_us])
const make = async (e: CreationEngine, input = files) => { await e.start(input); await e.settled(); return e.state() }
const call = (name: string, args: object) => { const a = actor.mcpCall(name, JSON.stringify(args)); if (!a.ok) throw new Error(a.error.message) }

describe('the automatic video', () => {
  it('goes from files to a saved version, with vertical shots in a row', async () => {
    const state = await make(engine())
    expect(state.job).toMatchObject({ state: 'ready', error: null })
    expect(state.versions).toHaveLength(1)
    expect(state.current).toBe(state.versions[0]!.id)
    expect(state.versions[0]).toMatchObject({ width: 1080, height: 1920, kind: 'draft' })
    editor.getClips().forEach((c, i, all) => { expect(c.t_start_us).toBe(i ? all[i - 1]!.t_end_us : 0) })
  })

  it('keeps the large copies back until the first video is ready', async () => {
    const said: boolean[] = []
    const during: Array<boolean | undefined> = []
    const e = engine({ holdFullCopies: hold => { said.push(hold) }, importFile: async file => { during.push(said.at(-1)); return put(file) } })
    await make(e)
    expect(new Set(during)).toEqual(new Set([true]))
    expect(said.at(-1)).toBe(false)
  })

  it('follows a subject that moves through wide footage, and keeps the numbers', async () => {
    const wide = (file: string) => {
      const id = put(file)
      const p = structuredClone(actor.snapshot()) as Project
      Object.assign(p.media_pool[id]!.metadata.video!, { width: 1920, height: 1080 })
      actor.replaceState(p)
      return id
    }
    const subjects = async (_: string, start: number, length: number) => Array.from({ length: Math.ceil(length / 200_000) }, (_, i) => (
      { t_us: start + i * 200_000, subjects: [{ kind: 'person', confidence: 0.8, x: 0.05 + 0.15 * (start / S + i / 5), y: 0.2, w: 0.1, h: 0.7 }] }))
    let shots: unknown[] = []
    const recut = editor.recut.bind(editor)
    editor.recut = (title, cut) => { shots = cut.shots; return recut(title, cut) }
    const e = engine({ importFile: async f => wide(f), library: () => Object.assign(library(), { subjects }) })
    await make(e, files.slice(0, 2))
    await e.refine({ kind: 'shape', shape: '9:16' })
    await e.settled()
    expect(e.state().job).toMatchObject({ state: 'ready', error: null })
    for (const s of shots) expect(s).toMatchObject({ kept: { subject: 1, too_wide: null } })
    const places = layers().flatMap(l => l.params.kind === 'VideoClip' ? [l.params.transform.position.x?.mode] : [])
    expect(places).toContain('Keyframed')
  })

  describe('the shake of the camera', () => {
    const shaky = vi.fn<NonNullable<EngineDeps['camera']>>(async (_item, _size, _start, length_us, fps) => {
      const t = Array.from({ length: Math.round(length_us * fps.num / fps.den / S) }, (_, i) => i * fps.den / fps.num)
      return { step_us: S * fps.den / fps.num, x: t.map(v => 0.004 * Math.sin(17 * v)), y: t.map(v => 0.003 * Math.sin(20 * v)), turn: t.map(() => 0), sure: 1 }
    })
    const held = () => editor.getClips().map(c => {
      const { params } = layers().find(l => l.id === c.id)!
      return params.kind === 'VideoClip' && params.transform.position.y?.mode === 'Keyframed'
    })

    it('goes away without a wish of the user, and comes back on request with the same shots', async () => {
      const e = engine({ camera: shaky })
      expect(await make(e)).toMatchObject({ job: { state: 'ready' }, options: { steady: true }, steadied: true })
      expect(held()).not.toContain(false)
      const shots = () => editor.getClips().map(c => [c.media_id, c.src_in_us, c.t_start_us, c.t_end_us])
      const before = shots()
      await e.refine({ kind: 'steady', on: false })
      await e.settled()
      expect(e.state()).toMatchObject({ job: { state: 'ready' }, options: { steady: false }, steadied: false })
      expect(held()).not.toContain(true)
      expect(shots()).toEqual(before)
    })

    it('stays in a clip that the user edited, in a part that an evaluation turns off, and in a shot that the app cannot measure', async () => {
      shaky.mockClear()
      const e = engine({ camera: shaky, without: new Set(['stabilization']) })
      expect((await make(e)).steadied).toBe(false)
      expect(shaky).not.toHaveBeenCalled()
      const { id } = editor.getClips()[1]!
      call('update_layer_params', { layer_id: id, patch: { kind: 'VideoClip', opacity: 0.5 } })
      const mine = structuredClone(layers().find(l => l.id === id)!.params)
      e.close()
      const next = engine({ camera: shaky })
      await next.refine({ kind: 'music', on: false })
      await next.settled()
      expect(next.state()).toMatchObject({ job: { state: 'ready' }, steadied: true })
      expect(layers().find(l => l.id === id)!.params).toEqual(mine)
      const fails = engine({ camera: async () => { throw new Error('no picture') } })
      await fails.refine({ kind: 'steady', on: true })
      await fails.settled()
      expect(fails.state()).toMatchObject({ job: { state: 'ready', error: null }, steadied: false })
    })
  })

  it('says so when the app cannot look for the subject, and still makes a video', async () => {
    const wide = (file: string) => {
      const id = put(file)
      const p = structuredClone(actor.snapshot()) as Project
      Object.assign(p.media_pool[id]!.metadata.video!, { width: 1920, height: 1080 })
      actor.replaceState(p)
      return id
    }
    const fails = async () => { throw new VisionFailed('detector', 'no memory') }
    const e = engine({ importFile: async f => wide(f), library: () => Object.assign(library(), { subjects: fails, focus: fails }) })
    await make(e, files.slice(0, 2))
    await e.refine({ kind: 'shape', shape: '9:16' })
    await e.settled()
    expect(e.state().job).toMatchObject({ state: 'ready', error: null })
    expect(e.state().notes).toContainEqual({ code: 'subject_unknown', value: 2 })
  })

  it('refuses a folder without footage and starts nothing', async () => {
    const e = engine()
    writeFileSync(path.join(dir, 'notes.txt'), 'x')
    await expect(e.start([path.join(dir, 'notes.txt')])).rejects.toThrow('no_media')
    expect(e.state().job).toBeNull()
  })

  it('names the files that it cannot open and uses the others', async () => {
    const raw = path.join(dir, 'photo.dng')
    writeFileSync(raw, 'x')
    const state = await make(engine({ importFile: async f => { if (f === files[1]) throw new Error('damaged'); return put(f) } }), [...files, raw])
    expect(state.job!.state).toBe('ready')
    expect(state.job!.skipped.map(s => path.basename(s.file)).sort()).toEqual(['clip-1.mp4', 'photo.dng'])
  })

  it.each(CREATION_STAGES)('continues after a crash in the stage "%s", with one video and one version', async stage => {
    let stopped = false
    const first = engine({ send: () => { if (!stopped && first.state().job?.stage === (stage as CreationStage)) { stopped = true; first.close() } } })
    await first.start(files).catch(() => {})
    await first.settled()
    expect(stopped).toBe(true)
    engines.length = 0
    const second = engine()
    if (open) second.opened()
    else second.resume(second.state().unfinished[0]!.id)
    await second.settled()
    const state = second.state()
    expect(state.job).toMatchObject({ state: 'ready', error: null })
    expect(state.versions).toHaveLength(1)
    expect(state.current).toBe(state.versions[0]!.id)
  })

  it.each(['analyzing', 'reviewing'])('continues in the stage "%s" when the crash also lost the project file changes', async stage => {
    let lost: Project | null = null
    const first = engine({ send: () => { if (!lost && first.state().job?.stage === stage) { lost = actor.snapshot(); first.close() } } })
    await first.start(files)
    await first.settled()
    engines.length = 0
    actor.replaceState({ ...blankProject(ids, 'demo'), project_id: lost!.project_id })
    const second = engine()
    second.opened()
    await second.settled()
    expect(second.state().job).toMatchObject({ state: 'ready', error: null })
    expect(second.state().versions).toHaveLength(1)
    expect(editor.getClips().length).toBeGreaterThan(3)
  })

  it('stops with the reason after a fault, and works again on request', async () => {
    let broken = true
    const e = engine({ render: async file => { if (broken) throw new Error('The disk is full'); writeFileSync(file, 'video') } })
    expect((await make(e)).job).toMatchObject({ state: 'failed', stage: 'rendering', error: 'The disk is full' })
    broken = false
    e.resume()
    await e.settled()
    expect(e.state().job!.state).toBe('ready')
  })

  it('pauses, continues and cancels', async () => {
    const e = engine({ render: (_f, _h, signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped')))) })
    await e.start(files)
    await vi.waitFor(() => expect(e.state().job!.stage).toBe('rendering'))
    expect((await e.pause()).job!.state).toBe('paused')
    expect(e.resume().job!.state).toBe('running')
    expect((await e.cancel()).job!.state).toBe('cancelled')
    expect(editor.getClips().length, 'the draft stays').toBeGreaterThan(0)
  })
})

describe('changes by the user', () => {
  it('gives a stronger opening and keeps each other layer, also a manual trim', async () => {
    const e = engine()
    await make(e)
    const [first] = editor.getClips()
    const used = new Set(editor.getClips().map(c => c.media_id))
    const weak = [8, 7, 6, 5].map(n => idOf(n + 1)).find(id => !used.has(id))!
    editor.swap('A weak start', [{ clip: first!.id, shots: [{ keep: null, media_id: weak, src_in_us: 0, length_us: first!.t_end_us }] }])
    const fourth = editor.getClips()[3]!
    call('trim_layer', { layer_id: fourth.id, edge: 'out', t_edge_us: fourth.t_end_us - 200_000 })
    const before = { layers: layers(), spans: spans(), opening: editor.getClips()[0]! }
    await e.refine({ kind: 'opening' })
    await e.settled()
    const now = editor.getClips()[0]!
    expect(now.media_id).not.toBe(before.opening.media_id)
    expect([now.t_start_us, now.t_end_us]).toEqual([before.opening.t_start_us, before.opening.t_end_us])
    expect(spans().slice(1)).toEqual(before.spans.slice(1))
    for (const l of before.layers) if (l.t_start_us >= before.opening.t_end_us) expect(layers()).toContainEqual(l)
    const state = e.state()
    expect(state.versions.map(v => v.kind)).toEqual(['refined', 'yours', 'draft'])
  })

  it('says that a clip is too long for each free shot', async () => {
    const e = engine()
    await make(e)
    const [first] = editor.getClips()
    const longer = structuredClone(actor.snapshot())
    longer.media_pool[first!.media_id]!.metadata.duration_us = 9 * S
    actor.replaceState(longer)
    editor.recut('One long clip', { width: 1080, height: 1920, fade_out_us: 0, music: null, shots: [{ keep: null, media_id: first!.media_id, src_in_us: 0, length_us: 8 * S }] })
    await e.refine({ kind: 'replace', clip: editor.getClips()[0]!.id })
    await e.settled()
    expect(e.state().notes).toEqual([{ code: 'no_long_shot', value: 8 }])
  })

  it('replaces one named shot and leaves all others', async () => {
    const e = engine()
    await make(e)
    const before = editor.getClips()
    expect(e.state().shots.map(s => s.id)).toEqual(before.map(c => c.id))
    await e.refine({ kind: 'replace', clip: before[2]!.id })
    await e.settled()
    const now = editor.getClips()
    expect(now[2]!.id).not.toBe(before[2]!.id)
    expect(now.map(c => [c.t_start_us, c.t_end_us])).toEqual(before.map(c => [c.t_start_us, c.t_end_us]))
    expect(now.filter((_, i) => i !== 2)).toEqual(before.filter((_, i) => i !== 2))
  })

  it('adds captions without a new cut, keeps them right after a replaced shot, and removes them', async () => {
    speech = [{ start_us: 0, end_us: 6 * S, text: 'one two three four five six' }]
    const e = engine()
    await make(e)
    const before = spans()
    const captions = () => rootTracks().filter(t => t.role === 'Caption').flatMap(t => t.layers)
    await e.refine({ kind: 'captions', on: true })
    await e.settled()
    expect(e.state().job).toMatchObject({ state: 'ready', error: null })
    expect(spans()).toEqual(before)
    expect(captions().length).toBeGreaterThan(0)
    const [first] = editor.getClips()
    await e.refine({ kind: 'replace', clip: first!.id })
    await e.settled()
    for (const c of captions()) expect(editor.getClips().filter(k => k.t_start_us <= c.t_start_us && k.t_end_us >= c.t_end_us), 'a caption stays inside one shot').toHaveLength(1)
    expect(captions().filter(c => c.t_start_us < first!.t_end_us).length).toBeGreaterThan(0)
    await e.refine({ kind: 'length', length_s: 15 })
    await e.settled()
    expect(Math.max(...captions().map(c => c.t_end_us)), 'the captions follow the new cut').toBeGreaterThan(12 * S)
    await e.refine({ kind: 'captions', on: false })
    await e.settled()
    expect(captions()).toEqual([])
  })

  it('copies a version, and the copy has its own name', async () => {
    const e = engine()
    await make(e)
    const [first] = e.state().versions
    const [copy] = e.duplicate(first!.id).versions
    e.rename(copy!.id, 'Second idea')
    const state = e.state()
    expect(state.versions.map(v => v.name)).toEqual(['Second idea', null])
    await e.restore(copy!.id)
    expect(editor.getClips()).toHaveLength(first!.clips)
  })

  it('gives the assistant the result, or the reason', async () => {
    const e = engine()
    await expect(e.changeFor({ kind: 'opening' }, new AbortController().signal)).rejects.toThrow()
    await make(e)
    const done = await e.changeFor({ kind: 'length', length_s: 8 }, new AbortController().signal)
    expect(done).toMatchObject({ length_s: 8, no_shot: null, edit: { changes: { added: expect.any(Number) as number } } })
    const stop = new AbortController()
    const waits = e.changeFor({ kind: 'length', length_s: 12 }, stop.signal)
    stop.abort()
    await expect(waits).rejects.toThrow()
    expect(e.state().job?.state).toBe('cancelled')
  })

  it('says so when no better opening exists, and changes nothing', async () => {
    const e = engine()
    await make(e, files.slice(0, 1))
    const before = layers()
    await e.refine({ kind: 'opening' })
    await e.settled()
    expect(layers()).toEqual(before)
    expect(e.state().job!.state).toBe('ready')
    expect(e.state().notes).toEqual([{ code: 'no_better_shot', value: 0 }])
  })

  it('keeps an edited clip through a new length, and saves the edit as a version', async () => {
    const e = engine()
    await make(e)
    const clip = editor.getClips()[1]!
    call('trim_layer', { layer_id: clip.id, edge: 'out', t_edge_us: clip.t_end_us - 300_000 })
    const mine = editor.getClips()[1]!
    await e.refine({ kind: 'length', length_s: 20 })
    await e.settled()
    const kept = editor.getClips().find(c => c.id === clip.id)!
    expect([kept.src_in_us, kept.t_end_us - kept.t_start_us]).toEqual([mine.src_in_us, mine.t_end_us - mine.t_start_us])
    expect(editor.getClips().at(-1)!.t_end_us).toBe(20 * S)
    expect(e.state().versions.map(v => v.kind)).toEqual(['refined', 'yours', 'draft'])
  })

  it('works around an edit that the user makes during the job', async () => {
    let clip = ''
    const e = engine({ sound: async () => {
      if (!clip && editor.getClips().length) { clip = editor.getClips()[0]!.id; call('trim_layer', { layer_id: clip, edge: 'out', t_edge_us: editor.getClips()[0]!.t_end_us - 200_000 }) }
      return new Float32Array(11025 * 60)
    } })
    writeFileSync(path.join(dir, 'song-9.m4a'), 'x')
    clip = 'not yet'
    await make(e, [...files, path.join(dir, 'song-9.m4a')])
    clip = ''
    await e.refine({ kind: 'faster' })
    await e.settled()
    expect(e.state().job).toMatchObject({ state: 'ready', error: null })
    expect(editor.getClips().map(c => c.id)).toContain(clip)
  })

  it('refuses a new cut while a clip is locked', async () => {
    const e = engine()
    await make(e)
    const track = Object.values(actor.snapshot().compositions).flatMap(c => c.tracks).find(t => t.layers.some(l => l.params.kind === 'VideoClip'))!
    call('set_track_flags', { track_id: track.id, locked: true })
    await expect(e.refine({ kind: 'shorter' })).rejects.toThrow('locked')
  })

  it('restores, compares, names and keeps versions after a restart', async () => {
    const e = engine()
    await make(e)
    const first = { layers: layers(), id: e.state().current! }
    await e.refine({ kind: 'length', length_s: 5 })
    await e.settled()
    expect(editor.getClips().at(-1)!.t_end_us).toBe(5 * S)
    e.rename(first.id, 'The long one')
    e.favourite(first.id, true)
    e.close()
    engines.length = 0
    const next = engine()
    await next.restore(first.id)
    expect(layers()).toEqual(first.layers)
    expect(next.state().versions.find(v => v.id === first.id)).toMatchObject({ name: 'The long one', favourite: true })
    expect(next.state().current).toBe(first.id)
  })

  it('puts new footage in a new version', async () => {
    const e = engine()
    await make(e, files.slice(3))
    await e.add(files.slice(0, 3))
    await e.settled()
    expect(e.state().versions).toHaveLength(2)
    expect(e.state().new_media).toBe(0)
  })
})

describe('the places that the user chose', () => {
  const move = (id: string, t_start_us: number) => { call('move_layers', { layer_ids: [id], t_start_us }) }
  /** Moves this clip and all later layers, as a user does to open a gap. */
  const open_gap = (from: number, delta_us: number) => { call('shift_layers', { t_from_us: from, delta_us }) }
  const at = (id: string) => { const c = editor.getClips().find(x => x.id === id)!; return [c.src_in_us, c.t_start_us, c.t_end_us] }
  const apart = () => { editor.getClips().forEach((c, i, all) => { if (i) expect(c.t_start_us).toBeGreaterThanOrEqual(all[i - 1]!.t_end_us) }) }

  it('keeps a gap that the user opened, and fills only the free time', async () => {
    const e = engine()
    await make(e)
    const third = editor.getClips()[2]!
    open_gap(third.t_start_us, 500_000)
    expect(editor.getClips().map(c => c.placed)).toEqual(editor.getClips().map((_, i) => i === 2))
    const was = at(third.id)
    for (const change of [{ kind: 'faster' }, { kind: 'length', length_s: 20 }]) {
      await e.refine(change)
      await e.settled()
      expect(e.state().job).toMatchObject({ state: 'ready', error: null })
      expect(at(third.id)).toEqual(was)
      const now = editor.getClips()
      expect(now.filter(c => c.t_end_us > third.t_start_us && c.t_start_us < was[1]!), 'the gap stays empty').toEqual([])
      apart()
    }
    expect(editor.getClips().at(-1)!.t_end_us).toBe(20 * S)
  })

  it('does not count a clip that only follows a shorter clip', async () => {
    await make(engine())
    const [first, second] = editor.getClips()
    call('trim_layer', { layer_id: first!.id, edge: 'out', t_edge_us: first!.t_end_us - 400_000 })
    open_gap(second!.t_start_us, -400_000)
    expect(editor.getClips().filter(c => c.placed)).toEqual([])
    expect(editor.getClips().filter(c => !c.mine).map(c => c.id)).toEqual([first!.id])
  })

  it('protects a moved clip also when an old timeline shares no clips with this one', async () => {
    const e = engine()
    await make(e)
    await e.refine({ kind: 'length', length_s: 20 })
    await e.settled()
    const last = editor.getClips().at(-1)!
    move(last.id, last.t_start_us + 2 * S)
    expect(editor.getClips().at(-1)).toMatchObject({ id: last.id, mine: false, placed: true })
  })

  it('keeps the place through a new opening, a restart and a restored version', async () => {
    const e = engine()
    await make(e)
    const last = editor.getClips().at(-1)!
    move(last.id, last.t_start_us + S)
    const was = at(last.id)
    await e.refine({ kind: 'replace', clip: editor.getClips()[0]!.id })
    await e.settled()
    const yours = e.state().versions.find(v => v.kind === 'yours')!
    e.close()
    engines.length = 0
    const next = engine()
    await next.restore(yours.id)
    expect(editor.getClips().at(-1)).toMatchObject({ id: last.id, placed: true })
    await next.refine({ kind: 'calmer' })
    await next.settled()
    expect(at(last.id)).toEqual(was)
    apart()
  })

  it('leaves a clip alone when the user changed only its sound', async () => {
    const e = engine()
    await make(e, files)
    const clip = editor.getClips()[1]!
    const sound = actor.snapshot().compositions[actor.snapshot().root_id]!.links.find(l => l.members.includes(clip.id))!.members.find(m => m !== clip.id)!
    call('update_layer_params', { layer_id: sound, patch: { kind: 'Audio', gain_db: -9 } })
    expect(editor.getClips()[1]).toMatchObject({ mine: false, placed: false })
    await e.refine({ kind: 'length', length_s: 20 })
    await e.settled()
    const layer = layers().find(l => l.id === sound)!
    expect(layer.params).toMatchObject({ gain_db: { mode: 'Static', value: -9 } })
    expect(layer.t_start_us).toBe(editor.getClips().find(c => c.id === clip.id)!.t_start_us)
  })

  it('lays a song that it shortened as one layer, and starts again from the song itself for the next cut', async () => {
    const parts: number[] = []
    const from: string[] = []
    const e = engine({ joinSong: async (item, list) => { parts.push(list.length); from.push(item.label!); return path.join(dir, `song-${20 + parts.length}.m4a`) } })
    writeFileSync(path.join(dir, 'song-9.m4a'), 'x')
    await make(e, [...files, path.join(dir, 'song-9.m4a')])
    const music = () => layers().flatMap(l => l.params.kind === 'Audio' && l.params.role === 'music' ? [l.params.media] : [])
    expect(music()).toEqual([idOf(22)])
    expect(parts[0]).toBeGreaterThan(1)
    await e.refine({ kind: 'length', length_s: 20 })
    await e.settled()
    expect(new Set(from)).toEqual(new Set(['song-9.m4a']))
    expect(music()).toHaveLength(1)
  })

  it('keeps the song in one piece when the new file fails', async () => {
    const e = engine({ joinSong: async () => { throw new Error('the disk is full') } })
    writeFileSync(path.join(dir, 'song-9.m4a'), 'x')
    await make(e, [...files, path.join(dir, 'song-9.m4a')])
    expect(layers().filter(l => l.params.kind === 'Audio' && l.params.role === 'music')).toMatchObject([{ params: { media: idOf(10) } }])
  })

  it('keeps music that the user moved', async () => {
    const e = engine()
    writeFileSync(path.join(dir, 'song-9.m4a'), 'x')
    await make(e, [...files, path.join(dir, 'song-9.m4a')])
    const music = () => layers().filter(l => l.params.kind === 'Audio' && l.params.role === 'music')
    move(music()[0]!.id, S)
    const [was] = music()
    await e.refine({ kind: 'length', length_s: 20 })
    await e.settled()
    expect(music()).toEqual([was])
  })
})

describe('the story after a repair', () => {
  /** Files 0 to 4 are one afternoon, 5 to 8 the next day. */
  const twoDays = async (file: string) => { const n = Number(/(\d+)\./.exec(file)![1]); return Date.UTC(2024, 0, n < 5 ? 1 : 2, 10, n) }
  const day = (id: string) => parseInt(id.slice(0, 8), 16) - 1 < 5 ? 1 : 2

  it('never gives up the last shot of an event', async () => {
    const e = engine({ captured: twoDays, check: async () => ({ ...facts, black: editor.getClips().map(c => ({ start_us: c.t_start_us + 1000, end_us: c.t_end_us - 1000 })) }) })
    await make(e)
    expect(new Set(editor.getClips().map(c => day(c.media_id)))).toEqual(new Set([1, 2]))
    expect(e.state().versions[0]!.story).toEqual({ parts: 2, missing: 0 })
  })

  it('says which part is lost after the user removes it, also in a restored version', async () => {
    const e = engine({ captured: twoDays })
    await make(e)
    const draft = e.state().versions[0]!.id
    const second = editor.getClips().filter(c => day(c.media_id) === 2)
    call('delete_layers', { layer_ids: second.map(c => c.id) })
    await e.save('Only the first day')
    expect(e.state().versions[0]!.story).toEqual({ parts: 2, missing: 1 })
    await e.restore(draft)
    await e.save()
    expect(e.state().versions.find(v => v.id === e.state().current)!.story).toEqual({ parts: 2, missing: 0 })
  })
})

describe('the check of the finished video', () => {
  it('sets the sound level also when it takes back a new shot', async () => {
    const black = (...at: number[]) => at.map(s => ({ start_us: s * S, end_us: (s + 1) * S }))
    const looks = [{ black: black(0), lufs: -22 }, { black: black(0, 3), lufs: -22 }, { black: black(0), lufs: -14 }]
    const e = engine({ check: async () => ({ ...facts, peak_db: -10, ...(looks.length > 1 ? looks.shift()! : looks[0]!) }) })
    expect((await make(e)).versions[0]!.review).toMatchObject({ lufs: -14, repairs: 1 })
  })

  it('sets the sound level and keeps the repair', async () => {
    facts = { ...facts, lufs: -22, peak_db: -12 }
    const e = engine({ render: async file => { if (renders++) facts = { ...facts, lufs: -14, peak_db: -4 }; writeFileSync(file, 'video') } })
    let renders = 0
    expect((await make(e)).versions[0]!.review).toMatchObject({ lufs: -14, repairs: 1 })
  })

  it('replaces a shot that is black in the video, two passes at most', async () => {
    let renders = 0
    const e = engine({ render: async file => { renders++; writeFileSync(file, 'video') }, check: async () => ({ ...facts, black: [{ start_us: 0, end_us: S }] }) })
    const state = await make(e)
    expect(renders).toBeLessThanOrEqual(4)
    expect(state.job!.state).toBe('ready')
    expect(state.versions[0]!.review!.issues.map(i => i.code)).toContain('black')
  })
})

const FAST: StyleFacts = { length_us: 20 * S, shots: 25, shot_us: 800_000, short_us: 700_000, long_us: 900_000, spread: 0.1, opening_us: 800_000, pacing: null, energy: null, camera: null, color: null }
const SLOW: StyleFacts = { ...FAST, shots: 5, shot_us: 4 * S, short_us: 4 * S, long_us: 4 * S, opening_us: 3 * S }

describe('a reference style', () => {
  const usual = () => editor.getClips().map(c => c.t_end_us - c.t_start_us).sort((a, b) => a - b)[Math.floor(editor.getClips().length / 2)]!

  it('changes the cut, keeps an edited clip and never enters the project', async () => {
    const e = engine({ measureReference: async file => file.includes('fast') ? FAST : SLOW })
    await make(e)
    const mine = editor.getClips()[1]!
    call('trim_layer', { layer_id: mine.id, edge: 'out', t_edge_us: mine.t_end_us - 300_000 })
    const kept = editor.getClips()[1]!
    const pool = Object.keys(actor.snapshot().media_pool)
    await e.addStyle('/home/u/slow one.mp4')
    const state = await e.addStyle('/home/u/fast one.mp4')
    expect(state.styles.map(s => s.name)).toEqual(['fast one', 'slow one'])
    const lengths: number[] = []
    for (const { id } of state.styles) {
      await e.refine({ kind: 'style', id })
      await e.settled()
      expect(e.state().job).toMatchObject({ state: 'ready', error: null })
      expect(e.state().options.style).toEqual({ id, intensity: 1 })
      lengths.push(usual())
      const now = editor.getClips().find(c => c.id === mine.id)!
      const frames = (c: typeof now) => usToFrames(c.t_end_us - c.t_start_us, { num: 30, den: 1 })
      expect([now.src_in_us, frames(now)]).toEqual([kept.src_in_us, frames(kept)])
    }
    expect(lengths[0]!).toBeLessThan(lengths[1]!)
    expect(Object.keys(actor.snapshot().media_pool)).toEqual(pool)
    expect(JSON.stringify(actor.snapshot())).not.toMatch(/fast one|slow one/)
  })

  it('goes back to automatic after a delete, and stays after a restart', async () => {
    const e = engine({ measureReference: async () => FAST })
    await make(e)
    const { styles: [style] } = await e.addStyle('/home/u/fast.mp4')
    e.renameStyle(style!.id, 'My rhythm')
    await e.refine({ kind: 'style', id: style!.id, intensity: 0.5 })
    await e.settled()
    e.close()
    engines.length = 0
    const next = engine()
    expect(next.state()).toMatchObject({ styles: [{ name: 'My rhythm' }], options: { style: { id: style!.id, intensity: 0.5 } } })
    const gone = next.deleteStyle(style!.id)
    expect(gone.styles).toEqual([])
    expect(gone.options.style).toBeUndefined()
    expect(gone.styled).toBe(true)
    await expect(next.refine({ kind: 'style', id: style!.id })).rejects.toThrow('no_style')
    await next.refine({ kind: 'variation' })
    await next.settled()
    expect(next.state()).toMatchObject({ job: { state: 'ready' }, styled: false })
  })
})

describe('what the app learns from the user', () => {
  /** A new project with the same files. */
  const another = () => { const p = blankProject(ids, 'demo'); actor.replaceState(p); open = false }
  const evidence = () => { const s = new CreationStore(path.join(dir, 'creation.db')); const all = s.evidence(); s.close(); return all }
  const trimAll = () => { for (const c of [...editor.getClips()].reverse()) call('trim_layer', { layer_id: c.id, edge: 'out', t_edge_us: Math.round(c.t_start_us + (c.t_end_us - c.t_start_us) * 0.7) }) }

  it('learns shorter shots from repeated edits by hand, uses them in the next project, and survives a restart', async () => {
    const e = engine()
    const first = await make(e)
    const before = first.versions[0]!.clips / first.versions[0]!.length_us
    trimAll()
    await e.save()
    expect(e.state().learning.facts).toEqual([])
    for (let i = 0; i < 2; i++) { another(); await make(e); trimAll(); await e.save(); e.exported() }
    expect(e.state().learning.facts).toMatchObject([{ type: 'mixed', topic: 'pace', more: true, times: 3 }])
    e.close()
    engines.length = 0
    const next = engine()
    another()
    const [made] = (await make(next)).versions
    expect(made!.clips / made!.length_us).toBeGreaterThan(before)
    expect(next.setLearning(false).learning).toMatchObject({ on: false, facts: [] })
    another()
    const [plain] = (await make(next)).versions
    expect(plain!.clips / plain!.length_us).toBe(before)
    trimAll()
    await next.save()
    expect(evidence(), 'nothing is saved while it is off').toHaveLength(3)
    next.setLearning(true)
    expect(next.forgetLearned().learning).toEqual({ on: true, changes: 0, facts: [] })
  })

  it('learns captions and the shape from the buttons, and the project can still change them', async () => {
    speech = [{ start_us: 0, end_us: 6 * S, text: 'one two three four five six' }]
    const e = engine()
    for (let i = 0; i < 3; i++) {
      another()
      await make(e)
      for (const change of [{ kind: 'shape', shape: '1:1' }, { kind: 'captions', on: true }]) { await e.refine(change); await e.settled() }
      e.favourite(e.state().current!, true)
    }
    another()
    const made = await make(e)
    expect(made.versions[0]).toMatchObject({ width: 1080, height: 1080 })
    expect(made.options.captions).toBe(true)
    await e.refine({ kind: 'shape', shape: '9:16' })
    await e.settled()
    expect(e.state().versions[0]).toMatchObject({ width: 1080, height: 1920 })
  })

  it('does not learn from its own work, the assistant, an undo or a version that the app saved', async () => {
    facts = { ...facts, lufs: -22, peak_db: -12 }
    const e = engine()
    await make(e)
    const draft = e.state().current!
    await e.save()
    e.favourite(draft, true)
    e.exported()
    const clip = editor.getClips()[1]!
    editor.executeCommands('Shorter', [{ op: 'trim', clip: clip.id, from_start_s: 0, from_end_s: 0.6 }], { moment: () => undefined, music: () => undefined }, { allowProtected: false })
    await e.save()
    await e.changeFor({ kind: 'faster' }, new AbortController().signal)
    e.exported()
    trimAll()
    await e.restore(draft)
    e.exported()
    expect(e.state().learning.changes).toBe(0)
  })

  it('learns the level of the music, and lays the next music louder', async () => {
    const song = path.join(dir, 'song-9.m4a')
    writeFileSync(song, 'x')
    const e = engine()
    const music = () => layers().find(l => l.params.kind === 'Audio' && l.params.role === 'music')!
    const gain = () => { const p = music().params; return p.kind === 'Audio' && p.gain_db.mode === 'Static' ? p.gain_db.value : NaN }
    const levels: number[] = []
    for (let i = 0; i < 4; i++) {
      another()
      await make(e, [...files, song])
      levels.push(gain())
      call('update_layer_params', { layer_id: music().id, patch: { kind: 'Audio', gain_db: gain() + 6 } })
      await e.save()
    }
    expect(levels[2]).toBe(levels[0])
    expect(levels[3]!).toBeGreaterThan(levels[0]!)
  })

  it('learns a person in the first shot', async () => {
    const people = [6, 7, 8].map(n => idOf(n + 1))
    const plain = library()
    const e = engine({ library: () => ({ ...plain, segments: (id: string) => plain.segments(id).map(s => ({ ...s, faces: people.includes(id) ? 1 : 0 })) }) as unknown as FootageLibrary })
    await make(e)
    const [first] = editor.getClips()
    const track = rootTracks().find(t => t.layers.some(l => l.id === first!.id))!
    const media_id = people.find(id => !editor.getClips().some(c => c.media_id === id)) ?? people[0]!
    call('delete_layers', { layer_ids: [first!.id] })
    call('add_layers', { layers: [{ track_id: track.id, t_start_us: 0, t_end_us: first!.t_end_us, content: { kind: 'video', media_id, src_in_us: 0, audio: 'none' } }] })
    await e.save()
    expect(evidence()).toMatchObject([{ topic: 'opening_people', value: 1 }])
  })
})

describe('the second look at the footage', () => {
  /** The models say that the files with the worst pictures show the best moments. */
  const deep = () => {
    let looked = false
    const base = library()
    return {
      looked: () => looked,
      library: () => ({
        ...base, unseen: () => looked ? 0 : 9, analyze: (only?: readonly string[]) => { if (only?.includes('description')) looked = true },
        notesOf: (h: string) => ({ speech: [], moments: looked ? [{ start_us: 0, end_us: 6 * S, shows: { text: 'a parade', activities: [], objects: [], setting: 'a street', mood: [], shot: 'wide', opening: parseInt(h, 16) > 5 ? 10 : 0, ending: parseInt(h, 16) > 5 ? 10 : 0 } }] : [] }),
      }) as unknown as FootageLibrary,
    }
  }
  const better = () => {
    let renders = 0
    return { check: async () => ({ ...facts, length_us: Math.max(...editor.getClips().map(c => c.t_end_us)) }), render: async (file: string) => { renders++; writeFileSync(file, 'video') }, renders: () => renders }
  }

  it('gives the first video before a model looks, and offers a better version next to it', async () => {
    const look = deep()
    let early = false
    const e = engine({ library: look.library, ...better(), send: () => { if (look.looked() && e.state().versions.length === 0) early = true } })
    await e.setScreen(true)
    await e.start(files)
    await e.settled()
    expect(early, 'the first video does not wait').toBe(false)
    const first = e.state().current
    const before = spans()
    await e.studied()
    const state = e.state()
    expect(state.study).toMatchObject({ state: 'ready', comparison: { recommended: state.study!.version } })
    expect(state.versions[0]).toMatchObject({ id: state.study!.version, kind: 'enhanced' })
    expect(state.versions[0]!.preview).not.toBeNull()
    expect(state.current, 'the video of the user stays').toBe(first)
    expect(spans()).toEqual(before)
    await e.restore(state.study!.version!)
    expect(e.state().current).toBe(state.study!.version)
  })

  it('makes a second version without a change of the timeline that the user edits', async () => {
    const e = engine({ library: deep().library })
    await e.start(files)
    await e.settled()
    const clip = editor.getClips()[2]!
    call('trim_layer', { layer_id: clip.id, edge: 'out', t_edge_us: clip.t_end_us - 200_000 })
    const mine = JSON.stringify(layers())
    await e.studied()
    expect(JSON.stringify(layers())).toBe(mine)
    const { study, versions } = e.state()
    expect(study!.state).toBe('ready')
    expect(versions.find(v => v.id === study!.version)!.kind).toBe('enhanced')
    expect(study!.comparison, 'nobody rendered it').toMatchObject({ recommended: null, confidence: 'low' })
    expect(study!.comparison!.reasons).not.toContain('lost_edits')
    await e.restore(study!.version!)
    expect(editor.getClips().filter(c => !c.mine).map(c => c.id), 'the app knows its own clips, and keeps the clip of the user').toEqual([clip.id])
  })

  it('gives the timeline back when the user opens the editor or asks for a change', async () => {
    let hold = false
    const e = engine({ library: deep().library, render: (file, _h, signal) => hold
      ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))))
      : (writeFileSync(file, 'video'), hold = true, Promise.resolve()) })
    await e.setScreen(true)
    await e.start(files)
    await e.settled()
    const before = spans()
    const first = e.state().current
    await vi.waitFor(() => expect(e.state().study?.step).toBe('reviewing'))
    expect(spans(), 'the app has its new version in the timeline').not.toEqual(before)
    expect(e.state()).toMatchObject({ current: first, edited: false })
    await e.setScreen(false)
    expect(spans()).toEqual(before)
    await e.studied()
    expect(spans()).toEqual(before)
    expect(e.state().study!.state).toBe('ready')
  })

  it('renders and checks a version that it made without the screen, when the user comes back to the screen', async () => {
    const e = engine({ library: deep().library, ...better() })
    await make(e)
    await e.studied()
    const draft = e.state().study!.version!
    expect(e.state().versions.find(v => v.id === draft)!.preview).toBeNull()
    const before = spans()
    await e.setScreen(true)
    await e.studied()
    const { study, versions } = e.state()
    expect(spans(), 'the video of the user stays').toEqual(before)
    expect(versions.find(v => v.id === draft)!.preview).not.toBeNull()
    expect(study).toMatchObject({ state: 'ready', version: draft, comparison: { recommended: draft } })
    await e.setScreen(false)
    await e.setScreen(true)
    expect(e.state().job!.state, 'nothing is left to do').toBe('ready')
  })

  it('keeps that version when the user leaves the screen before the end', async () => {
    const e = engine({ library: deep().library, render: (_f, _h, signal) => e.state().versions.length > 1 || e.state().study ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped')))) : Promise.resolve() })
    await make(e)
    await e.studied()
    const draft = e.state().study!.version!
    const before = spans()
    await e.setScreen(true)
    await vi.waitFor(() => expect(e.state().study?.step).toBe('reviewing'))
    await e.setScreen(false)
    expect(spans()).toEqual(before)
    expect(e.state().study).toMatchObject({ state: 'ready', version: draft, comparison: { recommended: null } })
    expect(e.state().versions.some(v => v.id === draft)).toBe(true)
  })

  it('says that it found nothing better, and adds no version', async () => {
    const same = library()
    const e = engine({ library: () => ({ ...same, unseen: () => 9 }) as unknown as FootageLibrary })
    await e.setScreen(true)
    await make(e)
    await e.studied()
    expect(e.state().study).toMatchObject({ state: 'nothing_better', version: null })
    expect(e.state().versions).toHaveLength(1)
  })

  it('stops when the user stops it, and keeps the video', async () => {
    const wait = library()
    const e = engine({ library: () => ({ ...wait, unseen: () => 9, progress: (l: readonly string[]) => ({ done: 0, total: l.includes('description') ? 5 : 0 }) }) as unknown as FootageLibrary })
    await make(e)
    expect(e.state().study).toMatchObject({ state: 'running', step: 'looking', progress: { done: 0, total: 5 } })
    await e.cancel()
    await e.studied()
    expect(e.state().study!.state).toBe('cancelled')
    expect(e.state().job!.state).toBe('ready')
  })

  it('keeps the large copies back until the second look ends', async () => {
    const look = deep()
    const said: boolean[] = []
    let during: boolean | undefined
    const e = engine({ library: look.library, ...better(), holdFullCopies: hold => { said.push(hold) }, send: () => { if (look.looked()) during ??= said.at(-1) } })
    await e.setScreen(true)
    await e.start(files)
    await e.settled()
    await e.studied()
    expect(during).toBe(true)
    expect(said.at(-1)).toBe(false)
  })

  it('goes on after a crash during the second look', async () => {
    const wait = library()
    const e = engine({ library: () => ({ ...wait, unseen: () => 9, progress: (l: readonly string[]) => ({ done: 0, total: l.includes('description') ? 5 : 0 }) }) as unknown as FootageLibrary })
    await make(e)
    e.close()
    engines.length = 0
    const next = engine({ library: deep().library })
    next.opened()
    expect(next.state().study!.state).toBe('running')
    await next.studied()
    expect(next.state().study!.state).toBe('ready')
  })
})

describe('the video service as the director', () => {
  const S2 = (n: number, from_s = 1, length_s = 1.5) => ({ shot: `S${n}`, from_s, length_s })
  const plan = (shots: unknown[]) => ({ story: 'The parade tells it.', title: 'parade', look: 'film', shots })
  const ready = { problems: '', ready: true, shots: [] }
  const watched = () => {
    const base = library()
    return () => ({ ...base, watchedOf: () => [{ start_us: 0, end_us: 6 * S, note: { text: 'a parade', sound: '', problem: '', best_us: 3 * S, opening: 5, ending: 5 } }] }) as unknown as FootageLibrary
  }
  const measured = { check: async () => ({ ...facts, length_us: Math.max(...editor.getClips().map(c => c.t_end_us)) }) }
  const media = () => editor.getClips().map(c => parseInt(c.media_id.slice(0, 8), 16))
  const directing = (...answers: unknown[]) => {
    const asked: Array<{ prompt: string; video: { file: string; length_us: number } | null }> = []
    const watch = vi.fn(async () => {})
    const ask = async (prompt: string, _s: unknown, video: { file: string; length_us: number } | null) => {
      asked.push({ prompt, video })
      const a = answers[asked.length - 1] ?? ready
      if (a instanceof Error) throw a
      return a
    }
    return { asked, watch, over: { library: watched(), ...measured, director: () => ({ watch, ask }) } as Partial<EngineDeps> }
  }
  const run = async (e: CreationEngine) => { await e.setScreen(true); await make(e); await e.studied(); return e.state() }

  it('makes exactly the cut that the director chose, also when the app gives the shots a low value', async () => {
    const d = directing(plan([S2(9, 2, 1), S2(8, 0.5, 2), S2(7)]))
    const e = engine(d.over)
    const state = await run(e)
    expect(d.watch).toHaveBeenCalledOnce()
    expect(state.study).toMatchObject({ state: 'ready', trouble: null })
    expect(state.study!.comparison!.recommended, 'a low value alone does not recommend it').not.toBe(state.study!.version)
    await e.restore(state.study!.version!)
    expect(media()).toEqual([9, 8, 7])
    expect(editor.getClips().map(c => [c.src_in_us / S, (c.t_end_us - c.t_start_us) / S])).toEqual([[2, 1], [0.5, 2], [1, 1.5]])
    expect(e.state().versions.find(v => v.id === state.study!.version)).toMatchObject({ directed: 'The parade tells it.', name: 'parade' })
    expect(e.state().options.look).toBe('film')
  })

  it('compares each version with its own story, after the first video is back on the timeline', async () => {
    const record = vi.fn()
    const twoDays = async (file: string) => Date.UTC(2024, 0, Number(/(\d+)\./.exec(file)![1]) < 5 ? 1 : 2, 10)
    const e = engine({ ...directing(plan([S2(9), S2(8), S2(7)])).over, captured: twoDays, record })
    const state = await run(e)
    const { first, next } = record.mock.calls.map(([c]) => c as { kind: string; first: { coverage: object }; next: { coverage: object } }).find(c => c.kind === 'comparison')!
    expect(first.coverage).toMatchObject({ required: 2, missing: [], excluded: [] })
    expect(next.coverage).toMatchObject({ required: 1, missing: [] })
    expect((next.coverage as { excluded: string[] }).excluded).toHaveLength(1)
    expect(state.versions.map(v => v.story!.parts).sort()).toEqual([1, 2])
  })

  it('shows the draft to the director, applies the new cut, and stops after two looks', async () => {
    const change = (...shots: unknown[]) => ({ problems: 'The start is slow.', ready: false, shots })
    const d = directing(plan([S2(1), S2(2), S2(3)]), change(S2(4), S2(2), S2(3)), change(S2(5), S2(2), S2(3)), change(S2(6), S2(2), S2(3)))
    const e = engine(d.over)
    const state = await run(e)
    expect(d.asked.map(a => a.video !== null)).toEqual([false, true, true])
    expect(d.asked[1]!.video!.length_us).toBeCloseTo(4.5 * S, -2)
    await e.restore(state.study!.version!)
    expect(media()).toEqual([5, 2, 3])
  })

  it('keeps the draft when the director fails to watch it, and says why', async () => {
    const d = directing(plan([S2(1), S2(2)]), new Error('The spending limit is reached.'))
    const e = engine(d.over)
    const state = await run(e)
    expect(state.study).toMatchObject({ state: 'ready', trouble: 'The spending limit is reached.' })
    await e.restore(state.study!.version!)
    expect(media()).toEqual([1, 2])
  })

  it('says why there is no director, and the video of the user stays', async () => {
    const d = directing(new Error('The key is wrong.'))
    const e = engine(d.over)
    await e.setScreen(true)
    await make(e)
    const before = spans()
    await e.studied()
    expect(e.state().study!.trouble).toBe('The key is wrong.')
    expect(spans()).toEqual(before)
  })

  it('does not ask before the user turns it on, and starts for the open video after that', async () => {
    const d = directing(plan([S2(3), S2(1)]))
    let on = false
    const e = engine({ ...d.over, director: () => on ? d.over.director!() : null })
    await run(e)
    expect(d.asked).toEqual([])
    on = true
    await e.directed()
    await e.studied()
    expect(e.state().versions.find(v => v.id === e.state().study!.version)!.directed).not.toBeNull()
  })

  it('does not pay two times for a plan when the user leaves the screen during the check', async () => {
    const d = directing(plan([S2(4), S2(5)]))
    let hold = false
    const e = engine({ ...d.over, render: (file, _h, signal) => hold
      ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped'))))
      : (writeFileSync(file, 'video'), hold = true, Promise.resolve()) })
    await e.setScreen(true)
    await e.start(files)
    await e.settled()
    await vi.waitFor(() => expect(e.state().study?.step).toBe('reviewing'))
    await e.setScreen(false)
    await e.studied()
    expect(d.asked).toHaveLength(1)
    expect(e.state().versions.find(v => v.id === e.state().study!.version)!.directed).not.toBeNull()
  })

  it('takes a change of a directed video to the director with the words of the change, and keeps its cut for another shape', async () => {
    const d = directing(plan([S2(1), S2(2)]), ready, plan([S2(6), S2(4)]))
    const e = engine(d.over)
    const state = await run(e)
    await e.restore(state.study!.version!)
    await e.refine({ kind: 'variation' })
    await e.settled()
    expect(d.asked).toHaveLength(3)
    expect(d.asked[2]!.prompt).toContain('The owner of the footage asks: Make a clearly different video')
    expect(media()).toEqual([6, 4])
    await e.refine({ kind: 'shape', shape: '1:1' })
    await e.settled()
    expect(d.asked, 'no new question').toHaveLength(3)
    expect(media()).toEqual([6, 4])
  })

  it('leaves a clip of the user where it is', async () => {
    const d = directing(plan([S2(7), S2(8), S2(9)]))
    const e = engine(d.over)
    await make(e)
    const clip = editor.getClips()[2]!
    call('trim_layer', { layer_id: clip.id, edge: 'out', t_edge_us: clip.t_end_us - 200_000 })
    const mine = JSON.stringify(layers())
    await e.studied()
    expect(JSON.stringify(layers())).toBe(mine)
    await e.restore(e.state().study!.version!)
    expect(editor.getClips().filter(c => !c.mine).map(c => c.id)).toEqual([clip.id])
  })
})

describe('the story of the user', () => {
  const voices = { cleanVoice: async (sound: Uint8Array) => path.join(dir, `voice-${20 + sound[0]!}.m4a`) }
  const spoken = async (e: CreationEngine, n: number, text: string) => ({ text, voice: await e.addVoice(new Uint8Array([n])) })
  const voiceLayers = () => layers().filter(l => l.params.kind === 'Audio' && l.params.role === 'voiceover')
  /** The voices of this test are 60 s songs in the fixture, so they get a short length. */
  const short = <T extends { voice: { media_id: string; length_us: number } }>(l: T): T => ({ ...l, voice: { ...l.voice, length_us: 3 * S } })
  const tellIt = async (e: CreationEngine, lines: unknown[]) => { await e.refine({ kind: 'told', lines }); await e.settled(); return e.state() }
  const shown = () => editor.getClips().map(c => parseInt(c.media_id.slice(0, 8), 16) - 1)

  it('shows the pictures of each sentence, and puts the words on the screen without a voice', async () => {
    const e = engine()
    await make(e)
    const state = await tellIt(e, [{ text: 'It starts with file 2.' }, { text: 'It ends with file 7.' }])
    expect(state.job).toMatchObject({ state: 'ready', error: null })
    expect(shown().indexOf(2)).toBeGreaterThanOrEqual(0)
    expect(shown().indexOf(2)).toBeLessThan(shown().indexOf(7))
    expect(layers().flatMap(l => l.params.kind === 'Text' ? [l.params.content] : []).join(' ')).toContain('It starts with file 2.')
    expect(state.story_lines).toHaveLength(2)
  })

  it('lays each voice one time, lowers the other sound under it, and never uses a voice as music', async () => {
    const e = engine(voices)
    await make(e)
    const lines = [short(await spoken(e, 1, 'File one: file 1.')), short(await spoken(e, 2, 'Then file 6.'))]
    expect((await tellIt(e, lines)).job).toMatchObject({ state: 'ready', error: null })
    await e.refine({ kind: 'faster' })
    await e.settled()
    expect(voiceLayers().map(l => l.params.kind === 'Audio' && l.params.media)).toEqual(lines.map(l => l.voice.media_id))
    expect(layers().some(l => l.params.kind === 'Audio' && l.params.role === 'music')).toBe(false)
    const [voice] = voiceLayers()
    const under = layers().filter(l => l.params.kind === 'Audio' && l.params.role !== 'voiceover' && l.t_start_us <= voice!.t_start_us && l.t_end_us > voice!.t_start_us)
    expect(under.length).toBeGreaterThan(0)
    for (const l of under) {
      if (l.params.kind !== 'Audio' || l.params.gain_db.mode !== 'Keyframed') throw new Error('The sound does not go down.')
      const levels = l.params.gain_db.value.map(k => k.value)
      expect(Math.min(...levels)).toBeLessThan(Math.max(...levels))
    }
  })

  it('takes the story away and comes back to the choice of the app', async () => {
    const e = engine(voices)
    await make(e)
    await tellIt(e, [short(await spoken(e, 1, 'Only file 4.'))])
    expect(voiceLayers()).toHaveLength(1)
    expect((await tellIt(e, [])).options.told).toBeUndefined()
    expect(voiceLayers()).toHaveLength(0)
  })

  it('does not remove a clip that the user changed', async () => {
    const e = engine()
    await make(e)
    const [, clip] = editor.getClips()
    call('trim_layer', { layer_id: clip!.id, edge: 'out', t_edge_us: clip!.t_end_us - S / 2 })
    const before = spans()
    await expect(tellIt(e, [{ text: 'It starts with file 2.' }])).rejects.toThrow('told_edited')
    expect(spans()).toEqual(before)
  })

  it('says which sentence no picture fits, and keeps sentences that no video uses yet', async () => {
    const e = engine()
    await make(e)
    e.saveStory([{ text: 'A draft.' }])
    expect(e.state().story_lines).toEqual([{ text: 'A draft.', voice: null }])
    expect((await tellIt(e, [{ text: 'It starts with file 2.' }, { text: 'Then a submarine came.' }])).notes).toContainEqual({ code: 'line_unseen', value: 2 })
  })
})
