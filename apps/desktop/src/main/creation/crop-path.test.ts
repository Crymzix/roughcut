import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evalTrack, loadTrack } from '../../renderer/eval'
import { editorAdapter, type CutShot, type EditorAdapter } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import { cutStrip } from '../library/host'
import { visionHelper, type Subject, type SubjectFrame } from '../library/vision'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, type Animated } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { betterStart, cropOf, type CropPlan, FASTEST, HARDEST, planCrop } from './crop-path'
import { frameShot, lostSubjects } from './framing'

const S = 1_000_000
const WIDE = { width: 1920, height: 1080 }
const TALL = { width: 1080, height: 1920 }
const SHARE = cropOf(WIDE, TALL).share

/** A box by its middle. */
const box = (kind: Subject['kind'], x: number, y: number, w: number, h: number, confidence = 0.7): Subject => ({ kind, confidence, x: x - w / 2, y: y - h / 2, w, h })
const film = (seconds: number, at: (t: number) => Subject[], from = 0): SubjectFrame[] => Array.from({ length: seconds * 5 }, (_, i) => ({ t_us: from + i * 200_000, subjects: at(i / 5) }))
const plan = (seconds: number, at: (t: number) => Subject[], size = WIDE, canvas = TALL) => planCrop(film(seconds, at), size, canvas, 0, seconds * S)
const xs = (p: CropPlan) => p.path?.keys.map(k => k.x) ?? [p.focus.x]
const person = (x: number, w = 0.12) => box('person', x, 0.6, w, 0.6)

describe('the crop of a shot', () => {
  it('rests when a fixed crop keeps the subject, also when the boxes shake', () => {
    const p = plan(4, t => [person(0.8 + 0.02 * Math.sin(t * 23))])!
    expect(p.path).toBeUndefined()
    expect(p.focus.x).toBeCloseTo(0.8, 1)
    expect(p.kept).toEqual({ subject: 1, faces: null, too_wide: null })
  })

  it('follows a subject from the middle to the edge', () => {
    const p = plan(4, t => [person(0.5 + 0.1 * t)])!
    expect(p.kept.subject).toBe(1)
    expect(xs(p).at(-1)! - xs(p)[0]!).toBeGreaterThan(0.15)
  })

  it('follows a runner through the whole picture in one direction, inside the limits', () => {
    const p = plan(4, t => [person(0.08 + 0.21 * t, 0.1)])!
    expect(p.kept.subject).toBeGreaterThanOrEqual(0.95)
    const { keys, ease } = p.path!
    expect(keys.length).toBeLessThanOrEqual(5)
    keys.slice(1).forEach((k, i) => {
      const seconds = (k.t_us - keys[i]!.t_us) / S
      const way = Math.abs(k.x - keys[i]!.x) / SHARE
      expect(k.x).toBeGreaterThanOrEqual(keys[i]!.x)
      expect(way / seconds * (ease === 'linear' ? 1 : 1.5)).toBeLessThanOrEqual(FASTEST + 1e-6)
      if (ease !== 'linear') expect(way / seconds ** 2 * 4.8).toBeLessThanOrEqual(HARDEST + 1e-6)
    })
  })

  it('does not chase a pan that is faster than the limit', () => {
    const p = planCrop(film(2, t => t < 1.4 ? [person(0.05 + 0.65 * t, 0.1)] : []), WIDE, TALL, 0, 2 * S)!
    expect(p.kept.subject).toBeLessThan(0.9)
    expect(p.kept.too_wide).toBeNull()
    for (const [i, k] of (p.path?.keys ?? []).slice(1).entries()) expect(Math.abs(k.x - p.path!.keys[i]!.x) / SHARE).toBeLessThanOrEqual(FASTEST * (k.t_us - p.path!.keys[i]!.t_us) / S + 1e-6)
  })

  it('keeps two people who talk, with their faces', () => {
    const p = plan(4, () => [person(0.6, 0.1), box('face', 0.6, 0.4, 0.04, 0.08), person(0.76, 0.1), box('face', 0.76, 0.4, 0.04, 0.08)])!
    expect(p.path).toBeUndefined()
    expect(p.kept).toEqual({ subject: 1, faces: 1, too_wide: null })
    expect(p.focus.x).toBeCloseTo(0.68, 1)
  })

  it('stays on one person when two people do not fit, and says so', () => {
    const p = plan(4, () => [person(0.2, 0.14), person(0.8)])!
    expect(p.path).toBeUndefined()
    expect(p.focus.x).toBeCloseTo(0.2, 1)
    expect(p.kept).toMatchObject({ subject: 1, too_wide: 'group' })
  })

  it('says that a subject is wider than the crop, and keeps the face', () => {
    const p = plan(4, () => [box('person', 0.5, 0.5, 0.8, 1), box('face', 0.7, 0.2, 0.1, 0.2)])!
    expect(p.kept).toEqual({ subject: 1, faces: 1, too_wide: 'subject' })
  })

  it('waits at the place where a person enters', () => {
    const p = plan(4, t => t < 2 ? [] : [person(Math.max(0.85, 0.98 - 0.1 * (t - 2)))])!
    expect(p.path).toBeUndefined()
    expect(p.focus.x).toBeGreaterThan(0.8)
    expect(p.kept.subject).toBe(1)
  })

  it('knows no subject in a landscape or in objects that change each time', () => {
    expect(plan(4, () => [])).toBeNull()
    expect(plan(4, t => t % 1 < 0.3 ? [box('object', 0.3, 0.5, 0.2, 0.2)] : [])).toBeNull()
    expect(plan(4, t => [box('object', 0.5, 0.5, Math.round(t * 5) % 2 ? 0.2 : 0.6, 0.3)])).toBeNull()
  })

  it('keeps a text at the edge, but a person comes first', () => {
    const sign = box('object', 0.09, 0.3, 0.18, 0.1)
    expect(plan(3, () => [sign])!).toMatchObject({ focus: { x: expect.closeTo(SHARE / 2, 1) }, kept: { subject: 1 } })
    expect(plan(3, () => [sign, person(0.8, 0.2)])!.focus.x).toBeCloseTo(0.8, 1)
  })

  it('keeps the head with room above it when a portrait becomes a landscape', () => {
    const p = plan(3, () => [box('person', 0.5, 0.6, 0.5, 0.7), box('face', 0.5, 0.32, 0.12, 0.08)], TALL, WIDE)!
    expect(p.focus.x).toBe(0.5)
    expect(p.kept).toEqual({ subject: 1, faces: 1, too_wide: 'subject' })
    expect(p.focus.y - SHARE / 2).toBeLessThan(0.27)
  })

  it('gives the same answer each time', () => {
    const run = () => plan(4, t => [person(0.2 + 0.15 * t), person(0.9, 0.1), box('object', 0.5, 0.5, 0.3, 0.3)])
    expect(run()).toEqual(run())
  })
})

describe('a different start in the same room', () => {
  // Too fast for a crop until 3 s, and then at rest.
  const room = film(8, t => [person(t < 3 ? 0.5 + 0.3 * Math.sin(2.2 * t) : 0.5 + 0.3 * Math.sin(6.6), 0.1)])
  const look = async (start: number, length: number) => room.filter(f => f.t_us >= start && f.t_us < start + length)
  const m = { room: { start_us: 0, end_us: 8 * S }, curve: null, speech: [], ...WIDE }

  it('takes the nearest start that keeps the subject', async () => {
    const shot = (await frameShot(m, 0, 2 * S, TALL, [], look))!
    expect(shot.src_in_us).toBeGreaterThan(0)
    expect(shot.src_in_us + 2 * S).toBeLessThanOrEqual(8 * S)
    expect(shot.kept!.subject).toBeGreaterThanOrEqual(0.95)
    expect(betterStart(room, WIDE, TALL, 0, 2 * S, () => true)!.start_us).toBe(shot.src_in_us)
  })

  it('does not use footage of another shot or cut speech, and then reports the loss', async () => {
    const taken = await frameShot(m, 0, 2 * S, TALL, [{ start_us: 2 * S, end_us: 8 * S }], look)
    const talks = await frameShot({ ...m, speech: [{ start_us: S, end_us: 7 * S }] }, 0, 2 * S, TALL, [], look)
    for (const shot of [taken, talks]) {
      expect(shot).toMatchObject({ src_in_us: 0 })
      expect(lostSubjects([{ keep: null, media_id: 'a', length_us: 2 * S, ...shot! }])).toEqual([{ index: 0, kept: shot!.kept }])
    }
  })

  it('leaves the shot alone without evidence', async () => {
    expect(await frameShot(m, 0, 2 * S, TALL, [], async () => null)).toBeNull()
    expect(await frameShot(m, 0, 2 * S, TALL, [], async () => film(2, () => []))).toBeNull()
  })
})

describe('the crop on the timeline', () => {
  const MEDIA = 'a1234567-0000-7000-8000-aaaaaaaaaaaa'
  let dir: string, store: AssistantStore, actor: ActorHandle, editor: EditorAdapter
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'crop-'))
    const ids = seededGen()
    const p = blankProject(ids, 'reel')
    Object.assign(p.compositions[p.root_id]!, TALL)
    const item = mediaItemTemplate(MEDIA, 'Video', 10 * S, true)
    Object.assign(item.metadata, { video: { ...item.metadata.video, ...WIDE } })
    p.media_pool[MEDIA] = item
    store = new AssistantStore(path.join(dir, 'assistant.db'))
    actor = createActor({ initial: p, idGen: ids })
    editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance: store })
  })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

  const lay = (shots: Array<Partial<CutShot>>, size = TALL) => editor.recut('Cut', { ...size, fade_out_us: 0, music: null, shots: shots.map(s => ({ keep: null, media_id: MEDIA, src_in_us: 0, length_us: 4 * S, ...s })) })
  const layer = (i: number) => {
    const { id } = editor.getClips()[i]!
    const l = Object.values(actor.snapshot().compositions).flatMap(c => c.tracks.flatMap(t => t.layers)).find(x => x.id === id)!
    return { l, transform: (l.params as unknown as { transform: { position: { x: Animated<number>; y: Animated<number> }; scale_x: Animated<number> } }).transform }
  }
  let handle = 900_000
  const valueAt = (track: Animated<number>, t_us: number) => {
    if (track.mode === 'Static') return track.value
    loadTrack(++handle, track.value, track.extrapolate)
    return evalTrack(t_us, 0)
  }

  it.each([['a walk to the edge', 0.5, 0.1], ['a run through the picture', 0.08, 0.21]])('shows the planned part of the picture at each time: %s', (_, from, speed) => {
    const frames = film(4, t => [person(from + speed * t, 0.1)])
    const planned = planCrop(frames, WIDE, TALL, 0, 4 * S)!
    expect(planned.path).toBeDefined()
    lay([{ src_in_us: 0, length_us: 1.5 * S }, planned])
    const { l, transform: { position, scale_x } } = layer(1)
    expect(position.x.mode).toBe('Keyframed')
    expect(position.y).toEqual({ mode: 'Static', value: 960 })
    const width = WIDE.width * valueAt(scale_x, 0)
    if (position.x.mode !== 'Keyframed') return
    for (const [i, k] of position.x.value.entries()) {
      expect((k.t_us * 30 / S) % 1).toBeCloseTo(0, 3)
      expect(k.t_us).toBeLessThan(l.t_end_us - l.t_start_us)
      expect(0.5 - (k.value - 540) / width).toBeCloseTo(planned.path!.keys[i]!.x, 3)
    }
    let inside = 0
    for (const f of frames) {
      const left = valueAt(position.x, f.t_us) - width / 2
      expect(left).toBeLessThanOrEqual(1)
      expect(left + width).toBeGreaterThanOrEqual(1079)
      const b = f.subjects[0]!
      const [a, z] = [left + b.x * width, left + (b.x + b.w) * width]
      if ((Math.min(1080, z) - Math.max(0, a)) / (z - a) >= 0.89) inside++
    }
    expect(inside / frames.length).toBeCloseTo(planned.kept.subject, 1)
  })

  it('leaves the crop of a clip that the user edited, and survives a new shape', () => {
    const planned = planCrop(film(4, t => [person(0.5 + 0.1 * t)]), WIDE, TALL, 0, 4 * S)!
    lay([planned, { src_in_us: 5 * S }])
    const { id } = editor.getClips()[0]!
    expect(editor.getClips()[0]!.mine).toBe(true)
    const a = actor.mcpCall('update_layer_params', JSON.stringify({ layer_id: id, patch: { kind: 'VideoClip', opacity: 0.5 } }))
    expect(a.ok).toBe(true)
    expect(editor.getClips()[0]!.mine).toBe(false)
    const before = layer(0).transform
    lay([{ keep: id }, { src_in_us: 5 * S, ...planned }])
    expect(layer(0).transform).toEqual(before)
    lay([{ keep: id }, { src_in_us: 5 * S }], WIDE)
    expect(valueAt(layer(0).transform.position.x, 2 * S)).toBe(960)
  })
})

const HELPER = path.resolve(import.meta.dirname, '../../../out/vision/roughcut-vision')
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()

describe.skipIf(!existsSync(HELPER) || !hasFfmpeg)('the real picture helper', () => {
  it('finds a moving ball at the right place and time, and the crop follows it', { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ball-'))
    try {
      const file = path.join(dir, 'ball.mp4')
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x9fb8c8:s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'color=c=0xd03020:s=180x180:r=30:d=6',
        '-filter_complex', "[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(hypot(X-90,Y-90),88)'[b];[0][b]overlay=x='60+170*t':y=300,format=yuv420p", '-preset', 'ultrafast', file])
      const folder = path.join(dir, 'strip')
      mkdirSync(folder)
      const { files, timesUs } = await cutStrip(file, folder, S, 4 * S)
      const frames = (await visionHelper(HELPER).subjects(files)).map((d, i) => ({ t_us: timesUs[i]!, subjects: d.status === 'success' ? d.subjects : [] }))
      expect(frames).toHaveLength(20)
      const ball = (t_us: number) => (150 + 170 * t_us / S) / 1280
      const found = frames.flatMap(f => f.subjects.filter(s => s.kind === 'object').map(s => Math.abs(s.x + s.w / 2 - ball(f.t_us))))
      expect(found.length).toBeGreaterThanOrEqual(16)
      expect(Math.max(...found)).toBeLessThan(0.04)
      const p = planCrop(frames, WIDE, TALL, S, 4 * S)!
      expect(p.path).toBeDefined()
      expect(p.kept.subject).toBeGreaterThanOrEqual(0.95)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
