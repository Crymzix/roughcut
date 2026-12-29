import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { evalTrack, loadTrack } from '../../renderer/eval'
import { editorAdapter, type CutShot, type EditorAdapter } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import type { SubjectFrame } from '../library/vision'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, type Animated } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { measureCamera, motionRate, remembered } from './camera-motion'
import { holdShot } from './framing'
import { dice } from './sequence'
import { fewKeys, keyAt, MOST_ZOOM, steadyShot, type Steadied } from './stabilize'

/** Drawings with a camera movement that the test chooses. All results are compared with that movement, not with the measurement. */
const S = 1_000_000
const FPS = { num: 30, den: 1 }
const [W, H] = [960, 540]
const SIZE = { width: W, height: H }
const WIDE = { width: 1920, height: 1080 }
const TALL = { width: 1080, height: 1920 }
const MEDIA = 'a1234567-0000-7000-8000-aaaaaaaaaaaa'
const MARGIN = 420
const signal = new AbortController().signal
type Way = (t: number) => { x: number; y: number }
interface Scene { camera: Way; subject?: Way; flat?: boolean; turn?: (t: number) => number; noise?: number; light?: number }

const wave = (t: number, hz: number, size: number, from = 0) => size * Math.sin(2 * Math.PI * hz * t + from)
const hand: Way = t => ({ x: wave(t, 2.7, 4) + wave(t, 6.1, 1.5, 1), y: wave(t, 3.3, 4, 2) + wave(t, 5.3, 1.5) })
const pan: Way = t => ({ x: -70 * t, y: 0 })
const both = (a: Way, b: Way): Way => t => ({ x: a(t).x + b(t).x, y: a(t).y + b(t).y })
const rest: Way = () => ({ x: 0, y: 0 })

/** Smooth random spots of three sizes. */
function texture(w: number, h: number, seed: number): Uint8Array {
  const r = dice(seed)
  const out = new Float32Array(w * h).fill(128)
  for (const [size, force] of [[64, 60], [22, 60], [9, 50]] as const) {
    const cols = Math.ceil(w / size) + 2
    const spots = Float32Array.from({ length: cols * (Math.ceil(h / size) + 2) }, () => (r() - 0.5) * 2 * force)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [ix, iy, fx, fy] = [Math.floor(x / size), Math.floor(y / size), x / size % 1, y / size % 1]
      const i = iy * cols + ix
      out[y * w + x]! += (1 - fy) * ((1 - fx) * spots[i]! + fx * spots[i + 1]!) + fy * ((1 - fx) * spots[i + cols]! + fx * spots[i + cols + 1]!)
    }
  }
  return Uint8Array.from(out, v => Math.min(225, Math.max(25, v)))
}
const WORLD_W = W + 2 * MARGIN
const world = texture(WORLD_W, H + 2 * MARGIN, 3)
const [BODY_W, BODY_H] = [330, 400]
const body = texture(BODY_W + 2, BODY_H + 2, 8)

const dir = mkdtempSync(path.join(tmpdir(), 'steady-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()

const inWorld = (x: number, y: number, sin: number, cos: number): [number, number] => [x * cos + y * sin + W / 2 + MARGIN, y * cos - x * sin + H / 2 + MARGIN]

function draw(name: string, { camera, subject, flat, turn, noise = 0, light = 1 }: Scene, seconds: number): string {
  const frames = Math.round(seconds * 30)
  const film = Buffer.alloc(frames * W * H, 128)
  const at = (from: Uint8Array, w: number, x: number, y: number) => {
    const [ix, iy] = [Math.floor(x), Math.floor(y)]
    const [fx, fy, i] = [x - ix, y - iy, iy * w + ix]
    return (1 - fy) * ((1 - fx) * from[i]! + fx * from[i + 1]!) + fy * ((1 - fx) * from[i + w]! + fx * from[i + w + 1]!)
  }
  const r = dice(5)
  for (let f = 0; f < frames && !flat; f++) {
    const c = camera(f / 30)
    const [sin, cos] = [Math.sin(turn?.(f / 30) ?? 0), Math.cos(turn?.(f / 30) ?? 0)]
    const s = subject?.(f / 30)
    for (let y = 0, n = f * W * H; y < H; y++) for (let x = 0; x < W; x++, n++) {
      const [bx, by] = s ? [x - s.x - c.x, y - s.y - c.y] : [-1, -1]
      film[n] = bx >= 0 && by >= 0 && bx < BODY_W && by < BODY_H ? at(body, BODY_W + 2, bx, by) : at(world, WORLD_W, ...inWorld(x - c.x - W / 2, y - c.y - H / 2, sin, cos))
      if (noise || light !== 1) film[n] = Math.max(0, Math.min(255, film[n]! * light + (r() - 0.5) * noise))
    }
  }
  const file = path.join(dir, `${name}.mp4`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', '30', '-i', '-', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '18', file], { input: film })
  return file
}

/** The distance from the average of half a second, without the ends. A straight movement has none. */
function shake(points: ReadonlyArray<{ x: number; y: number }>): number {
  const off = points.slice(7, -7).map((p, i) => {
    const near = points.slice(i, i + 15)
    return (p.x - near.reduce((n, q) => n + q.x, 0) / 15) ** 2 + (p.y - near.reduce((n, q) => n + q.y, 0) / 15) ** 2
  })
  return Math.sqrt(off.reduce((a, b) => a + b, 0) / off.length)
}

let store: AssistantStore, actor: ActorHandle, editor: EditorAdapter, home: string
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'steady-'))
  const ids = seededGen()
  const p = blankProject(ids, 'reel')
  const item = mediaItemTemplate(MEDIA, 'Video', 10 * S, true)
  Object.assign(item.metadata, { video: { ...item.metadata.video, ...SIZE } })
  p.media_pool[MEDIA] = item
  store = new AssistantStore(path.join(home, 'assistant.db'))
  actor = createActor({ initial: p, idGen: ids })
  editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance: store })
})
afterEach(() => { store.close(); rmSync(home, { recursive: true, force: true }) })

let handle = 950_000
const values = (track: Animated<number>, times: readonly number[]) => {
  if (track.mode === 'Static') return times.map(() => track.value)
  loadTrack(++handle, track.value, track.extrapolate)
  return times.map(t => evalTrack(t, 0))
}
const lay = (shots: Array<Partial<CutShot>>, size: { width: number; height: number }) => editor.recut('Cut', { ...size, fade_out_us: 0, music: null, shots: shots.map(s => ({ keep: null, media_id: MEDIA, src_in_us: 0, length_us: 3 * S, ...s })) })
const layer = (i: number) => {
  const { id } = editor.getClips()[i]!
  return Object.values(actor.snapshot().compositions).flatMap(c => c.tracks.flatMap(t => t.layers)).find(l => l.id === id)!
}
const transform = (i: number) => (layer(i).params as unknown as { transform: { position: { x: Animated<number>; y: Animated<number> }; scale_x: Animated<number>; scale_y: Animated<number> } }).transform

/** The place of the picture on the canvas at each frame, from the keys on the timeline. */
function shown(shot: Partial<CutShot>, canvas: { width: number; height: number }) {
  lay([{ length_us: 1.5 * S }, shot], canvas)
  const times = Array.from({ length: Math.round((shot.length_us ?? 3 * S) * 30 / S) }, (_, i) => i * S / 30)
  const { position, scale_x, scale_y } = transform(1)
  expect(scale_x).toEqual(scale_y)
  const [scale] = values(scale_x, [0])
  const [x, y] = [values(position.x, times), values(position.y, times)]
  return { scale: scale!, times, places: times.map((_, i) => ({ x: x[i]!, y: y[i]! })) }
}
type Shown = ReturnType<typeof shown>
/** Where a fixed point of the scene is on the canvas. */
const scene = ({ scale, times, places }: Shown, way: Way, from_us = 0) => places.map((p, i) => {
  const c = way(Math.floor((from_us + times[i]!) * 30 / S + 1e-3) / 30)
  return { x: p.x + scale * c.x, y: p.y + scale * c.y }
})
function expectFull({ scale, places }: Shown, canvas: { width: number; height: number }) {
  for (const p of places) {
    expect(p.x - scale * W / 2).toBeLessThanOrEqual(0)
    expect(p.y - scale * H / 2).toBeLessThanOrEqual(0)
    expect(p.x + scale * W / 2).toBeGreaterThanOrEqual(canvas.width)
    expect(p.y + scale * H / 2).toBeGreaterThanOrEqual(canvas.height)
  }
  const cover = Math.max(canvas.width / W, canvas.height / H)
  expect(scale / cover).toBeLessThanOrEqual(MOST_ZOOM + 1e-6)
}
const measure = (file: string, start_us = 0, length_us = 3 * S) => measureCamera(file, SIZE, start_us, length_us, FPS, signal)

describe.skipIf(!hasFfmpeg)('the correction of the shake against the truth', { timeout: 60_000 }, () => {
  const correct = async (name: string, film: Scene, canvas = WIDE, start_us = 0): Promise<{ answer: Steadied; now: Shown; plain: Shown }> => {
    const answer = steadyShot(await measure(draw(name, film, start_us / S + 3.2), start_us), SIZE, canvas, {})
    const plain = shown({ src_in_us: start_us }, canvas)
    expect(editor.getClips()[1]!.src_in_us).toBe(start_us)
    return { answer, plain, now: shown({ src_in_us: start_us, ...(answer.steady ? { steady: answer.steady } : {}) }, canvas) }
  }

  it.each([['at the start of a file', 0], ['on a frame', S], ['between two frames', 1.375 * S]])('holds a shot from a hand still: %s', async (name, start_us) => {
    const { answer, now, plain } = await correct(`hand-${name.length}`, { camera: hand }, WIDE, start_us)
    expect(answer.work).toBe('shake')
    expect(shake(scene(now, hand, start_us))).toBeLessThan(0.35 * shake(scene(plain, hand, start_us)))
    expectFull(now, WIDE)
  })

  it('predicts the shake that stays', async () => {
    const { answer, now, plain } = await correct('prediction', { camera: hand })
    const real = shake(scene(now, hand)) / shake(scene(plain, hand))
    expect(Math.abs(answer.after / answer.before - real)).toBeLessThan(0.15)
  })

  describe('with a camera that turns', () => {
    const roll = (t: number) => wave(t, 2.3, 0.012) + wave(t, 4.7, 0.005, 1)
    /** The places of four points of the scene on the canvas, with the turn of the clip. */
    const points = (now: Shown, { camera, turn = () => 0 }: Scene) => {
      const { rotation_deg } = (layer(1).params as unknown as { transform: { rotation_deg: Animated<number> } }).transform
      const own = values(rotation_deg, now.times)
      return [[-300, -150], [300, -150], [-300, 150], [300, 150]].map(([px, py]) => now.places.map((p, i) => {
        const t = Math.floor(now.times[i]! * 30 / S + 1e-3) / 30
        const [a, b, c] = [turn(t), own[i]! * Math.PI / 180, camera(t)]
        const [x, y] = [px! * Math.cos(a) - py! * Math.sin(a) + c.x, px! * Math.sin(a) + py! * Math.cos(a) + c.y]
        return { x: p.x + now.scale * (x * Math.cos(b) - y * Math.sin(b)), y: p.y + now.scale * (x * Math.sin(b) + y * Math.cos(b)) }
      }))
    }
    /** Each corner of the canvas, in the picture, is inside the picture. */
    const expectNoEdge = (now: Shown, canvas: { width: number; height: number }) => {
      const { rotation_deg } = (layer(1).params as unknown as { transform: { rotation_deg: Animated<number> } }).transform
      const own = values(rotation_deg, now.times)
      now.places.forEach((p, i) => {
        const a = -own[i]! * Math.PI / 180
        for (const [cx, cy] of [[0, 0], [canvas.width, 0], [0, canvas.height], [canvas.width, canvas.height]]) {
          const [x, y] = [cx! - p.x, cy! - p.y]
          expect(Math.abs(x * Math.cos(a) - y * Math.sin(a))).toBeLessThanOrEqual(now.scale * W / 2 + 0.1)
          expect(Math.abs(x * Math.sin(a) + y * Math.cos(a))).toBeLessThanOrEqual(now.scale * H / 2 + 0.1)
        }
      })
    }
    const all = (now: Shown, film: Scene) => Math.sqrt(points(now, film).reduce((n, p) => n + shake(p) ** 2, 0) / 4)

    it.each([['the turn only', { camera: rest, turn: roll }, WIDE], ['a turn and a shift', { camera: hand, turn: roll }, WIDE], ['a turn in a vertical video', { camera: hand, turn: roll }, TALL], ['a turn in a pan', { camera: both(pan, hand), turn: roll }, WIDE]] as const)('corrects %s', async (name, film, canvas) => {
      const before = steadyShot(await measure(draw(`turn-${name.length}`, film, 3.2)), SIZE, canvas, {})
      const plain = all(shown({}, canvas), film)
      const now = shown({ steady: before.steady! }, canvas)
      expect(before.steady!.turn).toBeDefined()
      expect(all(now, film)).toBeLessThan(0.55 * plain)
      expectNoEdge(now, canvas)
    })

    it('keeps a slow turn that the person made', async () => {
      const film = { camera: rest, turn: (t: number) => 0.05 * t }
      expect(steadyShot(await measure(draw('slow-turn', film, 3.2)), SIZE, WIDE, {}).steady).toBeNull()
    })

    it('adds no turn for a camera that only shifts', async () => {
      expect(steadyShot(await measure(draw('no-turn', { camera: hand }, 3.2)), SIZE, WIDE, {}).steady!.turn).toBeUndefined()
    })
  })

  it.each([['sideways', { camera: (t: number) => ({ x: hand(t).x, y: 0 }) }], ['up and down', { camera: (t: number) => ({ x: 0, y: hand(t).y }) }], ['of a dark picture with noise', { camera: hand, light: 0.22, noise: 10 }], ['of a run', { camera: (t: number) => ({ x: wave(t, 1.4, 6), y: wave(t, 2.8, 14) }) }]] as const)('corrects a shake %s', async (name, film) => {
    const { answer, now, plain } = await correct(`shake-${name.length}`, film)
    expect(answer.steady).not.toBeNull()
    expect(shake(scene(now, film.camera))).toBeLessThan(0.5 * shake(scene(plain, film.camera)))
    expectFull(now, WIDE)
  })

  it('leaves a pan alone', async () => {
    expect((await correct('pan', { camera: pan })).answer).toMatchObject({ work: 'move', steady: null })
  })

  it('leaves a camera on a stand alone', async () => {
    expect((await correct('still', { camera: rest })).answer).toMatchObject({ work: 'still', steady: null })
  })

  it('takes the shake out of a pan and keeps the pan', async () => {
    const way = both(pan, hand)
    const { answer, now, plain } = await correct('shaky-pan', { camera: way })
    expect(answer.work).toBe('shaky_move')
    const [after, before] = [scene(now, way), scene(plain, way)]
    expect(shake(after)).toBeLessThan(0.35 * shake(before))
    const third = (v: typeof after, i: number) => v.slice(i * 30, (i + 1) * 30).reduce((n, p) => n + p.x, 0) / 30
    for (const i of [1, 2]) {
      const kept = (third(after, i) - third(after, i - 1)) / (third(before, i) - third(before, i - 1))
      expect(kept).toBeGreaterThan(0.8)
      expect(kept).toBeLessThan(1.2)
    }
    expectFull(now, WIDE)
  })

  it('does not take a subject that moves for a movement of the camera', async () => {
    const walk: Way = t => ({ x: 60 + 150 * t, y: 70 + wave(t, 2.5, 7) })
    expect((await correct('walk', { camera: rest, subject: walk })).answer).toMatchObject({ work: 'still', steady: null })
    const { answer, now, plain } = await correct('walk-hand', { camera: hand, subject: walk })
    expect(answer.steady).not.toBeNull()
    expect(shake(scene(now, hand))).toBeLessThan(0.4 * shake(scene(plain, hand)))
  })

  it('leaves a picture without texture alone', async () => {
    expect((await correct('flat', { camera: hand, flat: true })).answer).toMatchObject({ work: 'unsure', steady: null })
  })

  it('leaves a rapid movement alone', async () => {
    const { answer } = await correct('rapid', { camera: t => ({ x: wave(t, 1.2, 330), y: 0 }) })
    expect(['fast', 'unsure']).toContain(answer.work)
    expect(answer.steady).toBeNull()
  })

  it('needs no enlargement for a sideways shake when the crop has room there', async () => {
    const way: Way = t => ({ x: hand(t).x, y: 0 })
    const { answer, now, plain } = await correct('tall-sideways', { camera: way }, TALL)
    expect(answer.steady!.zoom).toBe(1)
    expect(shake(scene(now, way))).toBeLessThan(0.35 * shake(scene(plain, way)))
    expectFull(now, TALL)
  })

  it('corrects a horizontal shot in a vertical video, and never cuts more of the subject', async () => {
    const camera = await measure(draw('tall', { camera: hand }, 3.2))
    const box = (t: number) => ({ kind: 'person' as const, confidence: 0.9, x: 0.56 + 0.004 * hand(t).x / 4, y: 0.2, w: 0.2, h: 0.6 })
    const frames: SubjectFrame[] = Array.from({ length: 15 }, (_, i) => ({ t_us: i * S / 5, subjects: [box(i / 5)] }))
    const shot: CutShot = { keep: null, media_id: MEDIA, src_in_us: 0, length_us: 3 * S, focus: { x: 0.61, y: 0.5 }, kept: { subject: 1, faces: null, too_wide: null } }
    const { steady } = await holdShot(shot, SIZE, TALL, camera, async () => frames)
    const [now, plain] = [shown({ ...shot, steady: steady! }, TALL), shown(shot, TALL)]
    expect(shake(scene(now, hand))).toBeLessThan(0.5 * shake(scene(plain, hand)))
    expectFull(now, TALL)
    now.places.forEach((p, i) => {
      const b = box(now.times[i]! / S)
      const [from, to] = [b.x, b.x + b.w].map(x => p.x + (x - 0.5) * W * now.scale) as [number, number]
      expect((Math.min(1080, to) - Math.max(0, from)) / (to - from)).toBeGreaterThanOrEqual(0.9)
    })
  })

  it('shows less shake in a rendered file, without an empty edge', async () => {
    const file = draw('render', { camera: hand }, 3)
    const { steady } = steadyShot(await measure(file), SIZE, SIZE, {})
    const now = shown({ steady: steady! }, SIZE)
    const { position } = transform(1)
    const place = (track: Animated<number>, side: string) => track.mode === 'Static' ? `${track.value}-${side}/2`
      : `${track.value.slice(1).reduceRight((rest, k, i) => { const a = track.value[i]!; return `if(lt(t,${k.t_us / S}),${a.value}+${k.value - a.value}*(t-${a.t_us / S})/${(k.t_us - a.t_us) / S},${rest})` }, String(track.value.at(-1)!.value))}-${side}/2`
    const out = path.join(dir, 'rendered.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=white:s=${W}x${H}:r=30:d=3`, '-i', file, '-filter_complex',
      `[1]scale=${Math.round(W * now.scale)}:${Math.round(H * now.scale)}[p];[0][p]overlay=format=gbrp:x='${place(position.x, 'w')}':y='${place(position.y, 'h')}'`, '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '14', out])
    const [before, after] = [await measure(file), await measure(out)].map(c => steadyShot(c, SIZE, SIZE, {}).before) as [number, number]
    expect(after).toBeLessThan(0.4 * before)
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 })
    let brightest = 0
    for (let f = 0; f < raw.length; f += W * H) {
      for (let x = 0; x < W; x++) brightest = Math.max(brightest, raw[f + x]!, raw[f + (H - 1) * W + x]!)
      for (let y = 0; y < H; y++) brightest = Math.max(brightest, raw[f + y * W]!, raw[f + y * W + W - 1]!)
    }
    expect(brightest).toBeLessThan(245)
  })

  it('stops when the work stops', async () => {
    const abort = new AbortController()
    const running = measureCamera(draw('abort', { camera: hand }, 3), SIZE, 0, 3 * S, FPS, abort.signal)
    abort.abort()
    await expect(running).rejects.toThrow()
  })
})

describe('the way of the camera', () => {
  const path = (way: Way, turn: (t: number) => number = () => 0, sure = 1) => {
    const t = Array.from({ length: 90 }, (_, i) => i / 30)
    return { step_us: S / 30, x: t.map(v => way(v).x / W), y: t.map(v => way(v).y / H), turn: t.map(turn), sure }
  }

  it('uses the largest enlargement at most, also for a strong shake, and never shows an edge', () => {
    const wild = steadyShot(path(t => ({ x: wave(t, 1.6, 38), y: wave(t, 1.4, 22, 1) })), SIZE, WIDE, {})
    expect(wild.steady!.zoom).toBe(MOST_ZOOM)
    expectFull(shown({ steady: wild.steady! }, WIDE), WIDE)
  })

  it('adds the correction to a crop that follows a subject', () => {
    const crop = { focus: { x: 0.3, y: 0.5 }, path: { ease: 'linear' as const, keys: [{ t_us: 0, x: 0.3, y: 0.5 }, { t_us: 3 * S, x: 0.7, y: 0.5 }] } }
    const { steady } = steadyShot(path(hand), SIZE, TALL, crop)
    for (const t of [0, 0.7, 1.5, 2.2, 2.9]) expect(Math.abs(keyAt(steady!.x, t * S) - (0.3 + 0.4 * t / 3))).toBeLessThan(0.04)
  })

  it('does nothing when the measurement is not sure', () => {
    expect(steadyShot(path(hand, () => 0, 0.5), SIZE, WIDE, {})).toMatchObject({ work: 'unsure', steady: null })
  })

  it('needs few keys, and stays near the way', () => {
    const v = Array.from({ length: 90 }, (_, i) => wave(i / 30, 0.7, 20))
    const keys = fewKeys(v, S / 30, 1)
    expect(keys.length).toBeLessThan(v.length / 3)
    v.forEach((x, i) => expect(Math.abs(keyAt(keys, i * S / 30) - x)).toBeLessThanOrEqual(1.001))
  })

  it('measures on the frames of the timeline, with 30 in a second at most', () => {
    const rate = (num: number, den = 1) => { const r = motionRate({ num, den }); return r.num / r.den }
    expect([rate(24), rate(30), rate(60), rate(60_000, 1001)]).toEqual([24, 30, 30, 30_000 / 1001])
  })

  it('measures the same part of a file one time', async () => {
    let times = 0
    const camera = remembered(async () => { times++; return path(hand) })
    const item = mediaItemTemplate(MEDIA, 'Video', 10 * S, true)
    for (const start of [0, 0, S]) await camera(item, SIZE, start, S, FPS, signal)
    expect(times).toBe(2)
  })
})

describe('the correction on the timeline', () => {
  const steady = { zoom: 1.04, x: [{ t_us: 0, at: 0.49 }, { t_us: 1.02 * S, at: 0.51 }, { t_us: 3 * S, at: 0.5 }], y: [{ t_us: 0, at: 0.5 }] }

  it('is keys on the frames of the clip, and nothing else', () => {
    lay([{ steady }], WIDE)
    const { position, scale_x } = transform(0)
    expect(scale_x).toMatchObject({ mode: 'Static', value: 2 * 1.04 })
    expect(position.y).toEqual({ mode: 'Static', value: 540 })
    if (position.x.mode !== 'Keyframed') throw new Error('no keys')
    expect(position.x.value).toHaveLength(3)
    for (const k of position.x.value) {
      expect(k.t_us * 30 / S).toBeCloseTo(Math.round(k.t_us * 30 / S), 3)
      expect(k.t_us).toBeLessThan(3 * S)
    }
    expect(editor.getClips()[0]!.mine).toBe(true)
  })

  it('leaves a clip that the user edited', () => {
    lay([{ steady }, { src_in_us: 5 * S }], WIDE)
    const { id } = editor.getClips()[0]!
    expect(actor.mcpCall('update_layer_params', JSON.stringify({ layer_id: id, patch: { kind: 'VideoClip', opacity: 0.5 } })).ok).toBe(true)
    const before = transform(0)
    lay([{ keep: id, steady: { ...steady, zoom: 1.08 } }, { src_in_us: 5 * S }], WIDE)
    expect(transform(0)).toEqual(before)
  })
})
