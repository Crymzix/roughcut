import { execFile } from 'node:child_process'
import type { ClipTool, ClipToolAnswer, KeptReason, LoudnessAnswer } from '../../shared/clipTools'
import type { CutShot, EditorAdapter } from '../assistant/adapter'
import type { Point, SubjectFrame } from '../library/vision'
import type { ActorHandle } from '../state/actor'
import type { Animated, Composition, Layer, MediaItem, Project, VideoClipParams } from '../state/model'
import type { CameraPath } from './camera-motion'
import { planCrop, type Size } from './crop-path'
import { holdShot } from './framing'
import type { Fps } from './frames'
import { levelChange, TARGET_LUFS } from './review'
import { VCONF_HEADER_LEN } from '../audioFx/fxPaths'

export const LONGEST_CLIP_US = 120_000_000
const MOST_GAIN_DB = 24
const SAME_SHAPE = 0.02
const SAME_SCALE = 0.01

export interface Sound { file: string; start_us: number; length_us: number; /** Set for a cached sound of the app, which has no usual header. */ channels?: number }
export interface ClipToolDeps {
  actor(): Pick<ActorHandle, 'snapshot' | 'dispatch'>
  editor: Pick<EditorAdapter, 'frame'>
  camera(item: MediaItem, size: Size, start_us: number, length_us: number, fps: Fps, signal: AbortSignal): Promise<CameraPath>
  /** Null when this computer has no picture analysis. */
  subjects(media_id: string, start_us: number, length_us: number): Promise<SubjectFrame[] | null>
  focus(media_id: string, times_us: readonly number[]): Promise<Array<Point | null>>
  /** The sound with the effects of the layer, or null while the app still makes it. */
  heard(project: Project, layer: Layer): { file: string; channels?: number } | null
  loudness(sound: Sound, signal: AbortSignal): Promise<{ lufs: number | null; peak_db: number | null }>
}

type Clip = Layer & { params: VideoClipParams }
type Placed = 'fills' | 'new' | 'fits' | 'own' | 'path'

const find = (p: Project, id: string): { layer: Layer; home: Composition } | null => {
  for (const home of Object.values(p.compositions)) for (const t of home.tracks) for (const layer of t.layers) if (layer.id === id) return { layer, home }
  return null
}
const still = (a: Animated<number>): number | null => a.mode === 'Static' ? a.value : null

/** How the picture lies on the canvas. `new`: in its original size, where the timeline puts a new clip. */
function placed({ params: { transform: t } }: Clip, size: Size, canvas: Size): { how: Placed; focus: Point } {
  const middle = { x: 0.5, y: 0.5 }
  if (t.position.mode === 'Path') return { how: 'path', focus: middle }
  const [x, y, sx, sy] = [still(t.position.x), still(t.position.y), still(t.scale_x), still(t.scale_y)]
  if (x === null || y === null || sx === null || sy === null || still(t.rotation_deg) !== 0 || still(t.anchor_x) !== 0.5 || still(t.anchor_y) !== 0.5 || Math.abs(sx - sy) > SAME_SCALE * sx) return { how: 'own', focus: middle }
  const [wide, high] = [canvas.width / size.width, canvas.height / size.height]
  const near = (scale: number) => Math.abs(sx - scale) <= SAME_SCALE * scale
  const focus = { x: 0.5 - (x - canvas.width / 2) / (size.width * sx), y: 0.5 - (y - canvas.height / 2) / (size.height * sx) }
  const at = (px: number, py: number) => Math.abs(x - px) <= 1 && Math.abs(y - py) <= 1
  const inside = Math.abs(x - canvas.width / 2) <= Math.max(0, size.width * sx - canvas.width) / 2 + 1 && Math.abs(y - canvas.height / 2) <= Math.max(0, size.height * sx - canvas.height) / 2 + 1
  if (near(1) && at(size.width / 2, size.height / 2) && !(inside && near(Math.max(wide, high)))) return { how: 'new', focus: middle }
  if (!inside) return { how: 'own', focus: middle }
  if (near(Math.max(wide, high))) return { how: 'fills', focus }
  return { how: near(Math.min(wide, high)) && at(canvas.width / 2, canvas.height / 2) ? 'fits' : 'own', focus: middle }
}

const mirrored = (f: Pick<VideoClipParams, 'flip_h' | 'flip_v'>) => ({
  camera: (c: CameraPath): CameraPath => ({ ...c, x: f.flip_h ? c.x.map(v => -v) : c.x, y: f.flip_v ? c.y.map(v => -v) : c.y, turn: f.flip_h !== f.flip_v ? c.turn.map(v => -v) : c.turn }),
  frames: (all: SubjectFrame[]): SubjectFrame[] => all.map(a => ({ ...a, subjects: a.subjects.map(s => ({ ...s, x: f.flip_h ? 1 - s.x - s.w : s.x, y: f.flip_v ? 1 - s.y - s.h : s.y })) })),
  point: (p: Point): Point => ({ x: f.flip_h ? 1 - p.x : p.x, y: f.flip_v ? 1 - p.y : p.y }),
})

export class ClipTools {
  private work: AbortController | null = null
  constructor(private readonly deps: ClipToolDeps) {}

  stop(): void { this.work?.abort() }

  private async alone<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.stop()
    const work = this.work = new AbortController()
    try { return await run(work.signal) } finally { if (this.work === work) this.work = null }
  }

  /** `replace`: the user allowed the app to replace the place and the movement that the clip has. Then the app does both corrections, because the old ones go away. */
  frame(id: string, tool: ClipTool, replace: boolean): Promise<ClipToolAnswer> {
    return this.alone(async signal => {
      const project = this.deps.actor().snapshot()
      const found = find(project, id)
      if (found?.layer.params.kind !== 'VideoClip') return { kept: 'changed' }
      const clip = found.layer as Clip
      const { params } = clip
      const canvas = found.home
      const item = project.media_pool[params.media]
      const { width, height } = item?.metadata.video ?? {}
      if (!item || !width || !height) return { kept: 'changed' }
      const size = { width, height }
      const { how, focus } = placed(clip, size, canvas)
      if (how === 'path') return { kept: 'path' }
      if (params.crop) return { kept: 'cropped' }
      const shaped = Math.abs(width / height - canvas.width / canvas.height) > SAME_SHAPE
      if (tool === 'reframe' && !shaped && how === 'fills') return { kept: 'fits' }
      const length_us = clip.t_end_us - clip.t_start_us
      const source_us = params.src_out_us - params.src_in_us
      if (Math.max(length_us, source_us) > LONGEST_CLIP_US) return { kept: 'too_long' }
      const free = how === 'fills' || how === 'new' || (how === 'fits' && tool === 'reframe')
      if (!free && !replace) return { kept: 'own_place' }

      const rate = source_us / length_us
      const seen = mirrored(params)
      let looked: Promise<SubjectFrame[] | null> | undefined
      const look = () => looked ??= this.deps.subjects(params.media, params.src_in_us, source_us)
        .then(all => all && seen.frames(all.map(f => ({ ...f, t_us: Math.round((f.t_us - params.src_in_us) / rate) }))))
      const shot: CutShot = { keep: null, media_id: params.media, src_in_us: 0, length_us, ...(how === 'fills' ? { focus } : {}) }
      let refused: KeptReason | null = null
      if (shaped && (tool === 'reframe' || how !== 'fills')) {
        const crop = await this.crop(params, size, canvas, length_us, look, seen.point)
        if ('kept' in crop) { if (tool === 'reframe') return crop }
        else Object.assign(shot, crop.shot)
      }
      if (tool === 'steady' || how === 'own') {
        signal.throwIfAborted()
        const camera = await this.deps.camera(item, size, params.src_in_us, source_us, canvas.fps, signal)
        const { steady, work, before } = await holdShot(shot, size, canvas, { ...seen.camera(camera), step_us: camera.step_us / rate }, look)
        if (steady) shot.steady = steady
        else refused = work === 'unsure' ? 'not_sure' : work === 'fast' ? 'too_fast' : before > 0 && (work === 'shake' || work === 'shaky_move') ? 'no_gain' : 'steady_already'
      }
      signal.throwIfAborted()
      if (tool === 'steady' && refused) return { kept: refused }
      const now = find(this.deps.actor().snapshot(), id)
      if (now?.layer !== clip || now.home.width !== canvas.width || now.home.height !== canvas.height) return { kept: 'changed' }
      this.deps.editor.frame(id, shot)
      return { kept: null }
    })
  }

  private async crop(p: VideoClipParams, size: Size, canvas: Size, length_us: number, look: () => Promise<SubjectFrame[] | null>, seen: (at: Point) => Point): Promise<{ kept: KeptReason } | { shot: Pick<CutShot, 'focus' | 'path' | 'kept'> }> {
    const frames = await look()
    if (!frames) return { kept: 'no_pictures' }
    const plan = planCrop(frames, size, canvas, 0, length_us)
    if (plan) return { shot: plan }
    const points = (await this.deps.focus(p.media, [0.2, 0.5, 0.8].map(part => Math.round(p.src_in_us + (p.src_out_us - p.src_in_us) * part)))).flatMap(at => at ? [seen(at)] : [])
    if (!points.length) return { kept: 'no_subject' }
    const middle = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!
    return { shot: { focus: { x: middle(points.map(at => at.x)), y: middle(points.map(at => at.y)) } } }
  }

  /** Brings the loudest level of one sound to the usual level. The keys of a volume that changes keep their shape. */
  loudness(id: string): Promise<LoudnessAnswer> {
    return this.alone(async signal => {
      const project = this.deps.actor().snapshot()
      const layer = find(project, id)?.layer
      if (layer?.params.kind !== 'Audio') return { kept: 'changed' }
      const { params } = layer
      const sound = this.deps.heard(project, layer)
      if (!sound) return { kept: 'effect_pending' }
      const facts = await this.deps.loudness({ ...sound, start_us: params.src_in_us, length_us: params.src_out_us - params.src_in_us }, signal)
      if (facts.lufs === null) return { kept: 'silent' }
      const gain = levelChange(facts, 0, MOST_GAIN_DB)
      const track = params.gain_db
      const now = track.mode === 'Static' ? track.value : Math.max(...track.value.map(k => k.value))
      if (Math.abs(gain - now) < 0.05) return { kept: 'level_already' }
      if (find(this.deps.actor().snapshot(), id)?.layer !== layer) return { kept: 'changed' }
      const next: Animated<number> = track.mode === 'Static' ? { mode: 'Static', value: gain } : { ...track, value: track.value.map(k => ({ ...k, value: Math.max(-60, Math.min(MOST_GAIN_DB, k.value + gain - now)) })) }
      const answer = this.deps.actor().dispatch('update_layer_param_tracks', { layer: id, entries: [['gain_db', next]] })
      if (!answer.ok) throw new Error(JSON.stringify(answer.error))
      const to = facts.lufs + gain
      return { kept: null, from_lufs: facts.lufs + now, to_lufs: to, limited: to < TARGET_LUFS - 1.5 }
    })
  }
}

export function measureLoudness({ file, start_us, length_us, channels }: Sound, signal: AbortSignal): Promise<{ lufs: number | null; peak_db: number | null }> {
  const raw = channels ? ['-skip_initial_bytes', String(VCONF_HEADER_LEN), '-f', 'f32le', '-ar', '48000', '-ac', String(channels)] : []
  const from = `atrim=start=${(start_us / 1e6).toFixed(6)}:duration=${(length_us / 1e6).toFixed(6)}`
  const [before, cut] = channels ? [[], `${from},`] : [['-ss', (start_us / 1e6).toFixed(6), '-t', (length_us / 1e6).toFixed(6)], '']
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', ...raw, ...before, '-i', file, '-vn', '-af', `${cut}ebur128=peak=true:framelog=quiet`, '-f', 'null', '-'], { signal, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (error, _out, log) => {
      if (error) { reject(signal.aborted ? error : new Error(`The app could not measure the sound: ${log.trim().split('\n').at(-1) ?? error.message}`)); return }
      const last = (pattern: RegExp) => { const v = Number([...log.matchAll(pattern)].at(-1)?.[1]); return Number.isFinite(v) ? v : null }
      const lufs = last(/I:\s+(-?[\d.]+) LUFS/g)
      resolve({ lufs: lufs !== null && lufs > -69 ? lufs : null, peak_db: last(/Peak:\s+(-?[\d.]+) dBFS/g) })
    })
  })
}
