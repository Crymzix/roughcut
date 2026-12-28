import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  CREATION_CHANGED_EVENT, CREATION_STAGES, CreationOptions, LONGEST_VIDEO_S, PathInput, PathsInput, RefineInput, SHAPES, SHORTEST_VIDEO_S, VersionNameInput,
  type CreationJobView, type CreationNote, type CreationStage, type CreationState, type CreationVersion,
} from '../../shared/creation'
import type { CaptionLine, Cut, CutShot, EditOutcome, EditorAdapter } from '../assistant/adapter'
import type { VideoChange } from '../assistant/assistant'
import { reviewTimeline } from '../assistant/review'
import type { FootageLibrary } from '../library/library'
import type { MediaItem, Project } from '../state/model'
import { coverageOf, requirementsOf, type Requirement, type ShownPart } from './coverage'
import { editsBetween, nearestTo } from './edit-diff'
import { eventsOf } from './events'
import { freeName, mediaIn, nameFor } from './files'
import { captionLines } from './captions'
import { frameToUs, usToFrames } from './frames'
import { momentsOf, overlapUs, type Clip, type EditorialMoment } from './moments'
import { musicStart } from './music'
import { askedAfter, evidenceOf, learnedFrom, preferencesFor, type Asked, type Edits, type SOURCE_WEIGHT } from './preferences'
import { profileOf, typeOf, type ProjectProfile } from './profile'
import type { AppliedStyle, StyleFacts } from './reference'
import { levelChange, scoreOf, type PreviewFacts } from './review'
import { makeSequence, meritOf, replacementsFor, STYLES, WEIGHTS, type KeptClip, type Sequence } from './sequence'
import type { Signals } from './signals'
import { MAX_ATTEMPTS, type CreationJob, type CreationStore, type JobBody } from './store'
import { blueprintOf, sectionsFor, type Role } from './story'

const HASH = /^[0-9a-f]{64}$/
const POLL_MS = 250
const FADE_OUT_US = 600_000
const STILL_ZOOM = 1.06
const CLIP_LEVEL_DB = -23
const UNDER_MUSIC_DB = -14
const LIGHT_LIMITS = { low: 70, high: 175, most: 14 }
const PREVIEW_HEIGHT = 720
const TALL_PREVIEW_HEIGHT = 960
const BETTER_OPENING = 0.02
const USUAL_SHOT_US = 2_000_000
const MOST_REPAIR_PASSES = 2

/** An answer for the user. All other errors are faults of the app. */
export class CreationRefused extends Error {}
const FOR_THE_ASSISTANT: Record<string, string> = {
  busy: 'The app is still making a video. Try again later.', locked: 'A clip or a track is locked. Ask the user to unlock it.', no_video: 'The timeline is empty.', export: 'An export is running. Try again later.', no_usable: 'The footage has no usable moment.',
}
class Interrupted extends Error {}
/** The user edited the timeline while the app chose the shots, so the app chooses again around those edits. */
class ChooseAgain extends Error {}

export interface EngineDeps {
  store: CreationStore
  library: () => FootageLibrary | null
  editor: EditorAdapter
  /** The open project, or null on the start screen. */
  project: () => Project | null
  dir: () => string | null
  parentFolder: () => string
  createProject: (args: { parentFolder: string; name: string; width: number; height: number; fpsNum: number; fpsDen: number }) => Promise<{ dir: string }>
  setCanvas: (patch: { width: number; height: number; fps: { num: number; den: number } }) => void
  importFile: (file: string) => Promise<string>
  measure: (item: MediaItem, signal: AbortSignal) => Promise<Signals>
  /** Measures a video that the user likes. The file does not enter the project. */
  measureReference: (file: string, signal: AbortSignal) => Promise<StyleFacts>
  captured: (file: string, image: boolean) => Promise<number | null>
  sound: (item: MediaItem) => Promise<Float32Array>
  /** Writes the timeline as a small video. */
  render: (file: string, height: number, signal: AbortSignal, progress: (share: number) => void) => Promise<void>
  check: (file: string, signal: AbortSignal) => Promise<PreviewFacts>
  removeFile: (file: string) => Promise<void>
  exists: (file: string) => boolean
  previews: string
  /** True while the timeline cannot change, such as during an export. */
  locked: () => boolean
  send: (event: string, payload: unknown) => void
}

interface Material { clips: Clip[]; moments: EditorialMoment[]; events: ReturnType<typeof eventsOf>['events']; dated: boolean }

const skippedFiles = (files: readonly string[]) => files.map(file => ({ file, reason: 'The app cannot open this file type.' }))
const nameOf = (m: MediaItem | undefined) => m?.label ?? path.basename(m?.path_abs ?? '')
const rootOf = (p: Project) => p.compositions[p.root_id]!
const shapeOfCanvas = (w: number, h: number) => SHAPES[w === h ? 2 : w > h ? 1 : 0]
const seconds = (us: number) => Math.round(us / 100_000) / 10
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(new Interrupted()); return }
  const stop = () => { clearTimeout(timer); reject(new Interrupted()) }
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  signal.addEventListener('abort', stop, { once: true })
})

/** What a viewer sees and hears. The selection, the heights of tracks and similar settings do not count. */
export function timelineMark(p: Project): string {
  const body = Object.values(p.compositions).map(c => [c.width, c.height, c.transitions, c.tracks.filter(t => t.layers.length).map(t => [t.enabled, t.muted, t.solo, t.layers])])
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 32)
}
const previewHeight = (p: Project) => { const { width, height } = rootOf(p); return height > width ? Math.min(height, TALL_PREVIEW_HEIGHT) : Math.min(height, PREVIEW_HEIGHT) }
/** A change of one part, so the app does not choose all shots again. */
const keepsCut = ({ refine }: JobBody) => refine?.kind === 'opening' || refine?.kind === 'replace' || refine?.kind === 'captions'
const hasContent = (p: Project) => rootOf(p).tracks.some(t => t.layers.length)

export class CreationEngine {
  private active: { job: CreationJob; abort: AbortController; done: Promise<void> } | null = null
  private progress: { done: number; total: number } | null = null
  private closed = false
  private readonly stop = new AbortController()
  private lastEdit: EditOutcome | null = null

  constructor(private readonly deps: EngineDeps) {}

  state(): CreationState {
    const { store } = this.deps
    const project = this.deps.project()
    const id = project?.project_id ?? null
    const job = this.active?.job ?? (id ? store.jobOf(id) : null)
    const versions = id ? store.versions(id) : []
    const mark = project && timelineMark(project)
    const current = versions.find(v => v.info.fingerprint === mark)?.id ?? null
    const clips = project && !this.active ? this.deps.editor.getClips() : []
    const seen = new Set(versions.flatMap(v => v.kind === 'yours' ? [] : v.info.media))
    return {
      project_id: id, name: project?.metadata.name ?? null, dir: this.deps.dir(),
      job: job && this.view(job),
      versions: versions.map(({ info, ...v }): CreationVersion => ({
        id: v.id, name: v.name, number: v.number, kind: v.kind, made_at: v.made_at, favourite: v.favourite === 1,
        length_us: info.length_us, story: info.coverage ? { parts: info.coverage.required.length, missing: info.coverage.missing.length } : null, width: info.width, height: info.height, clips: info.clips, preview: info.preview && this.deps.exists(info.preview) ? info.preview : null, review: info.review, notes: info.notes, type: info.type,
      })),
      current, edited: !!project && versions.length > 0 && current === null && hasContent(project),
      new_media: project && versions.length ? this.pictures(project).filter(m => !seen.has(m.file_hash_blake3)).length : 0,
      notes: job?.state === 'ready' ? job.body.notes : [],
      options: this.optionsNow(versions, current),
      has_music: !!project && Object.values(project.media_pool).some(m => m.kind === 'Audio'),
      has_speech: clips.some(c => { const hash = project!.media_pool[c.media_id]?.file_hash_blake3; return !!hash && !!this.deps.library()?.notesOf(hash).speech.length }),
      shots: clips.map(c => ({ id: c.id, label: nameOf(project!.media_pool[c.media_id]), t_start_us: c.t_start_us, length_us: c.t_end_us - c.t_start_us, edited: !c.mine, locked: c.locked })),
      styled: this.latest(versions, current)?.info.options.style !== undefined,
      styles: store.styles().map(({ id, name, facts }) => ({ id, name, shots: facts.shots, shot_us: facts.shot_us, opening_us: facts.opening_us })),
      learning: { on: store.learning(), changes: store.evidence().length, facts: store.learning() ? learnedFrom(store.evidence(), Date.now()) : [] },
      unfinished: store.unfinished().filter(j => j.id !== job?.id && (j.project_id === null || j.project_id !== id)).map(j => this.view(j)),
    }
  }

  /** Make a new project from files and folders, and make a video from it. */
  async start(input: unknown): Promise<CreationState> {
    const paths = PathsInput.parse(input)
    const { files, pictures, unsupported } = await mediaIn(paths)
    if (!pictures) throw new CreationRefused('no_media')
    await this.interrupt()
    this.begin({ project_id: null, dir: null, body: this.newBody({ paths: files, name: nameFor(paths, files), skipped: skippedFiles(unsupported) }), stage: 'importing' })
    return this.state()
  }

  /** Add files to the open project, or use the new files in it, and make a new version. */
  async add(input: unknown): Promise<CreationState> {
    const project = this.needProject()
    this.refuseWhileBusy()
    const { files, pictures, unsupported } = Array.isArray(input) && input.length ? await mediaIn(PathsInput.parse(input)) : { files: [], pictures: 1, unsupported: [] }
    if (!files.length && !pictures) throw new CreationRefused('no_media')
    if (!files.length && !this.pictures(project).length) throw new CreationRefused('no_media')
    this.refuseLocked()
    this.begin({ project_id: project.project_id, dir: this.deps.dir(), stage: 'importing',
      body: this.newBody({ paths: files, name: project.metadata.name, options: this.state().options, asked: this.askedNow(), skipped: skippedFiles(unsupported) }) })
    return this.state()
  }

  refine(input: unknown, by_user = true): CreationState {
    const change = RefineInput.parse(input)
    const project = this.needProject()
    this.refuseWhileBusy()
    if (!hasContent(project)) throw new CreationRefused('no_video')
    if (change.kind === 'style' && change.id && !this.deps.store.styles().some(s => s.id === change.id)) throw new CreationRefused('no_style')
    if (change.kind !== 'opening' && change.kind !== 'replace' && change.kind !== 'captions') this.refuseLocked()
    const root = rootOf(project)
    const length = Math.max(0, ...root.tracks.flatMap(t => t.layers.map(l => l.t_end_us))) / 1e6
    const limit = (s: number) => Math.round(Math.min(LONGEST_VIDEO_S, Math.max(SHORTEST_VIDEO_S, s)) * 10) / 10
    const options = { ...this.state().options, length_s: limit(length), shape: shapeOfCanvas(root.width, root.height)! }
    const pace = (n: number) => Math.min(3, Math.max(-3, options.pace + n))
    if (change.kind === 'shorter') options.length_s = limit(length * 0.7)
    if (change.kind === 'longer') options.length_s = limit(length * 1.4)
    if (change.kind === 'faster') options.pace = pace(1)
    if (change.kind === 'calmer') options.pace = pace(-1)
    if (change.kind === 'people') options.people = true
    if (change.kind === 'variation') options.seed = (options.seed + 1) % 1_000_000
    if (change.kind === 'length') options.length_s = change.length_s
    if (change.kind === 'shape') options.shape = change.shape
    if (change.kind === 'music') options.music = change.on
    if (change.kind === 'captions') options.captions = change.on
    if (change.kind === 'style') { delete options.style; if (change.id) options.style = { id: change.id, intensity: change.intensity } }
    this.begin({ project_id: project.project_id, dir: this.deps.dir(), stage: 'importing', body: this.newBody({ paths: [], name: project.metadata.name, options, refine: change, asked: askedAfter(this.askedNow(), change, by_user, randomUUID()) }) })
    return this.state()
  }

  /** The same as `refine`, for the assistant, which waits for the result. */
  async changeFor(input: unknown, signal: AbortSignal): Promise<VideoChange> {
    signal.throwIfAborted()
    this.lastEdit = null
    try { this.refine(input, false) } catch (e) { throw e instanceof CreationRefused ? new CreationRefused(FOR_THE_ASSISTANT[e.message] ?? e.message) : e }
    const { job } = this.active!
    const stop = () => { void this.cancel(job.id) }
    signal.addEventListener('abort', stop, { once: true })
    try { await this.settled() } finally { signal.removeEventListener('abort', stop) }
    signal.throwIfAborted()
    if (job.state !== 'ready') throw new CreationRefused(job.error ?? 'The work stopped before the end.')
    const { review } = job.body
    return { edit: this.lastEdit, no_shot: job.body.notes.find(n => n.code === 'no_better_shot' || n.code === 'no_long_shot') ?? null, length_s: Math.max(0, ...this.state().shots.map(s => s.t_start_us + s.length_us)) / 1e6, faults: review?.issues.map(i => i.code) ?? [] }
  }

  async pause(): Promise<CreationState> { return this.end('paused') }
  async cancel(id?: string): Promise<CreationState> { return this.end('cancelled', id) }

  /** Make the small video of the timeline as it is now. An edited timeline becomes a version first. */
  async preview(): Promise<CreationState> {
    const project = this.needProject()
    this.refuseWhileBusy()
    if (!hasContent(project)) throw new CreationRefused('no_video')
    this.saveYours(project)
    const mark = timelineMark(project)
    const version = this.deps.store.versions(project.project_id).find(v => v.info.fingerprint === mark)!
    const file = path.join(this.deps.previews, `${randomUUID()}.mp4`)
    await this.deps.render(file, previewHeight(project), new AbortController().signal, () => {})
    this.deps.store.setInfo(project.project_id, version.id, { ...version.info, preview: file })
    this.changed()
    return this.state()
  }

  /** Continue a job of the open project, or one that has no project yet. */
  resume(id?: string): CreationState {
    if (this.active) return this.state()
    const project = this.deps.project()
    const job = id ? this.deps.store.job(id) : project && this.deps.store.jobOf(project.project_id)
    if (!job || !['paused', 'failed', 'running'].includes(job.state) || job.project_id !== (project?.project_id ?? null)) throw new CreationRefused('no_job')
    Object.assign(job, { state: 'running', attempts: 0, error: null })
    this.run(job)
    return this.state()
  }

  /** The user opened a project: continue a job that a crash or a quit stopped. */
  opened(): void {
    const project = this.deps.project()
    if (this.closed || !project || this.active) return
    const job = this.deps.store.jobOf(project.project_id)
    if (job?.state === 'running') this.run(job)
    else this.changed()
  }

  /** The user leaves the project. The job stays saved at its stage. */
  leaving(): void {
    if (this.active?.job.project_id) this.active.abort.abort()
  }

  async restore(id: string): Promise<CreationState> {
    const project = this.needProject()
    this.refuseWhileBusy()
    const cutting = this.deps.store.cutting(project.project_id, id)
    if (!cutting) throw new CreationRefused('no_version')
    this.saveYours(project)
    this.deps.editor.restore('Open a saved version', cutting)
    this.changed()
    return this.state()
  }

  /** Save the timeline as it is now, for example after manual edits. */
  save(name?: string): CreationState {
    const project = this.needProject()
    if (!hasContent(project)) throw new CreationRefused('no_video')
    this.learn(this.keep(project, 'yours', { name: name === undefined ? null : VersionNameInput.parse(name) }), 'save')
    this.changed()
    return this.state()
  }

  /** Copy a version. A change of one of them does not change the other. */
  duplicate(id: string): CreationState {
    const { project_id } = this.needProject()
    const { store } = this.deps
    const from = store.versions(project_id).find(v => v.id === id)
    const cutting = store.cutting(project_id, id)
    if (!from || !cutting) throw new CreationRefused('no_version')
    store.addVersion({ id: randomUUID(), project_id, name: from.name, kind: from.kind, info: from.info, cutting })
    this.changed()
    return this.state()
  }

  rename(id: string, name: string): CreationState {
    this.deps.store.rename(this.needProject().project_id, id, VersionNameInput.parse(name))
    this.changed()
    return this.state()
  }

  favourite(id: string, on: boolean): CreationState {
    const project = this.needProject().project_id
    this.deps.store.setFavourite(project, id, on === true)
    if (on) this.learn(id, 'favourite')
    else this.deps.store.dropFavourite(id)
    this.changed()
    return this.state()
  }

  /** An export says that the user likes this version. */
  exported(): void {
    const project = this.deps.project()
    if (!project || this.active || !this.deps.store.versions(project.project_id).length) return
    this.saveYours(project)
    const { current } = this.state()
    if (current) this.learn(current, 'export')
    this.changed()
  }

  async addStyle(input: unknown): Promise<CreationState> {
    const file = PathInput.parse(input)
    const facts = await this.deps.measureReference(file, this.stop.signal)
    if (this.closed) throw new Interrupted()
    this.deps.store.addStyle({ id: randomUUID(), name: path.parse(file).name.trim().slice(0, 80) || 'Style', facts })
    this.changed()
    return this.state()
  }
  renameStyle(id: string, name: unknown): CreationState { this.deps.store.renameStyle(id, VersionNameInput.parse(name)); this.changed(); return this.state() }
  /** The versions that used this style stay. The next cut is automatic. */
  deleteStyle(id: string): CreationState { this.deps.store.deleteStyle(id); this.changed(); return this.state() }

  setLearning(on: boolean): CreationState { this.deps.store.setLearning(on); this.changed(); return this.state() }
  forgetLearned(): CreationState { this.deps.store.forgetEvidence(); this.changed(); return this.state() }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.stop.abort()
    this.active?.abort.abort()
    this.deps.store.close()
  }

  settled(): Promise<void> { return this.active?.done ?? Promise.resolve() }

  private learn(id: string, source: keyof typeof SOURCE_WEIGHT): void {
    const { store } = this.deps
    if (!store.learning()) return
    const versions = store.versions(this.needProject().project_id)
    const version = versions.find(v => v.id === id)
    if (version) store.addEvidence(evidenceOf(version, versions, source, Date.now()))
  }

  /** The changes of the user since the app version below them. */
  private editsNow(project: Project): Edits | undefined {
    const { store, editor } = this.deps
    const after = { compositions: project.compositions, root_id: project.root_id }
    const made = store.versions(project.project_id).filter(v => v.kind !== 'yours').map(v => ({ id: v.id, cutting: store.cutting(project.project_id, v.id)! }))
    const base = nearestTo(after, made)
    if (!base) return undefined
    let moments: EditorialMoment[] | undefined
    const changes = editsBetween(base.cutting, after, editor.getEdited(), (media_id, at_us) => {
      if (!this.deps.library()) return null
      moments ??= this.material().moments
      const m = moments.find(o => o.media_id === media_id && (o.still || (at_us >= o.room.start_us && at_us <= o.room.end_us)))
      return m ? { people: m.faces > 0, motion: m.scores.motion } : null
    })
    return { about: base.id, changes }
  }

  private styleFor({ style }: CreationOptions): AppliedStyle | null {
    const saved = style && this.deps.store.styles().find(s => s.id === style.id)
    return saved ? { facts: saved.facts, intensity: style.intensity } : null
  }

  private needProject(): Project {
    const project = this.deps.project()
    if (!project) throw new CreationRefused('no_project')
    return project
  }
  private refuseWhileBusy(): void {
    if (this.active) throw new CreationRefused('busy')
    if (this.deps.locked()) throw new CreationRefused('export')
  }
  private refuseLocked(): void {
    if (this.deps.editor.getClips().some(c => c.locked)) throw new CreationRefused('locked')
  }

  private pictures(p: Project): MediaItem[] {
    return Object.values(p.media_pool).filter(m => (m.kind === 'Video' || m.kind === 'Image') && HASH.test(m.file_hash_blake3))
  }

  /** The parts of the timeline by content, for the story. */
  private shown(clips: ReadonlyArray<Pick<ReturnType<EditorAdapter['getClips']>[number], 'media_id' | 'src_in_us' | 't_start_us' | 't_end_us'>>): ShownPart[] {
    const { media_pool } = this.needProject()
    return clips.map(c => ({ hash: media_pool[c.media_id]?.file_hash_blake3 ?? '', start_us: c.src_in_us, end_us: c.src_in_us + c.t_end_us - c.t_start_us }))
  }
  private covers(story: readonly Requirement[], clips: Parameters<CreationEngine['shown']>[0]) {
    return coverageOf(story, this.shown(clips), new Set(Object.values(this.needProject().media_pool).map(m => m.file_hash_blake3)))
  }

  private storyNow(project: string): Requirement[] {
    const versions = this.deps.store.versions(project)
    const mark = timelineMark(this.needProject())
    return (versions.find(v => v.info.fingerprint === mark && v.info.story) ?? versions.find(v => v.info.story))?.info.story ?? []
  }

  private optionsNow(versions: ReturnType<CreationStore['versions']>, current: string | null): CreationOptions {
    const { style, ...options } = CreationOptions.parse(this.latest(versions, current)?.info.options ?? {})
    return style && this.deps.store.styles().some(s => s.id === style.id) ? { ...options, style } : options
  }
  private latest(versions: ReturnType<CreationStore['versions']>, current: string | null) {
    return versions.find(v => v.id === current) ?? versions.find(v => v.kind !== 'yours')
  }
  private askedNow(): Asked {
    const project = this.needProject()
    const versions = this.deps.store.versions(project.project_id)
    const mark = timelineMark(project)
    return this.latest(versions, versions.find(v => v.info.fingerprint === mark)?.id ?? null)?.info.asked ?? {}
  }

  private newBody(more: Partial<JobBody> & Pick<JobBody, 'paths' | 'name'>): JobBody {
    return { refine: null, options: CreationOptions.parse({}), imported: {}, skipped: [], profile: null, cut: null, swap: null, captions: null, notes: [], story: null, laid: null, base: null, version_id: null, preview: null, review: null, media: [], took_ms: {}, ...more }
  }

  private view(job: CreationJob): CreationJobView {
    return { id: job.id, state: job.state === 'running' && this.active?.job.id !== job.id ? 'paused' : job.state, stage: job.stage, error: job.error, skipped: job.body.skipped, dir: job.dir,
      progress: this.active?.job.id === job.id ? this.progress : null }
  }

  private begin(job: Pick<CreationJob, 'project_id' | 'dir' | 'stage' | 'body'>): void {
    const old = job.project_id && this.deps.store.jobOf(job.project_id)
    if (old && (old.state === 'failed' || old.state === 'paused' || old.state === 'running')) this.deps.store.saveJob({ ...old, state: 'cancelled' })
    const id = randomUUID()
    this.deps.store.addJob({ id, ...job })
    this.run(this.deps.store.job(id)!)
  }

  /** A crash can lose the last changes of the project file, so the job goes back to the first stage whose result is gone. */
  private matchProject(job: CreationJob): void {
    const project = this.deps.project()
    if (!project || job.project_id !== project.project_id) return
    const { body } = job
    const at = CREATION_STAGES.indexOf(job.stage)
    const lost = Object.entries(body.imported).filter(([, id]) => !project.media_pool[id])
    for (const [file] of lost) delete body.imported[file]
    if (lost.length) Object.assign(job, { stage: 'importing' })
    else if (at > CREATION_STAGES.indexOf('building') && !hasContent(project)) Object.assign(job, { stage: 'profiling' })
    else if (at > CREATION_STAGES.indexOf('building') && body.laid !== body.base && timelineMark(project) === body.base) Object.assign(job, { stage: 'building' })
    if (CREATION_STAGES.indexOf(job.stage) < at) Object.assign(body, { laid: null, notes: job.stage === 'building' ? body.notes : [] })
  }

  private run(job: CreationJob): void {
    this.matchProject(job)
    const abort = new AbortController()
    this.progress = null
    const active = { job, abort, done: Promise.resolve() }
    this.active = active
    active.done = this.work(job, abort.signal).catch(e => { console.error('[creation] the job stopped', e) }).finally(() => {
      if (this.active === active) this.active = null
      this.progress = null
      this.changed()
    })
    this.changed()
  }

  private async interrupt(): Promise<void> {
    const active = this.active
    if (!active) return
    active.abort.abort()
    await active.done
  }

  private async end(state: 'paused' | 'cancelled', asked?: string): Promise<CreationState> {
    const project = this.deps.project()
    const id = asked ?? this.active?.job.id ?? (project && this.deps.store.jobOf(project.project_id)?.id)
    if (!asked || asked === this.active?.job.id) await this.interrupt()
    const job = id && this.deps.store.job(id)
    if (job && (job.state === 'running' || job.state === 'paused' || job.state === 'failed')) this.deps.store.saveJob({ ...job, state })
    this.changed()
    return this.state()
  }

  private record(job: CreationJob): void { if (!this.closed) this.deps.store.saveJob(job) }
  private changed(): void { if (!this.closed) this.deps.send(CREATION_CHANGED_EVENT, this.state()) }
  private count(done: number, total: number): void {
    if (this.progress?.done === done && this.progress.total === total) return
    this.progress = { done, total }
    this.changed()
  }

  private async work(job: CreationJob, signal: AbortSignal): Promise<void> {
    const steps: Record<CreationStage, () => Promise<void>> = {
      importing: () => this.importing(job, signal), analyzing: () => this.analyzing(job, signal), profiling: () => this.profiling(job, signal),
      selecting: () => this.selecting(job, signal), building: () => this.building(job, signal), rendering: () => this.rendering(job, signal),
      reviewing: () => this.reviewing(job, signal), finishing: () => this.finishing(job),
    }
    while (job.state === 'running') {
      const { stage } = job
      job.attempts++
      this.record(job)
      const began = performance.now()
      try {
        if (job.attempts > MAX_ATTEMPTS) throw new CreationRefused(`The app stopped ${MAX_ATTEMPTS} times at this step.`)
        if (job.project_id && this.deps.project()?.project_id !== job.project_id) throw new Interrupted()
        await steps[stage]()
        if (signal.aborted) throw new Interrupted()
      } catch (e) {
        if (this.closed) return
        if (e instanceof ChooseAgain) {
          Object.assign(job, { stage: 'profiling', attempts: 0 })
          Object.assign(job.body, { base: timelineMark(this.needProject()), notes: [], cut: null, swap: null, captions: null })
          this.record(job)
          this.changed()
          continue
        }
        if (e instanceof Interrupted || signal.aborted) { job.attempts = 0; this.record(job); return }
        Object.assign(job, { state: 'failed', error: e instanceof Error ? e.message : String(e) })
        this.record(job)
        return
      }
      job.body.took_ms[stage] = Math.round((job.body.took_ms[stage] ?? 0) + performance.now() - began)
      const next = CREATION_STAGES[CREATION_STAGES.indexOf(stage) + 1]
      job.attempts = 0
      // `selecting` can find nothing better, and then no later stage has work.
      if (next && job.state === 'running') job.stage = next
      else if (job.state === 'running') job.state = 'ready'
      this.progress = null
      this.record(job)
      this.changed()
    }
  }

  private async importing(job: CreationJob, signal: AbortSignal): Promise<void> {
    const { body } = job
    if (!job.project_id) {
      const parentFolder = this.deps.parentFolder()
      const name = await freeName(parentFolder, body.name)
      if (signal.aborted) throw new Interrupted()
      const { dir } = await this.deps.createProject({ parentFolder, name, width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 })
      job.dir = dir
      job.project_id = this.deps.project()!.project_id
      this.record(job)
      this.changed()
    }
    const known = () => body.paths.filter(p => body.imported[p] || body.skipped.some(s => s.file === p)).length
    for (const file of body.paths) {
      if (body.imported[file] || body.skipped.some(s => s.file === file)) continue
      while (this.deps.locked()) await wait(POLL_MS, signal)
      if (signal.aborted) throw new Interrupted()
      this.count(known(), body.paths.length)
      try { body.imported[file] = await this.deps.importFile(file) } catch (e) {
        if (signal.aborted) throw new Interrupted()
        body.skipped.push({ file, reason: e instanceof Error ? e.message : String(e) })
      }
      this.record(job)
    }
    const items = () => Object.values(this.needProject().media_pool).filter(m => m.kind === 'Video' || m.kind === 'Image')
    for (let i = 0; i < 480 && items().some(m => !HASH.test(m.file_hash_blake3)); i++) await wait(POLL_MS, signal)
    if (!this.pictures(this.needProject()).length) throw new CreationRefused(body.skipped[0] ? `No file could be opened. ${path.basename(body.skipped[0].file)}: ${body.skipped[0].reason}` : 'no_media')
    body.media = this.pictures(this.needProject()).map(m => m.file_hash_blake3)
    body.base = timelineMark(this.needProject())
  }

  private async analyzing(job: CreationJob, signal: AbortSignal): Promise<void> {
    const library = this.deps.library()
    if (!library) throw new Error('The footage library cannot open.')
    const { store } = this.deps
    library.analyze(['speech'])
    const items = this.pictures(this.needProject())
    const todo = items.filter(m => m.kind === 'Video' && !store.signals(m.file_hash_blake3))
    let measured = 0
    const show = () => { const p = library.progress(['speech']); this.count(p.done + measured, p.total + todo.length) }
    const measure = async () => {
      for (const item of items) {
        const hash = item.file_hash_blake3
        if (signal.aborted) throw new Interrupted()
        if (store.captured(hash) === undefined) store.setCaptured(hash, await this.deps.captured(this.original(job, item), item.kind === 'Image'))
        if (!todo.includes(item)) continue
        const now = this.needProject().media_pool[item.id] ?? item
        try { store.setSignals(hash, await this.deps.measure(now, signal)) } catch (e) {
          if (signal.aborted) throw new Interrupted()
          console.warn('[creation] a file has no measurement', e)
        }
        measured++
        show()
      }
    }
    const analyze = async () => {
      for (;;) {
        const { done, total } = library.progress(['speech'])
        show()
        if (done >= total) return
        await wait(POLL_MS, signal)
        library.resume()
      }
    }
    await Promise.all([measure(), analyze()])
    for (const [hash, reason] of library.failures()) {
      const item = items.find(m => m.file_hash_blake3 === hash)
      if (item && !job.body.skipped.some(s => s.file === item.path_abs)) job.body.skipped.push({ file: item.path_abs, reason })
    }
  }

  /** The file that the user gave, which can hold a date that the copy in the project lost. */
  private original(job: CreationJob, item: MediaItem): string {
    return Object.entries(job.body.imported).find(([, id]) => id === item.id)?.[0] ?? item.path_abs
  }

  private material(): Material {
    const library = this.deps.library()!
    const clips = this.pictures(this.needProject()).map((m): Clip => {
      const notes = library.notesOf(m.file_hash_blake3)
      return {
        media_id: m.id, hash: m.file_hash_blake3, label: m.label ?? path.basename(m.path_abs), still: m.kind === 'Image',
        width: m.metadata.video?.width ?? 0, height: m.metadata.video?.height ?? 0, length_us: m.metadata.duration_us ?? 0,
        captured_ms: this.deps.store.captured(m.file_hash_blake3) ?? null, segments: library.segments(m.id), signals: this.deps.store.signals(m.file_hash_blake3), speech: notes.speech,
        opinions: notes.moments.flatMap(o => o.shows ? [{ start_us: o.start_us, end_us: o.end_us, opening: o.shows.opening / 10, ending: o.shows.ending / 10 }] : []),
      }
    })
    let moments = momentsOf(clips)
    if (!moments.some(m => m.usable)) moments = moments.map(m => ({ ...m, usable: !m.flags.some(f => f.code === 'black' || f.code === 'too_short') }))
    return { clips, moments, ...eventsOf(moments) }
  }

  private async profiling(job: CreationJob, _signal: AbortSignal): Promise<void> {
    const { body } = job
    if (keepsCut(body)) return
    const project = this.needProject()
    const { moments, events, dated } = this.material()
    if (!moments.some(m => m.usable)) throw new CreationRefused('no_usable')
    const filled = hasContent(project)
    const root = rootOf(project)
    const rates = this.pictures(project).flatMap(m => m.metadata.video?.fps_num && m.kind === 'Video' ? [m.metadata.video.fps_num / (m.metadata.video.fps_den ?? 1)] : [])
    const usable = moments.filter(m => m.usable)
    // The options of this project already hold its own changes, so its evidence would count two times.
    const preferences = this.deps.store.learning() ? preferencesFor(this.deps.store.evidence().filter(e => e.project !== project.project_id), typeOf(usable).type, Date.now()) : undefined
    if (preferences && !filled && !body.refine && !this.deps.store.versions(project.project_id).length) {
      body.options = { ...body.options, captions: body.options.captions || preferences.captions, ...(preferences.shape && !body.options.shape ? { shape: preferences.shape } : {}) }
    }
    const options = filled && !body.options.shape ? { ...body.options, shape: shapeOfCanvas(root.width, root.height)! } : body.options
    const profile = profileOf({ moments, events, dated, rates, options, style: this.styleFor(options), ...(preferences ? { preferences } : {}) })
    if (filled) {
      profile.fps = root.fps
      if (profile.shape === shapeOfCanvas(root.width, root.height)) Object.assign(profile, { width: root.width, height: root.height })
    } else if (root.width !== profile.width || root.height !== profile.height || root.fps.num !== profile.fps.num || root.fps.den !== profile.fps.den) {
      try { this.deps.setCanvas({ width: profile.width, height: profile.height, fps: profile.fps }) } catch {
        // The frame rate is locked after the first clip, also when the timeline is empty again.
        profile.fps = root.fps
        this.deps.setCanvas({ width: profile.width, height: profile.height, fps: root.fps })
      }
      body.base = timelineMark(this.needProject())
    }
    body.profile = profile
    if (!dated && events.length > 2) body.notes.push({ code: 'no_capture_dates', value: 0 })
    if (body.skipped.length) body.notes.push({ code: 'skipped_files', value: body.skipped.length })
  }

  private kept(moments: readonly EditorialMoment[], clips: readonly Clip[], fps: ProjectProfile['fps']): KeptClip[] {
    const timeline = this.deps.editor.getClips()
    return timeline.filter(c => !c.mine).map(c => {
      const start = usToFrames(c.t_start_us, fps)
      const gap = Math.max(0, start - usToFrames(timeline[timeline.indexOf(c) - 1]?.t_end_us ?? 0, fps))
      const span = { start_us: c.src_in_us, end_us: c.src_in_us + c.t_end_us - c.t_start_us }
      const same = moments.filter(m => m.media_id === c.media_id)
      const moment = same.reduce<EditorialMoment | undefined>((a, b) => !a || overlapUs(b.room, span) > overlapUs(a.room, span) ? b : a, undefined)
      return { layer: c.id, src_in_us: c.src_in_us, frames: usToFrames(c.t_end_us, fps) - start, start, ...(c.placed ? { pin: { start, gap } } : {}), moment: moment ?? unknownMoment(c.media_id, span, clips) }
    })
  }

  private async selecting(job: CreationJob, signal: AbortSignal): Promise<void> {
    const { body } = job
    if (body.refine?.kind === 'captions') {
      body.captions = body.refine.on ? this.deps.editor.getClips().flatMap(c => this.linesIn(c.media_id, c.src_in_us, c.t_end_us - c.t_start_us).map(l => ({ text: l.text, start_us: c.t_start_us + l.start_us, end_us: c.t_start_us + l.end_us }))) : []
      return
    }
    const material = this.material()
    if (keepsCut(body)) { await this.selectSwap(job, material, signal); return }
    const profile = body.profile!
    const { moments, events } = material
    const kept = this.kept(moments, material.clips, profile.fps)
    if (kept.length) body.notes.push({ code: 'kept_clips', value: kept.length })
    const music = body.options.music ? await this.chooseMusic(profile.target_us) : null
    const files = new Set(moments.filter(m => m.usable).map(m => m.media_id)).size
    const rated = STYLES.map(style => {
      const sequence = makeSequence({ moments, events, profile, style, seed: body.options.seed, people: body.options.people, kept, ...(music ? { beats_us: music.beats_us } : {}), blueprint: n => blueprintOf(profile, events, n) })
      return { sequence, score: scoreOf(sequence, files, []) }
    }).sort((a, b) => b.score - a.score)
    const best = rated[body.options.seed % rated.length]!.sequence
    if (!best.shots.length) throw new CreationRefused('no_usable')
    if (Math.abs(best.frames - best.target) >= 1) body.notes.push({ code: 'length_short', value: seconds(frameToUs(best.frames - best.target, profile.fps)) })
    body.story = requirementsOf(best.coverage, events)
    body.cut = await this.cutOf(best, profile, music, body.options.captions, signal)
  }

  private async chooseMusic(video_us: number) {
    const library = this.deps.library()!
    const items = library.music().filter(m => (m.metadata.duration_us ?? 0) > 3_000_000)
      .sort((a, b) => Math.min(b.metadata.duration_us!, video_us) - Math.min(a.metadata.duration_us!, video_us))
    for (const item of items.slice(0, 5)) {
      try {
        const { beats_us } = await library.beats(item.id)
        const length_us = item.metadata.duration_us!
        const src_in_us = musicStart(await this.deps.sound(item), beats_us, length_us, video_us)
        return { media_id: item.id, length_us, src_in_us, beats_us: beats_us.map(b => b - src_in_us).filter(b => b > 0) }
      } catch (e) { console.warn('[creation] this music cannot be read', e) }
    }
    return null
  }

  /** What a person says in a part of a file. A phrase has no word times, so a cut phrase gives its words by their share of the time. */
  private linesIn(media_id: string, src_in_us: number, length_us: number): CaptionLine[] {
    const item = this.needProject().media_pool[media_id]
    if (item?.kind !== 'Video') return []
    return captionLines(this.deps.library()!.notesOf(item.file_hash_blake3).speech, src_in_us, length_us)
  }

  private async cutOf(sequence: Sequence, profile: ProjectProfile, music: Awaited<ReturnType<CreationEngine['chooseMusic']>>, captions: boolean, signal: AbortSignal): Promise<Cut> {
    const shots: CutShot[] = []
    const duck: NonNullable<Cut['music']>['duck'] = []
    let frame = 0
    for (const s of sequence.shots) {
      if (signal.aborted) throw new Interrupted()
      this.count(shots.length, sequence.shots.length)
      frame = s.start ?? frame
      const start_us = frameToUs(frame, profile.fps)
      frame += s.frames
      const length_us = frameToUs(frame, profile.fps) - start_us
      const talks = s.moment.speech.some(p => overlapUs(p, { start_us: s.src_in_us, end_us: s.src_in_us + length_us }) > 300_000)
      if (music && talks) duck.push({ start_us, end_us: start_us + length_us })
      shots.push({ ...await this.shotOf(s.moment, s.src_in_us, length_us, profile, !!music && !talks, s.keep, captions), ...(s.start === undefined ? {} : { start_us }) })
    }
    return { width: profile.width, height: profile.height, shots, fade_out_us: FADE_OUT_US,
      music: music && { media_id: music.media_id, length_us: music.length_us, src_in_us: music.src_in_us, gain_db: -4 + (profile.music_db ?? 0), duck } }
  }

  private async shotOf(m: EditorialMoment, src_in_us: number, length_us: number, canvas: { width: number; height: number }, underMusic: boolean, keep: string | null, captions: boolean): Promise<CutShot> {
    const shot: CutShot = { keep, media_id: m.media_id, src_in_us: m.still ? 0 : src_in_us, length_us }
    if (captions) shot.captions = this.linesIn(m.media_id, shot.src_in_us, length_us)
    if (keep) return shot
    if (m.width && m.height && Math.abs(m.width / m.height - canvas.width / canvas.height) > 0.02) {
      const times = m.still ? [0] : [0.2, 0.5, 0.8].map(part => Math.round(src_in_us + length_us * part))
      const points = (await this.deps.library()!.focus(m.media_id, times).catch(() => [])).flatMap(p => p ? [p] : [])
      const middle = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!
      if (points.length) shot.focus = { x: middle(points.map(p => p.x)), y: middle(points.map(p => p.y)) }
    }
    if (m.still) shot.zoom = STILL_ZOOM
    if (m.light !== null && !m.still) {
      const off = m.light < LIGHT_LIMITS.low ? LIGHT_LIMITS.low - m.light : m.light > LIGHT_LIMITS.high ? LIGHT_LIMITS.high - m.light : 0
      const amount = Math.round(Math.max(-LIGHT_LIMITS.most, Math.min(LIGHT_LIMITS.most, off / 2)))
      if (amount) shot.brightness = amount
    }
    if (m.loud_db !== null) shot.sound_db = Math.round((Math.max(-12, Math.min(9, CLIP_LEVEL_DB - m.loud_db)) + (underMusic ? UNDER_MUSIC_DB : 0)) * 10) / 10
    return shot
  }

  /** Finds other pictures for one clip. For the opening, only a clearly stronger moment counts. */
  private async selectSwap(job: CreationJob, { moments, clips }: Material, signal: AbortSignal): Promise<void> {
    const { body } = job
    const timeline = this.deps.editor.getClips()
    body.story = this.storyNow(this.needProject().project_id)
    const index = body.refine!.kind === 'replace' ? timeline.findIndex(c => c.id === (body.refine as { clip: string }).clip) : 0
    const clip = timeline[index]
    if (!clip) throw new CreationRefused('no_video')
    if (clip.locked) throw new CreationRefused('locked')
    const { story } = body as { story: Requirement[] }
    const why = body.refine!.kind === 'opening' ? 'opening' : 'asked'
    const found = this.findSwap(timeline, index, moments, clips, why, story)
    if (!found) {
      const length_us = clip.t_end_us - clip.t_start_us
      const shorter = timeline.map(c => c === clip ? { ...c, t_end_us: c.t_start_us + Math.min(length_us, USUAL_SHOT_US) } : c)
      const tooLong = this.findSwap(shorter, index, moments, clips, why, story) !== null
      body.notes.push(tooLong ? { code: 'no_long_shot', value: seconds(length_us) } : { code: 'no_better_shot', value: 0 })
      job.state = 'ready'
      return
    }
    const music = rootOf(this.needProject()).tracks.some(t => t.layers.some(l => l.params.kind === 'Audio' && l.params.role === 'music'))
    if (signal.aborted) throw new Interrupted()
    body.swap = { clip: clip.id, shot: await this.shotOf(found.moment, found.src_in_us, clip.t_end_us - clip.t_start_us, rootOf(this.needProject()), music, null, body.options.captions) }
  }

  /** Only the user can take the last shot of a required event out of the story, and then other shots of that event still come first. */
  private findSwap(timeline: ReturnType<EditorAdapter['getClips']>, index: number, moments: readonly EditorialMoment[], clips: readonly Clip[], why: 'opening' | 'asked' | 'repair', story: readonly Requirement[]) {
    const at = timeline.map(c => {
      const length_us = c.t_end_us - c.t_start_us
      const span = { start_us: c.src_in_us, end_us: c.src_in_us + length_us }
      const same = moments.filter(m => m.media_id === c.media_id)
      const moment = same.reduce<EditorialMoment | undefined>((a, b) => !a || overlapUs(b.room, span) > overlapUs(a.room, span) ? b : a, undefined)
      return { moment: moment ?? unknownMoment(c.media_id, span, clips), src_in_us: c.src_in_us, length_us }
    })
    const role: Role = index === 0 ? 'opening' : index === timeline.length - 1 ? 'closing' : 'build'
    const blueprint = { type: 'mixed' as const, chronological: false, coverage: [], sections: blueprintOf({ type: 'mixed' } as ProjectProfile, [], 1).sections }
    const section = sectionsFor(blueprint, 3)[role === 'opening' ? 0 : role === 'closing' ? 2 : 1]!
    const now = at[index]!
    const missing = (list: typeof timeline) => this.covers(story, list).missing.length
    const gaps = missing(timeline)
    const keepsStory = (r: { moment: EditorialMoment; src_in_us: number }) => missing(timeline.map((c, i) => i === index ? { ...c, media_id: r.moment.media_id, src_in_us: r.src_in_us } : c)) <= gaps
    const all = replacementsFor({ moment: now.moment, length_us: now.length_us, role }, at, moments, [at[index - 1], at[index + 1]].flatMap(n => n ? [n.moment] : []), section)
    const best = all.find(keepsStory) ?? (why === 'asked' ? all[0] : undefined)
    if (!best || (why === 'opening' && best.value < meritOf(now.moment, section, WEIGHTS) + BETTER_OPENING)) return null
    return best
  }

  private async building(job: CreationJob, signal: AbortSignal): Promise<void> {
    const { body } = job
    while (this.deps.locked()) await wait(POLL_MS, signal)
    const project = this.needProject()
    if (body.laid && timelineMark(project) === body.laid) return
    if (body.base !== null && timelineMark(project) !== body.base) {
      if (!this.shows(body)) throw new ChooseAgain()
      body.laid = timelineMark(project)
      this.keepDraft(job)
      return
    }
    this.saveYours(project)
    if (body.captions) this.lastEdit = this.deps.editor.caption(body.captions.length ? 'Add captions' : 'Remove the captions', body.captions)
    else if (body.swap) this.lastEdit = this.deps.editor.swap(body.refine?.kind === 'opening' ? 'A stronger opening' : 'A different shot', body.swap.clip, body.swap.shot)
    else this.lastEdit = this.deps.editor.recut('Make the video', body.cut!)
    body.laid = timelineMark(this.needProject())
    this.keepDraft(job)
  }

  private keepDraft(job: CreationJob): void {
    const { body } = job
    body.version_id ??= randomUUID()
    this.record(job)
    this.keep(this.needProject(), body.refine ? 'refined' : 'draft', { id: body.version_id, name: null, body })
  }

  /** True when a crash came between the edit and its record. */
  private shows({ cut, swap, captions }: JobBody): boolean {
    if (captions) return rootOf(this.needProject()).tracks.some(t => t.role === 'Caption' && t.layers.length) === captions.length > 0
    const clips = this.deps.editor.getClips()
    const like = (c: (typeof clips)[number], s: CutShot) => c.media_id === s.media_id && (c.still || Math.abs(c.src_in_us - s.src_in_us) < 50_000)
    if (swap) return clips.some(c => like(c, swap.shot)) && !clips.some(c => c.id === swap.clip)
    return !!cut && clips.length === cut.shots.length && clips.every((c, i) => like(c, cut.shots[i]!))
  }

  private async renderPreview(job: CreationJob, signal: AbortSignal): Promise<string> {
    const file = path.join(this.deps.previews, `${randomUUID()}.mp4`)
    await this.deps.render(file, previewHeight(this.needProject()), signal, share => this.count(Math.round(Math.min(1, share) * 100), 100))
    if (job.body.preview) await this.deps.removeFile(job.body.preview)
    return file
  }

  private async rendering(job: CreationJob, signal: AbortSignal): Promise<void> {
    job.body.preview = await this.renderPreview(job, signal)
  }

  /** Looks at the finished video, repairs what has one clear answer, and keeps a repair only when the result is better. */
  private async reviewing(job: CreationJob, signal: AbortSignal): Promise<void> {
    const { body } = job
    const material = this.material()
    const files = new Set(material.moments.filter(m => m.usable).map(m => m.media_id)).size
    const fps = rootOf(this.needProject()).fps
    body.story ??= this.storyNow(this.needProject().project_id)
    const { story } = body
    const look = async () => {
      const project = this.needProject()
      const facts = await this.deps.check(body.preview!, signal)
      const issues = reviewTimeline(project, id => this.deps.library()!.segments(id))
      for (const b of facts.black) {
        const at = b.start_us + 100_000
        if (b.end_us < facts.length_us - FADE_OUT_US && !issues.some(i => ['black', 'gap'].includes(i.code) && Math.abs(i.at_us - at) < 2_000_000)) {
          issues.push({ code: 'black', at_us: b.start_us, layer_id: this.deps.editor.getClips().find(c => at >= c.t_start_us && at < c.t_end_us)?.id ?? null, value: 0 })
        }
      }
      const kept = this.kept(material.moments, material.clips, fps)
      const shots = this.deps.editor.getClips().map((c, i, all) => ({
        moment: kept.find(k => k.layer === c.id)?.moment ?? material.moments.filter(m => m.media_id === c.media_id).reduce((a, b) => overlapUs(b.room, { start_us: c.src_in_us, end_us: c.src_in_us + 1 }) > overlapUs(a.room, { start_us: c.src_in_us, end_us: c.src_in_us + 1 }) ? b : a),
        src_in_us: c.src_in_us, frames: usToFrames(c.t_end_us - c.t_start_us, fps), role: (i === 0 ? 'opening' : i === all.length - 1 ? 'closing' : 'build') as Role, keep: null,
      }))
      const { missing } = this.covers(story, this.deps.editor.getClips())
      const frames = shots.reduce((n, s) => n + s.frames, 0)
      const score = scoreOf({ shots, frames, target: body.profile && !keepsCut(body) ? usToFrames(body.profile.target_us, fps) : frames, coverage: [], missing_events: missing.map((_, i) => i), value: 0 }, files, issues)
      return { facts, issues, score, frames, missing: missing.length }
    }
    let now = await look()
    let repairs = 0
    let swapping = !keepsCut(body)
    for (let pass = 0; pass <= MOST_REPAIR_PASSES && timelineMark(this.needProject()) === body.laid; pass++) {
      const before = { compositions: this.needProject().compositions, root_id: this.needProject().root_id }
      const swaps = swapping && pass < MOST_REPAIR_PASSES ? this.repairs(now.issues, material, story) : []
      const delta = swaps.length ? 0 : levelChange(now.facts)
      if (!delta && !swaps.length) break
      while (this.deps.locked()) await wait(POLL_MS, signal)
      const mark = timelineMark(this.needProject())
      for (const s of swaps) this.deps.editor.swap('Repair the video', s.clip, await this.shotOf(s.moment, s.src_in_us, s.length_us, rootOf(this.needProject()), !!body.cut?.music, null, body.options.captions))
      if (delta) this.deps.editor.level('Set the sound level', delta)
      const laid = timelineMark(this.needProject())
      if (laid === mark) break
      body.laid = laid
      this.keepDraft(job)
      body.preview = await this.renderPreview(job, signal)
      this.record(job)
      const after = await look()
      if (after.score < now.score || after.missing > now.missing || after.frames !== now.frames || (after.facts.lufs === null && now.facts.lufs !== null)) {
        this.deps.editor.restore('Take back a repair', before)
        body.laid = timelineMark(this.needProject())
        this.keepDraft(job)
        body.preview = await this.renderPreview(job, signal)
        if (!swaps.length) break
        swapping = false
        continue
      }
      repairs += swaps.length + (delta ? 1 : 0)
      now = after
    }
    body.review = { score: now.score, issues: now.issues, lufs: now.facts.lufs, peak_db: now.facts.peak_db, repairs }
    if (now.missing) body.notes.push({ code: 'events_missing', value: now.missing })
    const silence = now.issues.find(i => i.code === 'music_short')
    if (silence) body.notes.push({ code: 'music_short', value: silence.value })
  }

  private repairs(issues: Awaited<ReturnType<typeof reviewTimeline>>, { moments, clips }: Material, story: readonly Requirement[]) {
    const timeline = this.deps.editor.getClips()
    const out: Array<{ clip: string; moment: EditorialMoment; src_in_us: number; length_us: number }> = []
    for (const issue of issues) {
      const index = timeline.findIndex(c => c.id === issue.layer_id)
      const clip = timeline[index]
      if (!clip?.mine || clip.locked || out.some(o => o.clip === clip.id) || !['black', 'poor', 'repeat', 'similar'].includes(issue.code)) continue
      const now = timeline.map(c => { const o = out.find(x => x.clip === c.id); return o ? { ...c, media_id: o.moment.media_id, src_in_us: o.src_in_us } : c })
      const found = this.findSwap(now, index, moments, clips, 'repair', story)
      if (found) out.push({ clip: clip.id, moment: found.moment, src_in_us: found.src_in_us, length_us: clip.t_end_us - clip.t_start_us })
    }
    return out.slice(0, 4)
  }

  private async finishing(job: CreationJob): Promise<void> {
    const { body } = job
    const { project_id } = this.needProject()
    const version = this.deps.store.versions(project_id).find(v => v.id === body.version_id)
    if (version) this.deps.store.setInfo(project_id, version.id, { ...version.info, preview: body.preview, review: body.review, notes: body.notes })
  }

  /** Save the edits of the user as a version of their own before the app changes the timeline. */
  private saveYours(project: Project): void {
    if (!hasContent(project)) return
    const mark = timelineMark(project)
    if (this.deps.store.versions(project.project_id).some(v => v.info.fingerprint === mark)) return
    this.keep(project, 'yours', { name: null })
  }

  private keep(project: Project, kind: CreationVersion['kind'], { id = randomUUID(), name, body }: { id?: string; name: string | null; body?: JobBody }): string {
    const root = rootOf(project)
    const notes: CreationNote[] = body?.notes ?? []
    const { current } = this.state()
    const options = body?.options ?? this.optionsNow(this.deps.store.versions(project.project_id), current)
    const story = body?.story ?? this.storyNow(project.project_id)
    const edits = kind === 'yours' && this.deps.store.learning() ? this.editsNow(project) : undefined
    this.deps.store.addVersion({
      id, project_id: project.project_id, name, kind, cutting: { compositions: project.compositions, root_id: project.root_id },
      info: {
        length_us: Math.max(0, ...root.tracks.flatMap(t => t.layers.map(l => l.t_end_us))), width: root.width, height: root.height, clips: this.deps.editor.getClips().length,
        preview: body?.preview ?? null, review: body?.review ?? null, notes, type: body?.profile?.type ?? null, options, fingerprint: timelineMark(project), media: body?.media ?? [], story, coverage: this.covers(story, this.deps.editor.getClips()),
        asked: body ? body.asked ?? {} : this.askedNow(), ...(edits ? { edits } : {}),
      },
    })
    return id
  }
}

function unknownMoment(media_id: string, span: { start_us: number; end_us: number }, clips: readonly Clip[]): EditorialMoment {
  const clip = clips.find(c => c.media_id === media_id)
  return {
    id: `${media_id}:${span.start_us}`, media_id, hash: clip?.hash ?? '', label: clip?.label ?? '', still: clip?.still ?? false, room: span, ...span, peak_us: span.start_us,
    scores: { technical: null, composition: null, motion: null, people: null, sound: null, hook: null, closing: null }, flags: [], usable: true, captured_ms: clip?.captured_ms ?? null,
    tags: [], text: [], faces: 0, print: null, shape: 'square', width: clip?.width ?? 0, height: clip?.height ?? 0, curve: null, speech: [], light: null, loud_db: null, confidence: 0, version: 0,
  }
}
