import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  CREATION_CHANGED_EVENT, CREATION_STAGES, CreationOptions, LONGEST_VIDEO_S, LOOKS, PLAN_CHANGES, PathInput, PathsInput, RefineInput, StoryLines, SHAPES, SHORTEST_VIDEO_S, VersionNameInput,
  type Comparison, type CreationJobView, type CreationNote, type CreationReview, type Readiness, type DirectionId, type StudyStep, type StudyView, type WatchedReport, type CreationStage, type CreationState, type CreationVersion,
} from '../../shared/creation'
import { everyLayer, fingerprint, type CaptionLine, type Cut, type CutShot, type Cutting, type EditOutcome, type EditorAdapter, type Look, type Swap } from '../assistant/adapter'
import type { VideoChange } from '../assistant/assistant'
import { reviewTimeline } from '../assistant/review'
import { VOICE_SAMPLE_MAX_BYTES } from '../../shared/voiceSample'
import type { FootageLibrary } from '../library/library'
import type { MediaItem, Project } from '../state/model'
import { coverageOf, requirementsOf, sharedRequirements, versionCoverage, type Requirement, type ShownPart } from './coverage'
import { editsBetween, nearestTo } from './edit-diff'
import { eventsOf, type Grouping } from './events'
import { freeName, mediaIn, nameFor } from './files'
import { captionLines } from './captions'
import { frameToUs, usToFrames } from './frames'
import { frameShot, holdShot } from './framing'
import { contentOfClip, bestStart, momentsOf, overlapUs, type Clip, type EditorialMoment } from './moments'
import { continuityOf, sceneOf } from './audioContinuity'
import { songsIn } from './audioRegions'
import { songsThatGoOn } from './placeMusic'
import { readinessOf } from './shareReadiness'
import { fitOf, loudnessOf } from './music'
import { fitSong, type SongPart } from './soundtrack'
import { bedsFor, silentShare, type BedShot } from './soundBeds'
import { songFacts, songFrom, type SongDeps } from './songs'
import { askedAfter, evidenceOf, learnedFrom, preferencesFor, type Asked, type Edits, type SOURCE_WEIGHT } from './preferences'
import { profileOf, typeOf, type ProjectProfile } from './profile'
import type { AppliedStyle, StyleFacts } from './reference'
import { levelChange, roomOf, scoreOf, type PreviewFacts } from './review'
import { betweenNeighbours, mostOf, makeSequence, meritOf, otherPartsFor, replacementsFor, STYLES, WEIGHTS, type KeptClip, type Sequence } from './sequence'
import type { Signals } from './signals'
import type { CameraPath } from './camera-motion'
import type { Size } from './crop-path'
import { matchLight } from './shotMatch'
import { conceptOf, type Concept, type Think } from './director'
import { directed, directionsFor, diverse } from './directions'
import { burdenOf, findingsOf, type OnTimeline } from './editorial'
import { openingsFor } from './opening'
import { optimize, type Change } from './narrativeOptimizer'
import { planFromReplay, type ReplayedPlan } from './replay'
import { conceptFrom, Footage, PLAN_SCHEMA, planPrompt, REVISION_SCHEMA, revisionPrompt, sequenceOf, wishOf, type Director, type Plan } from './plan'
import type { Placed } from './placed'
import { tell, wordsOf, type ToldStep } from './told'
import { assess, compare, type CandidateAssessment, type VersionSource } from './versionComparison'
import { MAX_ATTEMPTS, type CreationJob, type CreationStore, type JobBody } from './store'
import { blueprintOf, sectionsFor, SECTIONS, type Role, type Section } from './story'

const HASH = /^[0-9a-f]{64}$/
const POLL_MS = 250
const FADE_OUT_US = 600_000
const STILL_ZOOM = 1.06
const CLIP_LEVEL_DB = -23
const UNDER_MUSIC_DB = -14
const LIGHT_LIMITS = { low: 70, high: 175, most: 14 }
const PREVIEW_HEIGHT = 720
const TALL_PREVIEW_HEIGHT = 960
const BETTER_SHOT = 0.02
/** The usual telling wins unless another one is clearly better. */
const USUAL_TELLING = 3
/** The pace changes only for a clear gain. */
const USUAL_PACE = 2
const ROUNDING_US = 2
const PLANNED_TELLING = 4
const BETTER_VERSION = 1
const DEEP_LAYERS = ['pictures', 'description'] as const
const MOST_DEEP_FILES = 80
const USUAL_SHOT_US = 2_000_000
const MOST_REPAIR_PASSES = 2
const MOST_REPAIRS = 4
const MOST_REVISIONS = 2
const SHORT_PAUSE_US = 1_200_000
const MOST_MUSIC = 6
const SHORTEST_VOICE_US = 300_000
const LONGEST_MEASURE_MS = 20_000
const LINGER_US = 700_000
const LEAD_US = 500_000
/** The sound of the next shot comes first when a person speaks in it, or when it is this much louder: the ear then waits for the picture. */
const LOUDER_DB = 4
const MOST_LEADS = 3
/** A longer sound can be in the way of a manual trim, so only some cuts have it. */
const CUTS_BETWEEN_LINGERS = 3
/** The same weight as the measured silence in `soundCost`. */
const MOST_SILENCE_COST = 25
const QUIETEST_LINGER_DB = -45
const CALM_COLOR = { contrast: 0.2, saturation: 0.25 }
const MOST_COLOR = 15
/** Between two shots with this much time between them, the picture changes slowly. */
const NEW_CHAPTER_MS = 6 * 3_600_000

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
  /** Writes a recording of a voice as a clean sound file and gives its path. */
  cleanVoice?: (sound: Uint8Array, signal: AbortSignal) => Promise<string>
  /** Writes the parts of a song as one new sound file and gives its path. The song itself stays the same. */
  joinSong?: (item: MediaItem, parts: readonly SongPart[], signal: AbortSignal) => Promise<string>
  measure: (item: MediaItem, signal: AbortSignal) => Promise<Signals>
  /** The movement of the camera in one part of a video. Without it, no shot gets a correction. */
  camera?: (item: MediaItem, size: Size, start_us: number, length_us: number, fps: Project['compositions'][string]['fps'], signal: AbortSignal) => Promise<CameraPath>
  /** Measures a video that the user likes. The file does not enter the project. */
  measureReference: (file: string, signal: AbortSignal) => Promise<StyleFacts>
  captured: (file: string, image: boolean) => Promise<number | null>
  sound: (item: MediaItem) => Promise<Float32Array>
  /** An old answer of the video service, for a comparison without a cost. Only a test build gives it. */
  replay?: ReplayedPlan
  songs?: Omit<SongDeps, 'known' | 'remember'>
  /** Writes the timeline as a small video. */
  render: (file: string, height: number, signal: AbortSignal, progress: (share: number) => void) => Promise<void>
  check: (file: string, signal: AbortSignal) => Promise<PreviewFacts>
  removeFile: (file: string) => Promise<void>
  exists: (file: string) => boolean
  previews: string
  /** True while the timeline cannot change, such as during an export. */
  locked: () => boolean
  /** Keeps the large copies for the export back while the app makes or improves a video. */
  holdFullCopies?: (hold: boolean) => void
  send: (event: string, payload: unknown) => void
  /** Every choice, for the evaluation of the app. It is absent in normal use. */
  record?: (entry: Record<string, unknown>) => void
  /** The language model on this computer, or null without one. */
  think?: () => Think | null
  /** The video service, when the user allows it. */
  watch?: () => { most_usd: (length_us: number) => number; look: (length_us: number, mark: (start_us: number, end_us: number) => string, known: WatchedReport['sections'], signal: AbortSignal) => Promise<WatchedReport> } | null
  /** The video service as the director, when the user allows it. */
  director?: () => Director | null
  directorCost?: (hashes: readonly string[], length_us: number) => { on: boolean; seconds: number; about_usd: number; most_usd: number } | null
  /** An evaluation can turn off parts of the engine, to compare them. */
  without?: ReadonlySet<EnginePart>
}
export const ENGINE_PARTS = ['directions', 'second_look', 'story_model', 'editorial_repairs', 'video_director', 'stabilization', 'sound_beds', 'motivated_lengths', 'variety', 'hybrid', 'early_sound', 'shot_match', 'place_music'] as const
export type EnginePart = (typeof ENGINE_PARTS)[number]

interface Material extends Grouping { clips: Clip[]; moments: EditorialMoment[] }
type Timeline = ReturnType<EditorAdapter['getClips']>
/** `unseen` has the numbers of the sentences that no part of the footage fits. */
type Choice = ReturnType<CreationEngine['candidates']>[number] & { changes?: Change[]; steps?: ToldStep[]; unseen?: number[] }
interface Study { job: CreationJob; abort: AbortController; step: StudyStep; progress: StudyView['progress']; done: Promise<void> }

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
/** The content of one part of the timeline, with times from its start. */
const sectionMark = (p: Project, from: number, to: number) => {
  const root = rootOf(p)
  const layers = root.tracks.filter(t => t.enabled).flatMap(t => t.layers.filter(l => l.t_start_us < to && l.t_end_us > from).map(l => [t.muted, l.t_start_us - from, l.t_end_us - from, l.params, l.effects]))
  return createHash('sha256').update(JSON.stringify([root.width, root.height, layers])).digest('hex').slice(0, 32)
}
const previewHeight = (p: Project) => { const { width, height } = rootOf(p); return height > width ? Math.min(height, TALL_PREVIEW_HEIGHT) : Math.min(height, PREVIEW_HEIGHT) }
/** A change of one part, so the app does not choose all shots again. */
const PARTS_ONLY: ReadonlyArray<RefineInput['kind']> = ['opening', 'ending', 'replace', 'captions', 'look', 'title']
/** A change of the frame or the sound. The cut of the director stays. */
const KEEPS_PLAN: ReadonlyArray<RefineInput['kind']> = ['shape', 'music', 'steady']
const keepsCut = ({ refine }: JobBody) => !!refine && (PARTS_ONLY as readonly string[]).includes(refine.kind)
const shapeKey = (c: { width: number; height: number }) => `:${c.width}:${c.height}`
const sourceOf = (of: { plan?: Plan | null | undefined; hybrid?: unknown } | undefined, other: VersionSource): VersionSource => of?.plan ? of.hybrid ? 'hybrid' : 'gemini' : other
const keepKey = (s: Pick<CutShot, 'media_id' | 'src_in_us' | 'length_us'>, c: { width: number; height: number }) => [s.media_id, Math.round(s.src_in_us / 100_000), Math.round(s.length_us / 100_000), c.width, c.height].join(':')
const hasContent = (p: Project) => rootOf(p).tracks.some(t => t.layers.length)

const stillLooks = (body?: JobBody) => body?.study === 'wait' || body?.study === 'running'
const cutSong = (hash: string) => `song_cut:${hash}`
const voiceOf = (hash: string) => `voice:${hash}`
const linesOf = (project: string) => `story_lines:${project}`
const inBackground = (body: JobBody) => body.refine?.kind === 'enhance'

/** Spans that touch or have only a short pause between them become one, so the music does not go up and down in one sentence. */
const joined = (list: ReadonlyArray<{ start_us: number; end_us: number }>) => {
  const out: Array<{ start_us: number; end_us: number }> = []
  for (const d of [...list].sort((a, b) => a.start_us - b.start_us)) {
    const last = out.at(-1)
    if (last && d.start_us - last.end_us < SHORT_PAUSE_US) last.end_us = Math.max(last.end_us, d.end_us)
    else out.push({ ...d })
  }
  return out
}

export class CreationEngine {
  private study: Study | null = null
  /** The screen of the automatic video covers the timeline, so a short change of the timeline disturbs nobody. */
  private screen = false
  private watching: AbortController | null = null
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
    const behind = this.active && inBackground(this.active.job.body) ? this.active.job.body : null
    const versions = id ? store.versions(id).filter(v => v.id !== behind?.version_id) : []
    const mark = behind ? behind.base : project && timelineMark(project)
    const current = versions.find(v => v.info.fingerprint === mark)?.id ?? null
    const clips = project && !this.active ? this.deps.editor.getClips() : []
    const seen = new Set(versions.flatMap(v => v.kind === 'yours' ? [] : v.info.media))
    return {
      project_id: id, name: project?.metadata.name ?? null, dir: this.deps.dir(),
      job: job && this.view(job),
      versions: versions.map(({ info, ...v }): CreationVersion => ({
        id: v.id, name: v.name, number: v.number, kind: v.kind, made_at: v.made_at, favourite: v.favourite === 1,
        length_us: info.length_us, story: info.coverage ? { parts: info.coverage.required.length, missing: info.coverage.missing.length } : null, width: info.width, height: info.height, clips: info.clips, preview: info.preview && this.deps.exists(info.preview) ? info.preview : null, review: info.review, watched: info.watched ?? null, notes: info.notes, type: info.type, direction: info.direction ?? null, directed: info.plan?.story ?? null, adjusted: info.hybrid ? PLAN_CHANGES.flatMap(code => { const count = info.hybrid!.changes.filter(c => c.code === code).length; return count ? [{ code, count }] : [] }) : null, replayed: !!info.replayed,
      })),
      study: this.studyView(job),
      directions: (versions.find(v => v.id === current) ?? versions.find(v => v.info.directions))?.info.directions ?? [],
      watch_usd: (v => v ? this.deps.watch?.()?.most_usd(v.info.length_us) ?? null : null)(versions.find(v => v.id === current)),
      director: project && versions.length && !this.active && !this.study ? this.directorCost(project, versions.find(v => v.id === current)?.info.length_us) : this.lastCost,
      watching: this.watching !== null,
      current, edited: !!project && versions.length > 0 && current === null && hasContent(project),
      new_media: project && versions.length ? this.pictures(project).filter(m => !seen.has(m.file_hash_blake3)).length : 0,
      notes: job?.state === 'ready' ? job.body.notes : [],
      options: this.optionsNow(versions, current),
      story_lines: id ? this.storyLines(id, versions, current) : [],
      has_music: !!project && (Object.values(project.media_pool).some(m => m.kind === 'Audio' && !store.fact(voiceOf(m.file_hash_blake3))) || !!this.deps.store.fact('music_folder')),
      music_folder: this.deps.store.fact<string>('music_folder'),
      has_speech: clips.some(c => { const hash = project!.media_pool[c.media_id]?.file_hash_blake3; return !!hash && !!this.deps.library()?.notesOf(hash).speech.length }),
      shots: clips.map(c => ({ id: c.id, label: nameOf(project!.media_pool[c.media_id]), t_start_us: c.t_start_us, length_us: c.t_end_us - c.t_start_us, edited: !c.mine, locked: c.locked })),
      steadied: this.latest(versions, current)?.info.steady ?? false,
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
    this.begin({ project_id: null, dir: null, body: this.newBody({ paths: files, name: nameFor(paths, files), skipped: skippedFiles(unsupported), study: 'wait' }), stage: 'importing' })
    return this.state()
  }

  /** Add files to the open project, or use the new files in it, and make a new version. */
  async add(input: unknown): Promise<CreationState> {
    const project = this.needProject()
    await this.stepAside()
    this.refuseWhileBusy()
    const { files, pictures, unsupported } = Array.isArray(input) && input.length ? await mediaIn(PathsInput.parse(input)) : { files: [], pictures: 1, unsupported: [] }
    if (!files.length && !pictures) throw new CreationRefused('no_media')
    if (!files.length && !this.pictures(project).length) throw new CreationRefused('no_media')
    this.refuseLocked()
    this.begin({ project_id: project.project_id, dir: this.deps.dir(), stage: 'importing',
      body: this.newBody({ paths: files, name: project.metadata.name, options: this.state().options, asked: this.askedNow(), skipped: skippedFiles(unsupported), study: 'wait' }) })
    return this.state()
  }

  async refine(input: unknown, by_user = true): Promise<CreationState> {
    const change = RefineInput.parse(input)
    const looks = !!this.study || !!this.active && inBackground(this.active.job.body)
    if (this.active && inBackground(this.active.job.body)) await this.stepAside()
    const project = this.needProject()
    this.refuseWhileBusy()
    if (!hasContent(project)) throw new CreationRefused('no_video')
    if (change.kind === 'style' && change.id && !this.deps.store.styles().some(s => s.id === change.id)) throw new CreationRefused('no_style')
    if (!PARTS_ONLY.includes(change.kind)) this.refuseLocked()
    const told = change.kind === 'told' ? change.lines : this.state().options.told
    if (told?.length && !PARTS_ONLY.includes(change.kind) && this.deps.editor.getClips().some(c => !c.mine)) throw new CreationRefused('told_edited')
    const root = rootOf(project)
    const length = Math.max(0, ...root.tracks.flatMap(t => t.layers.map(l => l.t_end_us))) / 1e6
    const limit = (s: number) => Math.round(Math.min(LONGEST_VIDEO_S, Math.max(SHORTEST_VIDEO_S, s)) * 1000) / 1000
    const options = { ...this.state().options, length_s: limit(length), shape: shapeOfCanvas(root.width, root.height)! }
    const pace = (n: number) => Math.min(3, Math.max(-3, options.pace + n))
    if (change.kind === 'shorter') options.length_s = limit(length * 0.7)
    if (change.kind === 'longer') options.length_s = limit(length * 1.4)
    if (change.kind === 'faster') options.pace = pace(1)
    if (change.kind === 'calmer') options.pace = pace(-1)
    if (change.kind === 'people') options.people = true
    if (change.kind === 'variation') Object.assign(options, { seed: (options.seed + 1) % 1_000_000, direction: undefined })
    if (change.kind === 'direction') Object.assign(options, { direction: change.direction, seed: 0 })
    if (change.kind === 'length') options.length_s = change.length_s
    if (change.kind === 'shape') options.shape = change.shape
    if (change.kind === 'music') options.music = change.on
    if (change.kind === 'captions') options.captions = change.on
    if (change.kind === 'steady') options.steady = change.on
    if (change.kind === 'look') options.look = change.look
    if (change.kind === 'title') options.title = change.text
    if (change.kind === 'told') {
      Object.assign(options, { told: change.lines.length ? change.lines : undefined, length_s: undefined, seed: 0 })
      this.deps.store.setFact(linesOf(project.project_id), change.lines)
    }
    if (change.kind === 'style') { delete options.style; if (change.id) options.style = { id: change.id, intensity: change.intensity } }
    this.begin({ project_id: project.project_id, dir: this.deps.dir(), stage: 'importing', body: this.newBody({ paths: [], name: project.metadata.name, options, refine: change, asked: askedAfter(this.askedNow(), change, by_user, randomUUID()), ...(looks || stillLooks(this.deps.store.jobOf(project.project_id)?.body) ? { study: 'wait' } : {}) }) })
    return this.state()
  }

  /** The same as `refine`, for the assistant, which waits for the result. */
  async changeFor(input: unknown, signal: AbortSignal): Promise<VideoChange> {
    signal.throwIfAborted()
    this.lastEdit = null
    try { await this.refine(input, false) } catch (e) { throw e instanceof CreationRefused ? new CreationRefused(FOR_THE_ASSISTANT[e.message] ?? e.message) : e }
    const { job } = this.active!
    const stop = () => { void this.cancel(job.id) }
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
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
    await this.stepAside()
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
    if (job?.state === 'running' && inBackground(job.body)) this.putBack(job, 'running')
    if (job?.state === 'running') this.run(job)
    else { if (job) this.lookDeeper(job); this.changed() }
  }

  /** The user leaves the project. The job stays saved at its stage. */
  leaving(): void {
    this.study?.abort.abort()
    this.watching?.abort()
    if (this.active?.job.project_id) this.active.abort.abort()
  }

  async restore(id: string): Promise<CreationState> {
    await this.stepAside()
    const project = this.needProject()
    this.refuseWhileBusy()
    const cutting = this.deps.store.cutting(project.project_id, id)
    if (!cutting) throw new CreationRefused('no_version')
    this.saveYours(this.needProject())
    this.deps.editor.restore('Open a saved version', cutting)
    this.changed()
    return this.state()
  }

  /** Save the timeline as it is now, for example after manual edits. */
  async save(name?: string): Promise<CreationState> {
    await this.stepAside()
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

  /** Only music that the user chose enters a video. The app reads the folder and links one file of it. */
  setMusicFolder(folder: unknown): CreationState {
    if (folder !== null && (typeof folder !== 'string' || !path.isAbsolute(folder) || !this.deps.exists(folder))) throw new Error('This folder is not available.')
    this.deps.store.setFact('music_folder', folder)
    this.changed()
    return this.state()
  }

  private storyLines(project: string, versions: ReturnType<CreationStore['versions']>, current: string | null): CreationState['story_lines'] {
    const saved = StoryLines.safeParse(this.deps.store.fact(linesOf(project)))
    return saved.success ? saved.data : this.latest(versions, current)?.info.options.told ?? []
  }

  /** Keeps the sentences of the user before a video uses them. */
  saveStory(input: unknown): CreationState {
    this.deps.store.setFact(linesOf(this.needProject().project_id), StoryLines.parse(input))
    this.changed()
    return this.state()
  }

  /** Puts a recording of a voice into the project, without the quiet at its ends. */
  async addVoice(sound: unknown): Promise<{ media_id: string; length_us: number }> {
    if (!(sound instanceof Uint8Array) || !sound.byteLength || sound.byteLength > VOICE_SAMPLE_MAX_BYTES || !this.deps.cleanVoice) throw new Error('This recording cannot be used.')
    const { project_id } = this.needProject()
    const file = await this.deps.cleanVoice(sound, this.stop.signal)
    if (this.needProject().project_id !== project_id) throw new CreationRefused('no_project')
    const media_id = await this.deps.importFile(file)
    const item = this.needProject().media_pool[media_id]!
    const length_us = item.metadata.duration_us ?? 0
    if (length_us < SHORTEST_VOICE_US) throw new CreationRefused('no_voice')
    this.deps.store.setFact(voiceOf(item.file_hash_blake3), true)
    return { media_id, length_us }
  }

  setLearning(on: boolean): CreationState { this.deps.store.setLearning(on); this.changed(); return this.state() }
  forgetLearned(): CreationState { this.deps.store.forgetEvidence(); this.changed(); return this.state() }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.stop.abort()
    this.study?.abort.abort()
    this.watching?.abort()
    this.active?.abort.abort()
    this.deps.store.close()
  }

  settled(): Promise<void> { return this.active?.done ?? Promise.resolve() }
  async studied(): Promise<void> { while (this.study || this.active) await (this.study?.done ?? this.active?.done) }

  /** The user opens the editor: the timeline that the user knows comes back, and the second look goes on without it. */
  async setScreen(open: unknown): Promise<void> {
    this.screen = open === true
    if (this.screen) this.finishDraft()
    const job = this.active?.job
    if (this.screen || !job || !inBackground(job.body)) return
    await this.stepAside('running')
    this.lookDeeper(job)
    this.changed()
  }

  /** The app made a version while the user worked on the timeline, so it has no video. Now the app can render it and check it. */
  private finishDraft(): void {
    const project = this.deps.project()
    if (!project || this.active || this.study || this.closed || this.deps.locked()) return
    const versions = this.deps.store.versions(project.project_id)
    const job = this.deps.store.jobOf(project.project_id)
    const draft = versions.find(v => v.id === job?.body.better)
    const mark = timelineMark(project)
    if (job?.state !== 'ready' || job.body.study !== 'ready' || !draft || draft.info.preview || !versions.some(v => v.id !== draft.id && v.info.fingerprint === mark) || this.deps.editor.getClips().some(c => c.locked)) return
    const { info } = draft
    this.begin({ project_id: project.project_id, dir: this.deps.dir(), stage: 'building', body: this.newBody({
      paths: [], name: project.metadata.name, options: info.options, refine: { kind: 'enhance' }, study: 'running', trouble: job.body.trouble ?? null, base: mark, draft: draft.id, story: info.story ?? null, media: info.media,
      profile: this.profileFor(this.material(), info.options), ...(info.direction ? { direction: info.direction } : {}), ...(info.directions ? { directions: info.directions } : {}), ...(info.hybrid ? { hybrid: info.hybrid } : {}), ...(info.replayed ? { replayed: true } : {}), ...(info.plan ? { plan: info.plan, revisions: job.body.revisions ?? 0 } : {}),
    }) })
  }

  /** The user always comes first. Work in the background stops and leaves the timeline as it was. */
  private async stepAside(study: 'cancelled' | 'running' = 'cancelled'): Promise<void> {
    const job = this.active?.job
    if (!job || !inBackground(job.body)) return
    await this.interrupt()
    if (job.state === 'running') this.putBack(job, study)
  }

  /** The video service watches the finished video. The user asks for this, and it can cost money. */
  async watch(id: string): Promise<CreationState> {
    const project = this.needProject()
    this.refuseWhileBusy()
    const watch = this.deps.watch?.()
    if (!watch) throw new CreationRefused('no_watch')
    const versions = this.deps.store.versions(project.project_id)
    const version = versions.find(v => v.id === id)
    if (!version || version.info.fingerprint !== timelineMark(project)) throw new CreationRefused('no_version')
    if (this.watching) throw new CreationRefused('busy')
    const watching = this.watching = new AbortController()
    this.changed()
    try {
      const watched = await watch.look(version.info.length_us, (from, to) => sectionMark(project, from, to), versions.flatMap(v => v.info.watched?.sections ?? []), watching.signal)
      if (!this.closed) this.deps.store.setInfo(project.project_id, id, { ...version.info, watched })
    } finally { if (this.watching === watching) this.watching = null; this.changed() }
    return this.state()
  }

  /** The permission of the video service changed. */
  refresh(): void { this.changed() }

  private lastCost: CreationState['director'] = null
  private directorCost(project: Project, length_us = 60_000_000): CreationState['director'] {
    const { directorCost } = this.deps
    if (!directorCost) return null
    const hashes = Object.values(project.media_pool).filter(m => m.kind === 'Video' && HASH.test(m.file_hash_blake3)).map(m => m.file_hash_blake3).slice(0, MOST_DEEP_FILES)
    return this.lastCost = hashes.length ? directorCost(hashes, length_us) : null
  }

  /** The user allows the video service to direct this video and each new one, or ends that. */
  async directed(): Promise<CreationState> {
    const project = this.needProject()
    await this.stepAside()
    this.refuseWhileBusy()
    this.study?.abort.abort()
    await this.study?.done
    this.refuseLocked()
    const job = this.deps.store.jobOf(project.project_id)
    if (job?.state === 'ready') {
      if (this.director()) Object.assign(job.body, { study: 'wait', trouble: null })
      this.record(job)
      this.lookDeeper(job)
    }
    this.changed()
    return this.state()
  }

  private director(): Director | null { return this.deps.without?.has('video_director') ? null : this.deps.director?.() ?? null }

  private footage({ events }: Material): Footage {
    const library = this.deps.library()!
    return new Footage(events.flatMap(e => e.moments.map(moment => ({
      moment, event: e.index, says: moment.still ? [] : library.notesOf(moment.hash).speech,
      note: library.watchedOf(moment.hash).filter(n => overlapUs(n, moment.room) > 0).sort((a, b) => overlapUs(b, moment.room) - overlapUs(a, moment.room))[0]?.note ?? null,
    }))))
  }

  /** The cut that the video service chooses, or null when its answer has no use. */
  private async planFor(director: Director, material: Material, profile: ProjectProfile, options: CreationOptions, music: { bpm: number | null } | null, wish: string, signal: AbortSignal): Promise<Plan | null> {
    const footage = this.footage(material)
    if (footage.size < 2) return null
    const now = wish ? this.shotsNow(material) : null
    const prompt = planPrompt(footage, { profile, exact: options.length_s !== undefined, music, wish, now })
    const plan = footage.planOf(await director.ask(prompt, PLAN_SCHEMA, null, signal))
    this.deps.record?.({ kind: 'plan', listed: footage.size, plan })
    return plan
  }

  private shotsNow({ moments, clips }: Material): Plan['shots'] {
    return this.placed(this.deps.editor.getClips(), moments, clips).map(p => ({ moment: p.moment.id, from_us: p.src_in_us, length_us: p.length_us }))
  }

  private studyView(job: CreationJob | null): StudyView | null {
    const trouble = job?.body.trouble ?? null
    if (this.study) return { state: 'running', step: this.study.step, progress: this.study.progress, version: null, comparison: null, trouble }
    if (!job) return null
    if (this.active?.job === job && inBackground(job.body)) return { state: 'running', step: job.stage === 'rendering' || job.stage === 'reviewing' || job.stage === 'finishing' ? 'reviewing' : 'improving', progress: null, version: null, comparison: null, trouble }
    const { study } = job.body
    return job.state !== 'ready' && job.state !== 'cancelled' || !study || study === 'wait' || study === 'running' ? null : { state: study, step: null, progress: null, version: job.body.better ?? null, comparison: job.body.comparison ?? null, trouble }
  }

  /** The first video never waits for a model. After it is ready, the models of this computer look at the best files, and the app tries to make a better version. */
  private lookDeeper(job: CreationJob): void {
    if (this.deps.without?.has('second_look') || this.closed || this.study || this.active || job.state !== 'ready' || !stillLooks(job.body) || job.project_id !== this.deps.project()?.project_id) return
    const abort = new AbortController()
    const study: Study = this.study = { job, abort, step: 'looking', progress: null, done: Promise.resolve() }
    const end = (state: NonNullable<JobBody['study']> | undefined, better: string | null = null, comparison: Comparison | null = null) => {
      Object.assign(job.body, { study: state, better, comparison, ...(state === 'ready' || state === 'nothing_better' ? { next_plan: null } : {}) })
      this.record(job)
    }
    let next: Parameters<CreationEngine['begin']>[0] | null = null
    study.done = this.improve(study, end).then(n => { next = n }).catch(e => {
      if (abort.signal.aborted || e instanceof Interrupted) return
      console.warn('[creation] the second look stopped', e)
      end('failed')
    }).finally(() => {
      if (this.study === study) this.study = null
      if (next && !abort.signal.aborted && !this.active && !this.closed) this.begin(next)
      this.releaseFullCopies()
      this.changed()
    })
  }

  private releaseFullCopies(): void {
    if (!this.active && !this.study) this.deps.holdFullCopies?.(false)
  }

  /** The files on the timeline first, then the best other files. */
  private byValue(moments: readonly EditorialMoment[]): string[] {
    const { media_pool } = this.needProject()
    const best = [...moments].filter(m => m.usable).sort((a, b) => (b.scores.hook ?? 0) - (a.scores.hook ?? 0)).map(m => m.hash)
    return [...new Set([...this.deps.editor.getClips().map(c => media_pool[c.media_id]?.file_hash_blake3 ?? ''), ...best])].filter(h => HASH.test(h)).slice(0, MOST_DEEP_FILES)
  }

  private async improve(study: Study, end: (state: NonNullable<JobBody['study']> | undefined, better?: string | null, comparison?: Comparison | null) => void): Promise<Parameters<CreationEngine['begin']>[0] | null> {
    const { job, abort: { signal } } = study
    const library = this.deps.library()
    const show = (step: StudyStep, progress: StudyView['progress'] = null) => {
      if (study.step === step && study.progress?.done === progress?.done && study.progress?.total === progress?.total) return
      Object.assign(study, { step, progress })
      this.changed()
    }
    const think = this.deps.without?.has('story_model') ? null : this.deps.think?.() ?? null
    const { replay } = this.deps
    const { told } = job.body.options
    const director = replay || told ? null : this.director()
    const files = library ? this.byValue(this.material().moments) : []
    if (!library || (job.body.study === 'wait' && !library.unseen(DEEP_LAYERS, files) && !think && !director && !replay) || this.deps.editor.getClips().some(c => c.locked)) { end(undefined); return null }
    job.body.study = 'running'
    this.record(job)
    let trouble: string | null = null
    const fails = (e: unknown) => {
      if (signal.aborted) throw new Interrupted()
      console.warn('[creation] the video service did not direct the video', e)
      trouble = e instanceof Error ? e.message : String(e)
    }
    if (director) {
      show('watching')
      await director.watch(files, signal, (done, total) => { show('watching', { done, total }) }).catch(fails)
    }
    const layers = director && !trouble ? ['pictures'] as const : DEEP_LAYERS
    library.analyze(layers, files)
    if (director && !trouble) library.analyze(['description'], this.pictures(this.needProject()).filter(m => m.kind === 'Image').map(m => m.file_hash_blake3).filter(h => files.includes(h)))
    for (;;) {
      const { done, total } = library.progress(DEEP_LAYERS)
      show('looking', { done, total })
      if (done >= total) break
      await wait(POLL_MS * 2, signal)
      library.resume()
    }
    let material = this.material()
    const { options } = job.body
    const profile = (m: Material) => this.profileFor(m, options)
    const revisions = replay ? MOST_REVISIONS : inBackground(job.body) ? job.body.revisions ?? 0 : 0
    let plan = director && !trouble ? job.body.next_plan ?? (inBackground(job.body) ? job.body.plan : null) ?? null : null
    if (director && !trouble && !plan) {
      show('directing')
      const canvas = profile(material)
      const music = options.music ? await this.chooseMusic(canvas, material.moments) : null
      plan = await this.planFor(director, material, canvas, options, music, '', signal).catch(e => { fails(e); return null })
      if (!plan) trouble ??= 'no_plan'
      job.body.next_plan = plan
      this.record(job)
    }
    if (replay && !told) try { plan = planFromReplay(replay, material.moments) } catch (e) { fails(e) }
    const replayed = !!replay && !!plan
    if (trouble !== (job.body.trouble ?? null)) { job.body.trouble = trouble; this.record(job) }
    if (!plan) show('story')
    const concept = think && !plan && !told ? await conceptOf(material, profile(material), directionsFor(profile(material), material), think, signal) : null
    this.deps.record?.({ kind: 'study', director: !!director, replayed, plan: !!plan, story_asked: !!think && !plan, concept: !!concept, trouble })
    const withLook = plan ? { ...options, look: options.look ?? plan.look } : options
    show('improving')
    for (let attempt = 0; attempt < 3; attempt++) {
      while (this.deps.locked() || this.active) await wait(POLL_MS, signal)
      signal.throwIfAborted()
      const project = this.needProject()
      const mark = timelineMark(project)
      material = this.material()
      const canvas = profile(material)
      const kept = this.kept(material.moments, material.clips, canvas.fps)
      const music = options.music ? await this.chooseMusic(canvas, material.moments) : null
      if (told && kept.length) { end('nothing_better'); return null }
      const choice = await this.toldFrom(material, canvas, options) ?? this.choiceFrom(plan, material, canvas, options, kept, music)
      const hybrid = choice?.changes ? { changes: choice.changes } : null
      const best = choice ?? this.candidates(material, canvas, options, kept, music, concept)[0]
      const now = this.valueNow(material)
      if (!best || (!plan && !told && best.score < now + BETTER_VERSION) || this.isLike(best.sequence)) { end('nothing_better'); return null }
      const versions = this.deps.store.versions(project.project_id)
      if (this.screen && versions.some(v => v.kind !== 'yours' && v.info.fingerprint === mark)) {
        return { project_id: project.project_id, dir: this.deps.dir(), stage: 'importing', body: this.newBody({ paths: [], name: project.metadata.name, options: withLook, refine: { kind: 'enhance' }, study: 'running', trouble, ...(replayed ? { replayed } : {}), ...(plan ? { plan, revisions } : { concept }) }) }
      }
      this.planned = plan
      const cut = await this.cutOf(best.sequence, canvas, music, options.captions, signal, () => {}, choice?.steps).finally(() => { this.planned = null })
      if (timelineMark(this.needProject()) !== mark || this.deps.locked()) continue
      const cutting = this.deps.editor.draft(cut)
      const id = randomUUID()
      const story = requirementsOf(best.sequence.coverage, material.events)
      this.keep({ ...project, ...cutting }, 'enhanced', { id, name: plan?.title || concept?.title || null, body: { ...this.newBody({ paths: [], name: '' }), plan, hybrid, replayed, options: withLook, story, profile: canvas, direction: best.direction, directions: directionsFor(canvas, material).map(d => d.id), media: this.pictures(project).map(m => m.file_hash_blake3) }, clips: cut.shots.map(s => ({ media_id: s.media_id, src_in_us: s.src_in_us, t_start_us: 0, t_end_us: s.length_us })) })
      const drafted = this.drafted(cut.shots)
      end('ready', id, this.judge(this.assessed({ id, source: sourceOf({ plan, hybrid }, 'local'), cutting, clips: drafted, story, review: null }, material), material))
      return null
    }
    end('nothing_better')
    return null
  }

  private isLike({ shots }: Sequence): boolean {
    const now = this.deps.editor.getClips()
    return shots.length === now.length && shots.every((s, i) => s.moment.media_id === now[i]!.media_id && Math.abs(s.src_in_us - now[i]!.src_in_us) < 200_000)
  }

  private onTimeline(moments: readonly EditorialMoment[], clips: readonly Clip[]): OnTimeline[] {
    const timeline = this.deps.editor.getClips()
    return this.placed(timeline, moments, clips).map((p, i) => ({ ...p, id: timeline[i]!.id, t_start_us: timeline[i]!.t_start_us }))
  }

  /** The value of the video on the timeline, from the plan and from the checks that need no finished video. */
  private valueNow(material: Material): number {
    const clips = this.deps.editor.getClips()
    const { missing_us, total_us } = this.soundOf(this.needProject(), material.moments, this.state().options, null)
    return this.valueOf(this.onTimeline(material.moments, material.clips), material, reviewTimeline(this.needProject(), id => this.deps.library()!.segments(id)), this.covers(this.storyNow(this.needProject().project_id), clips).missing.length, rootOf(this.needProject()).fps) - MOST_SILENCE_COST * missing_us / Math.max(1, total_us)
  }

  private valueOf(placed: readonly Placed[], material: Material, issues: ReturnType<typeof reviewTimeline>, missing: number, fps: ProjectProfile['fps']): number {
    const shots = placed.map((s, i, all) => ({ moment: s.moment, src_in_us: s.src_in_us, frames: usToFrames(s.length_us, fps), role: (i === 0 ? 'opening' : i === all.length - 1 ? 'closing' : 'build') as Role, keep: null }))
    const frames = shots.reduce((n, s) => n + s.frames, 0)
    return scoreOf({ shots, frames, target: frames, coverage: [], missing_events: Array.from({ length: missing }, (_, i) => i), value: 0 }, new Set(material.moments.filter(m => m.usable).map(m => m.media_id)).size, issues)
  }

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
    return coverageOf(story, this.shown(clips), this.mediaHere())
  }
  /** A linked file that is not there now cannot be in a video. */
  private mediaHere(): ReadonlySet<string> {
    return new Set(Object.values(this.needProject().media_pool).filter(m => this.deps.exists(m.path_abs)).map(m => m.file_hash_blake3))
  }
  private mostFrames(moments: readonly EditorialMoment[], fps: ProjectProfile['fps']): number {
    return usToFrames(moments.filter(m => m.usable).reduce((n, m) => n + mostOf(m), 0), fps)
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
      progress: this.active?.job.id === job.id ? this.progress : null, background: inBackground(job.body) }
  }

  private begin(job: Pick<CreationJob, 'project_id' | 'dir' | 'stage' | 'body'>): void {
    this.study?.abort.abort()
    this.study = null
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
    this.blind.clear()
    const abort = new AbortController()
    this.progress = null
    const active = { job, abort, done: Promise.resolve() }
    this.active = active
    this.deps.holdFullCopies?.(!this.deps.locked())
    active.done = this.work(job, abort.signal).catch(e => { console.error('[creation] the job stopped', e) }).finally(() => {
      if (this.active === active) this.active = null
      this.progress = null
      this.lookDeeper(job)
      this.releaseFullCopies()
      this.changed()
    })
    this.changed()
  }

  private async interrupt(): Promise<void> {
    this.study?.abort.abort()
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
    if (job && inBackground(job.body) && job.state === 'running') this.putBack(job, 'cancelled')
    else if (job && (job.state === 'running' || job.state === 'paused' || job.state === 'failed')) this.deps.store.saveJob({ ...job, state })
    else if (job && stillLooks(job.body)) {
      this.deps.library()?.cancel()
      this.deps.store.saveJob({ ...job, body: { ...job.body, study: 'cancelled' } })
    }
    this.changed()
    return this.state()
  }

  /** The version from the second look goes, and the video that the user knows comes back. */
  private putBack(job: CreationJob, study: 'cancelled' | 'failed' | 'nothing_better' | 'running'): void {
    const { body } = job
    const project = this.deps.project()
    if (project && project.project_id === job.project_id) {
      if (body.laid && body.laid !== body.base && timelineMark(project) === body.laid) this.backTo(body.base)
      if (body.version_id && (!body.draft || study === 'nothing_better') && timelineMark(this.needProject()) === body.base) this.deps.store.removeVersion(project.project_id, body.version_id)
    }
    Object.assign(job, { state: study === 'nothing_better' || study === 'running' ? 'ready' : 'cancelled' })
    if (body.draft && study !== 'nothing_better') Object.assign(body, { study: 'ready', better: body.draft, comparison: { recommended: null, confidence: 'low', reasons: ['not_measured'] } satisfies Comparison })
    else Object.assign(body, { study, better: null, comparison: null })
    this.record(job)
  }

  private backTo(mark: string | null): void {
    const { project_id } = this.needProject()
    const version = this.deps.store.versions(project_id).find(v => v.info.fingerprint === mark)
    const cutting = version && this.deps.store.cutting(project_id, version.id)
    if (cutting) this.deps.editor.restore('Keep the video on the timeline', cutting)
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
          Object.assign(job.body, { base: timelineMark(this.needProject()), notes: [], cut: null, swap: null, captions: null, touch: undefined })
          this.record(job)
          this.changed()
          continue
        }
        if (e instanceof Interrupted || signal.aborted) { job.attempts = 0; this.record(job); return }
        if (inBackground(job.body)) { console.warn('[creation] the better version stopped', e); this.putBack(job, 'failed'); return }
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
    const waiting = [...items]
    const measure = async () => {
      for (let item = waiting.shift(); item; item = waiting.shift()) {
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
    await Promise.all([measure(), measure(), analyze()])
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
      const watched = library.watchedOf(m.file_hash_blake3)
      return {
        media_id: m.id, hash: m.file_hash_blake3, label: m.label ?? path.basename(m.path_abs), still: m.kind === 'Image',
        width: m.metadata.video?.width ?? 0, height: m.metadata.video?.height ?? 0, length_us: m.metadata.duration_us ?? 0,
        captured_ms: this.deps.store.captured(m.file_hash_blake3) ?? null, segments: library.segments(m.id), signals: this.deps.store.signals(m.file_hash_blake3), speech: notes.speech, transcribed: notes.transcribed ?? false,
        views: library.viewsOf(m.file_hash_blake3),
        opinions: [
          ...watched.map(({ start_us, end_us, note }) => ({ start_us, end_us, opening: note.opening / 10, ending: note.ending / 10, peak_us: note.best_us, about: { text: note.text, activities: [], objects: [], setting: '', shot: null } })),
          ...notes.moments.flatMap(o => o.shows ? [{ start_us: o.start_us, end_us: o.end_us, opening: o.shows.opening / 10, ending: o.shows.ending / 10, about: { text: o.shows.text, activities: o.shows.activities, objects: o.shows.objects, setting: o.shows.setting, shot: o.shows.shot } }] : []),
        ],
      }
    })
    let moments = momentsOf(clips)
    if (!moments.some(m => m.usable)) moments = moments.map(m => ({ ...m, usable: !m.flags.some(f => f.code === 'black' || f.code === 'too_short') }))
    return { clips, moments, ...eventsOf(moments, this.storyNow(this.needProject().project_id)) }
  }

  private preferences(moments: readonly EditorialMoment[]) {
    const { store } = this.deps
    const { project_id } = this.needProject()
    return store.learning() ? preferencesFor(store.evidence().filter(e => e.project !== project_id), typeOf(moments.filter(m => m.usable)).type, Date.now()) : undefined
  }

  private profileFor({ moments, events, dated }: Material, given: CreationOptions): ProjectProfile {
    const project = this.needProject()
    const root = rootOf(project)
    const filled = hasContent(project)
    const rates = this.pictures(project).flatMap(m => m.metadata.video?.fps_num && m.kind === 'Video' ? [m.metadata.video.fps_num / (m.metadata.video.fps_den ?? 1)] : [])
    const options = filled && !given.shape ? { ...given, shape: shapeOfCanvas(root.width, root.height)! } : given
    // The options of this project already hold its own changes, so its evidence would count two times.
    const preferences = this.preferences(moments)
    const profile = profileOf({ moments, events, dated, rates, options, style: this.styleFor(options), ...(preferences ? { preferences } : {}) })
    if (filled) {
      profile.fps = root.fps
      if (profile.shape === shapeOfCanvas(root.width, root.height)) Object.assign(profile, { width: root.width, height: root.height })
    }
    return profile
  }

  private async profiling(job: CreationJob, _signal: AbortSignal): Promise<void> {
    const { body } = job
    if (keepsCut(body)) return
    const project = this.needProject()
    const material = this.material()
    const { moments, events, dated } = material
    if (!moments.some(m => m.usable)) throw new CreationRefused('no_usable')
    const root = rootOf(project)
    const preferences = body.refine || hasContent(project) || this.deps.store.versions(project.project_id).length ? undefined : this.preferences(moments)
    if (preferences) body.options = { ...body.options, captions: body.options.captions || preferences.captions, ...(preferences.shape && !body.options.shape ? { shape: preferences.shape } : {}) }
    const profile = this.profileFor(material, body.options)
    if (!hasContent(project) && (root.width !== profile.width || root.height !== profile.height || root.fps.num !== profile.fps.num || root.fps.den !== profile.fps.den)) {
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

  /** Each telling that the footage supports, the best first. The list has the most different ones before their near copies. */
  private candidates(material: Material, profile: ProjectProfile, options: CreationOptions, kept: readonly KeptClip[], music: { beats_us: number[] } | null, concept: Concept | null) {
    const { moments, events, scenes } = material
    const files = new Set(moments.filter(m => m.usable).map(m => m.media_id)).size
    const all = directionsFor(profile, { events, scenes }).filter(d => d.id === 'journey' || !this.deps.without?.has('directions'))
    const chosen = all.filter(d => d.id === options.direction)
    const make = (direction: (typeof all)[number], style: (typeof STYLES)[number], plan: Concept | null) => {
      const inPlan = plan && [...plan.order.flatMap(id => events.filter(e => e.id === id)), ...events.filter(e => !plan.order.includes(e.id))]
      const list = inPlan ? inPlan.map((e, index) => ({ ...e, index })) : events
      const sequence = makeSequence({
        moments, events: list, scenes, motivated: !this.deps.without?.has('motivated_lengths'), variety: !this.deps.without?.has('variety'), direction, profile: inPlan ? { ...profile, chronological: true } : profile, style, seed: options.seed, people: options.people, kept,
        ...(plan ? { ends: plan } : {}), ...(music ? { beats_us: music.beats_us } : {}),
        blueprint: n => {
          const base = directed(blueprintOf(profile, list, n), direction)
          return inPlan ? { ...base, chronological: true, coverage: base.coverage.map(c => c.need !== 'unavailable' && plan.order.includes(list[c.event]!.id) ? { ...c, need: 'required' as const } : c) } : base
        },
      })
      return { sequence, direction: direction.id, plan, usual: style === STYLES[0], score: scoreOf(sequence, files, []) + (plan ? PLANNED_TELLING : direction.id === 'journey' ? USUAL_TELLING : 0) - (music || !options.music ? 0 : MOST_SILENCE_COST * this.silenceIn(sequence, material, profile)) }
    }
    const list = (chosen.length ? chosen : all).flatMap(d => (d.id === 'journey' || chosen.length ? STYLES : STYLES.slice(0, 1)).map(style => make(d, style, null)))
    if (concept && !chosen.length) list.push(make(all.find(d => d.id === concept.direction) ?? all[0]!, STYLES[0]!, concept))
    return diverse(list.filter(c => c.sequence.shots.length), undefined, c => c.score + (c.usual ? USUAL_PACE : 0))
  }

  private bedsOf(shots: readonly BedShot[], { moments, events, scenes }: Material) {
    if (this.deps.without?.has('sound_beds')) return new Map<number, never>()
    return bedsFor(shots, moments, this.relation(events, scenes))
  }

  /** Two moments of the same file, scene or event. */
  private relation(events: Material['events'], scenes: Material['scenes']): (a: EditorialMoment, b: EditorialMoment) => boolean {
    const eventOf = new Map(events.filter(e => e.firm).flatMap(e => e.moments.map(m => [m.media_id, e.id] as const)))
    const same = (at: ReadonlyMap<string, unknown>, a: string, b: string) => at.has(a) && at.get(a) === at.get(b)
    return (a, b) => a.media_id === b.media_id || same(scenes, a.media_id, b.media_id) || same(eventOf, a.media_id, b.media_id)
  }

  private silenceIn({ shots }: Sequence, material: Material, { fps }: ProjectProfile): number {
    const placed = shots.map(s => ({ ...s, length_us: frameToUs(s.frames, fps) }))
    return silentShare(placed, this.bedsOf(placed, material))
  }

  /** What a listener hears in a cut of this project. `levels` comes from the finished video. */
  private soundOf(cutting: Cutting, moments: readonly EditorialMoment[], options: CreationOptions, levels: readonly number[] | null, voice: readonly number[] | null = null) {
    const library = this.deps.library()!
    const project = { ...this.needProject(), compositions: cutting.compositions, root_id: cutting.root_id }
    return continuityOf(sceneOf(project, {
      edited: this.deps.editor.getEdited(),
      speech: id => { const item = project.media_pool[id]; return item?.kind === 'Video' ? library.notesOf(item.file_hash_blake3).speech : [] },
      songs: id => { const item = project.media_pool[id]; return item ? songsIn(this.deps.store.signals(item.file_hash_blake3)?.kinds ?? null) : [] },
      level: (id, span) => moments.filter(m => m.media_id === id && overlapUs(m, span) > 0).sort((a, b) => overlapUs(b, span) - overlapUs(a, span))[0]?.loud_db ?? null,
    }), levels, { chosen: !options.music, voice })
  }

  /** The cut of the director. Clips of the user stay where they are, so then only the order of the plan counts. */
  private choiceFrom(plan: Plan | null | undefined, material: Material, profile: ProjectProfile, options: CreationOptions, kept: readonly KeptClip[], music: { beats_us: number[] } | null): Choice | null {
    if (!plan) return null
    if (kept.length) return this.candidates(material, profile, { ...options, direction: undefined }, kept, music, conceptFrom(plan, material.events)).find(c => c.plan) ?? null
    const exact = options.length_s !== undefined
    const hybrid = this.deps.without?.has('hybrid') ? null : optimize(plan, material, profile, {
      exact, beats_us: music?.beats_us, music: !!music || !options.music,
      important: sharedRequirements(material.events, []).map(r => r.event), kept: this.keptOf(material, profile),
    })
    if (hybrid) {
      this.deps.record?.({ kind: 'hybrid', blueprint: hybrid.plan, changes: hybrid.changes, refused: hybrid.refused, unmet: hybrid.unmet })
      return { sequence: hybrid.sequence, direction: 'journey', plan: null, usual: true, score: 0, changes: hybrid.changes }
    }
    const sequence = sequenceOf(plan, material, profile, exact, music?.beats_us)
    return sequence && { sequence, direction: 'journey', plan: null, usual: true, score: 0 }
  }

  /** The cut that follows the sentences of the user, or null without a story of the user. */
  private async toldFrom(material: Material, profile: ProjectProfile, options: CreationOptions, avoid?: ReadonlySet<string>): Promise<Choice | null> {
    if (!options.told?.length) return null
    const { media_pool } = this.needProject()
    const lines = options.told.map(({ text, voice }) => ({ text, ...(voice && media_pool[voice.media_id] ? voice : {}) }))
    const found = await Promise.all(lines.map(l => this.deps.library()!.nearness(l.text)))
    const told = tell(lines, found.map(f => f.parts), material, profile, options.length_s !== undefined, avoid)
    if (!told) throw new CreationRefused('story_short')
    this.deps.record?.({ kind: 'told', lines, near: found, steps: told.steps, shots: told.sequence.shots.map(s => ({ moment: s.moment.id, src_in_us: s.src_in_us, frames: s.frames })) })
    return { sequence: told.sequence, direction: 'journey', plan: null, usual: true, score: 0, steps: told.steps, unseen: found.flatMap((f, i) => f.seen ? [] : [i + 1]) }
  }

  /** The worst share of the subject that a crop of each file kept, as far as the app made one for this shape. */
  private keptOf({ moments }: Material, canvas: { width: number; height: number }): Map<string, number> {
    const out = new Map<string, number>()
    for (const [key, n] of this.keeps) {
      const media = moments.find(m => key.startsWith(m.media_id))?.media_id
      if (media && key.endsWith(shapeKey(canvas))) out.set(media, Math.min(n, out.get(media) ?? 1))
    }
    return out
  }

  /** A change of a directed video goes to the director again. */
  private async directAgain({ body }: CreationJob, material: Material, profile: ProjectProfile, music: { bpm: number | null } | null, signal: AbortSignal): Promise<void> {
    const { refine } = body
    if (!refine || refine.kind === 'enhance' || body.plan !== undefined) return
    const project = this.needProject()
    const versions = this.deps.store.versions(project.project_id)
    const now = this.latest(versions, versions.find(v => v.info.fingerprint === timelineMark(project))?.id ?? null)?.info.plan
    if (!now) return
    if (KEEPS_PLAN.includes(refine.kind)) { body.plan = now; return }
    const director = this.director()
    try {
      if (!director) throw new Error('The video service is off.')
      body.plan = await this.planFor(director, material, profile, body.options, music, wishOf(refine) || 'Use the new rhythm.', signal)
      if (!body.plan) throw new Error('The answer of the video service has no use.')
    } catch (e) {
      if (signal.aborted) throw new Interrupted()
      console.warn('[creation] the video service did not direct the change', e)
      body.plan = null
      body.notes.push({ code: 'not_directed', value: 0 })
    }
  }

  private async selecting(job: CreationJob, signal: AbortSignal): Promise<void> {
    const { body } = job
    if (body.refine?.kind === 'captions') {
      body.captions = body.refine.on ? this.deps.editor.getClips().flatMap(c => this.linesIn(c.media_id, c.src_in_us, c.t_end_us - c.t_start_us).map(l => ({ text: l.text, start_us: c.t_start_us + l.start_us, end_us: c.t_start_us + l.end_us }))) : []
      return
    }
    if (body.refine?.kind === 'look') { body.touch = { look: body.refine.look }; return }
    if (body.refine?.kind === 'title') { body.touch = { title: body.refine.text }; return }
    const material = this.material()
    if (keepsCut(body)) { await this.selectSwap(job, material, signal); return }
    const profile = body.profile!
    const { moments, events } = material
    const kept = this.kept(moments, material.clips, profile.fps)
    if (kept.length) body.notes.push({ code: 'kept_clips', value: kept.length })
    const music = body.options.music ? await this.chooseMusic(profile, moments) : null
    if (body.options.told) { if (kept.length) throw new CreationRefused('told_edited') } else await this.directAgain(job, material, profile, music, signal)
    const now = body.refine?.kind === 'variation' ? new Set(this.placed(this.deps.editor.getClips(), moments, material.clips).map(p => p.moment.id)) : undefined
    const choice = await this.toldFrom(material, profile, body.options, now) ?? this.choiceFrom(body.plan, material, profile, body.options, kept, music)
    const rated = choice ? [choice] : this.candidates(material, profile, body.options, kept, music, body.concept ?? null)
    if (choice?.unseen?.length) body.notes.push({ code: 'line_unseen', value: choice.unseen[0]! })
    const pick = rated[body.options.seed % Math.max(1, rated.length)]
    if (!pick) throw new CreationRefused('no_usable')
    const best = pick.sequence
    body.hybrid = choice?.changes ? { changes: choice.changes } : null
    body.direction = pick.direction
    body.directions = directionsFor(profile, material).map(d => d.id)
    this.deps.record?.({ kind: 'candidates', without: [...this.deps.without ?? []], content: Object.fromEntries(material.clips.map(c => [c.hash, contentOfClip(c).kind])), options: body.options, profile, events: events.map(e => ({ id: e.id, firm: e.firm, files: [...new Set(e.moments.map(m => m.hash))] })), concept: body.concept ?? null,
      chosen: rated.indexOf(pick), list: rated.map(c => ({ direction: c.direction, planned: !!c.plan, score: c.score, missing: c.sequence.missing_events.length, shots: c.sequence.shots.map(s => ({ moment: s.moment.id, role: s.role, src_in_us: s.src_in_us, frames: s.frames })) })) })
    if (Math.abs(best.frames - best.target) >= 1) body.notes.push({ code: 'length_short', value: seconds(frameToUs(best.frames - best.target, profile.fps)) })
    body.story = requirementsOf(best.coverage, events)
    body.cut = await this.cutOf(best, profile, music, body.options.captions, signal, undefined, choice?.steps)
  }

  private async chooseMusic({ target_us, shot_us }: Pick<ProjectProfile, 'target_us' | 'shot_us'>, moments: readonly EditorialMoment[]) {
    const library = this.deps.library()!
    const shots = moments.filter(m => m.usable)
    const talk = shots.filter(m => m.speech.length).length / Math.max(1, shots.length)
    const isSong = (m: MediaItem) => !this.deps.store.fact(cutSong(m.file_hash_blake3)) && !this.deps.store.fact(voiceOf(m.file_hash_blake3))
    if (!library.music().some(isSong)) await this.bringSong({ target_us, shot_us, talk })
    const items = library.music().filter(m => (m.metadata.duration_us ?? 0) > 3_000_000 && isSong(m))
      .sort((a, b) => Math.min(b.metadata.duration_us!, target_us) - Math.min(a.metadata.duration_us!, target_us))
    let best: { media_id: string; parts: SongPart[]; beats_us: number[]; bpm: number | null; fit: number } | null = null
    for (const item of items.slice(0, MOST_MUSIC)) {
      try {
        const { beats_us, bpm } = await library.beats(item.id)
        const length_us = item.metadata.duration_us!
        const samples = await this.deps.sound(item)
        const known = this.deps.songs ? await songFacts(item.path_abs, item.file_hash_blake3, { ...this.deps.songs, samples: async () => samples, ...this.songStore() }) : null
        const fit = fitOf({ length_us, bpm, loud: loudnessOf(samples), sung: known?.sung ?? null }, { target_us, shot_us, talk })
        if (best && fit <= best.fit) continue
        best = { media_id: item.id, fit, bpm: bpm ?? null, ...fitSong(samples, beats_us, length_us, target_us) }
      } catch (e) { console.warn('[creation] this music cannot be read', e) }
    }
    return best
  }

  private songStore(): Pick<SongDeps, 'known' | 'remember'> {
    return { known: h => this.deps.store.fact(`song:${h}`), remember: (h, facts) => { this.deps.store.setFact(`song:${h}`, facts) } }
  }

  /** A song of several parts becomes one new file, because a layer that starts under a clip stops the user from closing a gap there. */
  private async songOf({ media_id, parts }: NonNullable<Awaited<ReturnType<CreationEngine['chooseMusic']>>>, signal: AbortSignal): Promise<{ media_id: string; src_in_us: number; length_us: number }> {
    const item = this.needProject().media_pool[media_id]!
    const plain = { media_id, src_in_us: parts[0]!.src_in_us, length_us: item.metadata.duration_us! }
    if (parts.length < 2 || !this.deps.joinSong) return plain
    try {
      const file = await this.deps.joinSong(item, parts, signal)
      const id = await this.deps.importFile(file)
      const { file_hash_blake3, metadata } = this.needProject().media_pool[id]!
      this.deps.store.setFact(cutSong(file_hash_blake3), true)
      return { media_id: id, src_in_us: 0, length_us: metadata.duration_us! }
    } catch (e) {
      if (signal.aborted) throw new Interrupted()
      console.warn('[creation] the song stays in one piece', e)
      return plain
    }
  }

  private async bringSong(wish: Parameters<typeof fitOf>[1]): Promise<void> {
    const { store, songs, exists } = this.deps
    const folder = store.fact<string>('music_folder')
    if (!folder || !songs || !exists(folder)) return
    try {
      const file = await songFrom(folder, wish, { ...songs, ...this.songStore() })
      if (file) await this.deps.importFile(file)
    } catch (e) { console.warn('[creation] the music folder cannot be read', e) }
  }

  /** What a person says in a part of a file. A phrase has no word times, so a cut phrase gives its words by their share of the time. */
  private linesIn(media_id: string, src_in_us: number, length_us: number): CaptionLine[] {
    const item = this.needProject().media_pool[media_id]
    if (item?.kind !== 'Video') return []
    return captionLines(this.deps.library()!.notesOf(item.file_hash_blake3).speech, src_in_us, length_us)
  }

  private readonly keeps = new Map<string, number>()

  /** The plan behind the cut that the second look makes now. */
  private planned: Plan | null = null

  private lookNow(): Look {
    const { profile, options } = this.active?.job.body ?? this.study!.job.body
    if (options.look) return LOOKS[options.look]
    if (this.planned) return LOOKS[this.planned.look]
    const like = profile?.look
    if (!like) return LOOKS.natural
    const part = (key: 'contrast' | 'saturation') => Math.round(Math.max(-MOST_COLOR, Math.min(MOST_COLOR, (like[key] / CALM_COLOR[key] - 1) * 40)) * like.strength)
    return { contrast: part('contrast'), saturation: part('saturation') }
  }

  private titleNow(): string | undefined { return (this.active?.job.body ?? this.study?.job.body)?.options.title }

  private async cutOf(sequence: Sequence, profile: ProjectProfile, music: Awaited<ReturnType<CreationEngine['chooseMusic']>>, captions: boolean, signal: AbortSignal, count = (done: number, total: number) => { this.count(done, total) }, steps: readonly ToldStep[] = []): Promise<Cut> {
    const voices = steps.flatMap(s => s.voice ? [s.voice] : [])
    const shots: CutShot[] = []
    const duck: NonNullable<Cut['music']>['duck'] = []
    let frame = 0
    let talked = true
    let lingered = -1
    let heard = false
    let loudBefore = -90
    let leads = 0
    let day: number | null = null
    for (const s of sequence.shots) {
      if (signal.aborted) throw new Interrupted()
      count(shots.length, sequence.shots.length)
      frame = s.start ?? frame
      const start_us = frameToUs(frame, profile.fps)
      frame += s.frames
      const length_us = frameToUs(frame, profile.fps) - start_us
      const phrases = s.moment.speech.map(p => ({ start_us: Math.max(p.start_us, s.src_in_us) - s.src_in_us, end_us: Math.min(p.end_us, s.src_in_us + length_us) - s.src_in_us })).filter(p => p.end_us - p.start_us > 300_000)
      const talks = phrases.length > 0
      if (music) for (const p of phrases) {
        const last = duck.at(-1)
        if (last && start_us + p.start_us - last.end_us < SHORT_PAUSE_US) last.end_us = start_us + p.end_us
        else duck.push({ start_us: start_us + p.start_us, end_us: start_us + p.end_us })
      }
      const before = shots.at(-1)
      const loud = s.moment.loud_db ?? -90
      const early = { start_us: s.src_in_us - LEAD_US, end_us: s.src_in_us }
      const bridge = before && !talked && shots.length - lingered >= CUTS_BETWEEN_LINGERS
      const lead = bridge && leads < MOST_LEADS && !this.deps.without?.has('early_sound') && !s.keep && !before.keep && s.start === undefined && !s.moment.still && loud > QUIETEST_LINGER_DB && (talks || loud > loudBefore + LOUDER_DB)
        && early.start_us >= s.moment.room.start_us && !s.moment.speech.some(p => overlapUs(p, early) > 0)
      if (lead) { leads++; lingered = shots.length } else if (bridge && !talks && heard) { before.linger_us = LINGER_US; lingered = shots.length }
      talked = talks
      loudBefore = loud
      heard = s.moment.loud_db !== null && s.moment.loud_db > QUIETEST_LINGER_DB
      const others = [...shots, ...sequence.shots.slice(shots.length + 1).map(o => ({ media_id: o.moment.media_id, src_in_us: o.src_in_us, length_us: frameToUs(o.frames, profile.fps) }))]
      shots.push({ ...(lead ? { lead_us: LEAD_US } : {}), ...await this.shotOf(s.moment, s.src_in_us, length_us, profile, !!music && !talks, s.keep, captions, others), ...(s.start === undefined ? {} : { start_us }), ...(day !== null && s.moment.captured_ms !== null && !s.keep && s.moment.captured_ms - day > NEW_CHAPTER_MS ? { dissolve: true } : {}) })
      day = s.moment.captured_ms
    }
    if (music) duck.push(...voices.map(v => ({ start_us: v.start_us, end_us: v.start_us + v.length_us })))
    this.matchShots(shots, sequence.shots.map(s => s.moment))
    if (!music) for (const [i, bed] of this.bedsOf(sequence.shots.map((s, n) => ({ ...s, length_us: shots[n]!.length_us })), this.material())) shots[i]!.bed = bed
    if (!music) this.letSongsGoOn(shots, sequence.shots)
    return { title: this.titleNow(), width: profile.width, height: profile.height, shots, fade_out_us: FADE_OUT_US,
      music: music && { ...await this.songOf(music, signal), gain_db: -4 + (profile.music_db ?? 0), duck: joined(duck) },
      ...(voices.length ? { narration: voices } : {}),
      ...(steps.length ? { told: steps.flatMap(s => s.voice ? [] : wordsOf(s)) } : {}) }
  }

  private letSongsGoOn(shots: CutShot[], planned: Sequence['shots']): void {
    if (this.deps.without?.has('place_music')) return
    const { events, scenes } = this.material()
    for (const [i, { from, ...song }] of songsThatGoOn(planned.map((s, n) => ({ moment: s.moment, src_in_us: s.src_in_us, length_us: shots[n]!.length_us, fixed: !!s.keep || s.start !== undefined })), this.relation(events, scenes))) {
      const first = shots[from]!
      Object.assign(shots[i]!, { bed: { ...song, gain_db: first.sound_db ?? 0 }, silent: true })
      for (const s of [first, shots[i]!]) delete s.linger_us
      delete shots[i]!.lead_us
    }
  }

  private matchShots(shots: CutShot[], moments: readonly EditorialMoment[]): void {
    if (this.deps.without?.has('shot_match')) return
    const { events, scenes } = this.material()
    const related = this.relation(events, scenes)
    const light = matchLight(shots.map((s, i) => ({ light: moments[i]!.still ? null : moments[i]!.light, brightness: s.brightness ?? 0, fixed: !!s.keep })), (a, b) => related(moments[a]!, moments[b]!), LIGHT_LIMITS.most)
    light.forEach((amount, i) => { if (amount && !shots[i]!.keep) shots[i]!.brightness = amount; else delete shots[i]!.brightness })
  }

  private async shotOf(m: EditorialMoment, src_in_us: number, length_us: number, canvas: Pick<ProjectProfile, 'width' | 'height' | 'fps'>, underMusic: boolean, keep: string | null, captions: boolean, others?: ReadonlyArray<Pick<CutShot, 'media_id' | 'src_in_us' | 'length_us'>>): Promise<CutShot> {
    const shot: CutShot = { keep, media_id: m.media_id, src_in_us: m.still ? 0 : src_in_us, length_us }
    if (!keep) await this.cropFor(shot, m, canvas, others ?? this.deps.editor.getClips().map(c => ({ ...c, length_us: c.t_end_us - c.t_start_us })))
    if (captions) shot.captions = this.linesIn(m.media_id, shot.src_in_us, length_us)
    if (keep) return shot
    if (!m.still) await this.holdStill(shot, canvas)
    if (m.still) shot.zoom = STILL_ZOOM
    shot.look = this.lookNow()
    if (m.light !== null && !m.still) {
      const off = m.light < LIGHT_LIMITS.low ? LIGHT_LIMITS.low - m.light : m.light > LIGHT_LIMITS.high ? LIGHT_LIMITS.high - m.light : 0
      const amount = Math.round(Math.max(-LIGHT_LIMITS.most, Math.min(LIGHT_LIMITS.most, off / 2)))
      if (amount) shot.brightness = amount
    }
    if (m.loud_db !== null) shot.sound_db = Math.round((Math.max(-12, Math.min(9, CLIP_LEVEL_DB - m.loud_db)) + (underMusic ? UNDER_MUSIC_DB : 0)) * 10) / 10
    return shot
  }

  private async cropFor(shot: CutShot, m: EditorialMoment, canvas: { width: number; height: number }, others: ReadonlyArray<Pick<CutShot, 'media_id' | 'src_in_us' | 'length_us'>>): Promise<void> {
    if (!m.width || !m.height || Math.abs(m.width / m.height - canvas.width / canvas.height) <= 0.02) return
    const library = this.deps.library()!
    const { src_in_us, length_us } = shot
    const taken = others.filter(o => o.media_id === m.media_id).map(o => ({ start_us: o.src_in_us, end_us: o.src_in_us + o.length_us }))
    const framed = m.still ? null : await frameShot(m, src_in_us, length_us, canvas, taken, (start, length) => library.subjects(m.media_id, start, length)).catch(e => this.unseen(m, e))
    if (framed) {
      Object.assign(shot, framed)
      if (framed.kept && framed.kept.too_wide !== 'subject') this.keeps.set(keepKey(shot, canvas), framed.kept.subject)
      return
    }
    const times = m.still ? [0] : [0.2, 0.5, 0.8].map(part => Math.round(src_in_us + length_us * part))
    const points = (await library.focus(m.media_id, times).catch(e => this.unseen(m, e) ?? [])).flatMap(p => p ? [p] : [])
    const middle = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!
    if (points.length) shot.focus = { x: middle(points.map(p => p.x)), y: middle(points.map(p => p.y)) }
  }

  /** A shot that the app cannot measure in time stays as it is. */
  private async holdStill(shot: CutShot, canvas: Pick<ProjectProfile, 'width' | 'height' | 'fps'>): Promise<void> {
    const work = (this.active ?? this.study)!
    const item = this.needProject().media_pool[shot.media_id]
    const { width, height } = item?.metadata.video ?? {}
    if (!item || !this.deps.camera || this.deps.without?.has('stabilization') || work.job.body.options.steady === false || !width || !height) return
    const { src_in_us, length_us } = shot
    try {
      const camera = await this.deps.camera(item, { width, height }, src_in_us, length_us, canvas.fps, AbortSignal.any([work.abort.signal, AbortSignal.timeout(LONGEST_MEASURE_MS)]))
      const { steady, ...found } = await holdShot(shot, { width, height }, canvas, camera, () => this.deps.library()!.subjects(shot.media_id, src_in_us, length_us))
      if (steady) shot.steady = steady
      this.deps.record?.({ kind: 'steady', media_id: shot.media_id, src_in_us, length_us, ...found, zoom: steady?.zoom ?? null })
    } catch (e) { if (!work.abort.signal.aborted) console.warn('[creation] the app could not measure the camera', e) }
  }

  /** The files whose subject the app could not look for. Their crop stays in the middle. */
  private readonly blind = new Set<string>()
  private unseen(m: EditorialMoment, e: unknown): null {
    console.warn('[creation] the picture analysis gave no subject', e)
    this.blind.add(m.media_id)
    return null
  }

  /** Finds other pictures for one clip. For the opening, only a clearly stronger moment counts. */
  private async selectSwap(job: CreationJob, { moments, clips }: Material, signal: AbortSignal): Promise<void> {
    const { body } = job
    const timeline = this.deps.editor.getClips()
    body.story = this.storyNow(this.needProject().project_id)
    const index = body.refine!.kind === 'ending' ? timeline.length - 1 : body.refine!.kind === 'replace' ? timeline.findIndex(c => c.id === (body.refine as { clip: string }).clip) : 0
    const clip = timeline[index]
    if (!clip) throw new CreationRefused('no_video')
    if (clip.locked) throw new CreationRefused('locked')
    const { story } = body as { story: Requirement[] }
    const why = body.refine!.kind === 'replace' ? 'asked' : 'better'
    const canvas = rootOf(this.needProject())
    const music = canvas.tracks.some(t => t.layers.some(l => l.params.kind === 'Audio' && l.params.role === 'music'))
    const lay = async (list: ReturnType<CreationEngine['repairs']>) => { body.swap = await this.swapsOf(list, music, body.options.captions); if (signal.aborted) throw new Interrupted() }
    if (body.refine!.kind === 'opening') {
      const plan = this.betterOpening(timeline, moments, clips, story)
      if (plan) { await lay(plan); return }
    }
    const found = body.refine!.kind === 'opening' ? null : this.findSwap(timeline, index, moments, clips, why, story)
    if (!found) {
      const length_us = clip.t_end_us - clip.t_start_us
      const shorter = timeline.map(c => c === clip ? { ...c, t_end_us: c.t_start_us + Math.min(length_us, USUAL_SHOT_US) } : c)
      const tooLong = this.findSwap(shorter, index, moments, clips, why, story) !== null
      body.notes.push(tooLong ? { code: 'no_long_shot', value: seconds(length_us) } : { code: 'no_better_shot', value: 0 })
      job.state = 'ready'
      return
    }
    await lay([{ clip: clip.id, shots: [{ moment: found.moment, src_in_us: found.src_in_us, length_us: clip.t_end_us - clip.t_start_us }] }])
  }

  private async swapsOf(list: ReadonlyArray<{ clip: string; shots: readonly Placed[] }>, music: boolean, captions: boolean): Promise<Swap[]> {
    const out: Swap[] = []
    const material = this.material()
    const now = this.placed(this.deps.editor.getClips(), material.moments, material.clips)
    const rest = this.deps.editor.getClips().flatMap((c, i) => list.some(l => l.clip === c.id) ? [] : [{ ...now[i]!, keep: c.id }])
    const fresh = list.flatMap(l => l.shots)
    const beds = music ? new Map() : this.bedsOf([...rest, ...fresh], material)
    for (const { clip, shots } of list) {
      const laid: CutShot[] = []
      for (const s of shots) {
        const bed = beds.get(rest.length + fresh.indexOf(s))
        laid.push({ ...await this.shotOf(s.moment, s.src_in_us, s.length_us, rootOf(this.needProject()), music, null, captions), ...(bed ? { bed: { ...bed, fade_in: true, fade_out: true } } : {}) })
      }
      out.push({ clip, shots: laid })
    }
    return out
  }

  /** The first seconds can also change with two shorter shots, a later highlight or another part of the same shot. */
  private betterOpening(timeline: ReturnType<EditorAdapter['getClips']>, moments: readonly EditorialMoment[], clips: readonly Clip[], story: readonly Requirement[]) {
    const { fps } = rootOf(this.needProject())
    const gaps = this.covers(story, timeline).missing.length
    const [plan] = openingsFor({
      timeline: this.placed(timeline, moments, clips), free: timeline.map((c, i) => !c.locked && (i === 0 || c.mine)), moments, section: SWAP_SECTIONS.opening,
      grid: us => frameToUs(Math.max(1, usToFrames(us, fps)), fps),
      allows: moves => this.covers(story, timeline.flatMap((c, i) => moves.find(m => m.index === i)?.shots.map(s => ({ media_id: s.moment.media_id, src_in_us: s.src_in_us, t_start_us: 0, t_end_us: s.length_us })) ?? [c])).missing.length <= gaps,
    })
    return plan ? plan.moves.map(m => ({ clip: timeline[m.index]!.id, shots: m.shots })) : null
  }

  /** The timeline as the search sees it. */
  private placed(timeline: ReturnType<EditorAdapter['getClips']>, moments: readonly EditorialMoment[], clips: readonly Clip[]): Placed[] {
    return timeline.map(c => {
      const length_us = c.t_end_us - c.t_start_us
      const span = { start_us: c.src_in_us, end_us: c.src_in_us + length_us }
      const same = moments.filter(m => m.media_id === c.media_id)
      const moment = same.reduce<EditorialMoment | undefined>((a, b) => !a || overlapUs(b.room, span) > overlapUs(a.room, span) ? b : a, undefined)
      return { moment: moment ?? unknownMoment(c.media_id, span, clips), src_in_us: c.src_in_us, length_us }
    })
  }

  /** Only the user can take the last shot of a required event out of the story, and then other shots of that event still come first. */
  private findSwap(timeline: ReturnType<EditorAdapter['getClips']>, index: number, moments: readonly EditorialMoment[], clips: readonly Clip[], why: 'better' | 'asked' | 'repair', story: readonly Requirement[]) {
    const at = this.placed(timeline, moments, clips)
    const role: Role = index === 0 ? 'opening' : index === timeline.length - 1 ? 'closing' : 'build'
    const section = SWAP_SECTIONS[role]
    const now = at[index]!
    const missing = (list: typeof timeline) => this.covers(story, list).missing.length
    const gaps = missing(timeline)
    const keepsStory = (r: { moment: EditorialMoment; src_in_us: number }) => missing(timeline.map((c, i) => i === index ? { ...c, media_id: r.moment.media_id, src_in_us: r.src_in_us } : c)) <= gaps
    const beside = [at[index - 1], at[index + 1]].flatMap(n => n ? [n.moment] : [])
    const inTime = betweenNeighbours(at, index)
    const all = replacementsFor({ moment: now.moment, length_us: now.length_us, role }, at, moments, beside, section).filter(r => why === 'asked' || inTime(r))
    const asked = () => all[0] ?? otherPartsFor(now.length_us, at, moments, beside, section)[0]
    const best = all.find(keepsStory) ?? (why === 'asked' ? asked() : undefined)
    if (!best || (why === 'better' && best.value < meritOf(now.moment, section, WEIGHTS) + BETTER_SHOT)) return null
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
    const draft = body.draft && this.deps.store.cutting(project.project_id, body.draft)
    if (body.draft) {
      if (!draft) throw new CreationRefused('The version is not there any more.')
      this.deps.editor.restore('Show the new version', draft)
      Object.assign(body, { laid: timelineMark(this.needProject()), version_id: body.draft })
      this.record(job)
      return
    }
    this.saveYours(project)
    if (body.touch) this.lastEdit = 'look' in body.touch ? this.deps.editor.look('Change the look', LOOKS[body.touch.look]) : this.deps.editor.title(body.touch.title ? 'Add a title' : 'Remove the title', body.touch.title)
    else if (body.captions) this.lastEdit = this.deps.editor.caption(body.captions.length ? 'Add captions' : 'Remove the captions', body.captions)
    else if (body.swap) this.lastEdit = this.deps.editor.swap(body.refine?.kind === 'opening' ? 'A stronger opening' : body.refine?.kind === 'ending' ? 'A better ending' : 'A different shot', body.swap)
    else this.lastEdit = this.deps.editor.recut('Make the video', body.cut!)
    body.laid = timelineMark(this.needProject())
    this.keepDraft(job)
  }

  private keepDraft(job: CreationJob): void {
    const { body } = job
    body.version_id ??= randomUUID()
    this.record(job)
    this.keep(this.needProject(), inBackground(body) ? 'enhanced' : body.refine ? 'refined' : 'draft', { id: body.version_id, name: body.plan?.title || body.concept?.title || null, body })
  }

  /** True when a crash came between the edit and its record. */
  private shows({ cut, swap, captions, touch }: JobBody): boolean {
    if (touch) return false
    if (captions) return rootOf(this.needProject()).tracks.some(t => t.role === 'Caption' && t.layers.length) === captions.length > 0
    const clips = this.deps.editor.getClips()
    const like = (c: (typeof clips)[number], s: CutShot) => c.media_id === s.media_id && (c.still || Math.abs(c.src_in_us - s.src_in_us) < 50_000)
    if (swap) return swap.every(s => s.shots.every(shot => clips.some(c => like(c, shot))) && !clips.some(c => c.id === s.clip))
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
      const canvas = rootOf(project)
      const keeps = new Map(this.deps.editor.getClips().flatMap(c => { const n = this.keeps.get(keepKey({ ...c, length_us: c.t_end_us - c.t_start_us }, canvas)); return c.mine && n !== undefined ? [[c.id, n] as const] : [] }))
      const findings = findingsOf(this.onTimeline(material.moments, material.clips), { missing: missing.length, scenes: material.scenes, kept: keeps })
      return { facts, issues, findings, score, frames, missing: missing.length, sound: this.soundOf(project, material.moments, body.options, facts.levels ?? null, facts.kinds?.speech ?? null) }
    }
    if (inBackground(body)) await this.revise(job, material, signal)
    let now = await look()
    let repairs = 0
    let limited = 0
    // The director saw the video, so the measurements do not exchange its shots.
    let swapping = !keepsCut(body) && !body.plan && !body.options.told
    for (let pass = 0; pass <= MOST_REPAIR_PASSES && timelineMark(this.needProject()) === body.laid; pass++) {
      const before = { compositions: this.needProject().compositions, root_id: this.needProject().root_id }
      const swaps = swapping && pass < MOST_REPAIR_PASSES ? this.repairs(now, material, story) : []
      const delta = swaps.length ? 0 : levelChange(now.facts, limited)
      if (!delta && !swaps.length) break
      while (this.deps.locked()) await wait(POLL_MS, signal)
      const mark = timelineMark(this.needProject())
      if (swaps.length) this.deps.editor.swap('Repair the video', await this.swapsOf(swaps, !!body.cut?.music, body.options.captions))
      if (delta) this.deps.editor.level('Set the sound level', delta)
      const laid = timelineMark(this.needProject())
      if (laid === mark) break
      body.laid = laid
      this.keepDraft(job)
      body.preview = await this.renderPreview(job, signal)
      this.record(job)
      const after = await look()
      const worse = after.score < now.score || burdenOf(after.findings) > burdenOf(now.findings) || after.missing > now.missing || after.frames !== now.frames  || after.sound.missing_us > now.sound.missing_us + 500_000 || (after.facts.lufs === null && now.facts.lufs !== null)
      this.deps.record?.({ kind: 'repair', pass, level: delta, swaps: swaps.map(s => ({ clip: s.clip, shots: s.shots.map(x => ({ moment: x.moment.id, src_in_us: x.src_in_us, length_us: x.length_us })) })), before: { score: now.score, findings: now.findings.map(f => f.code), issues: now.issues.map(i => i.code) }, after: { score: after.score, findings: after.findings.map(f => f.code), issues: after.issues.map(i => i.code) }, kept: !worse })
      if (worse) {
        this.deps.editor.restore('Take back a repair', before)
        body.laid = timelineMark(this.needProject())
        this.keepDraft(job)
        body.preview = await this.renderPreview(job, signal)
        if (!swaps.length) break
        swapping = false
        continue
      }
      repairs += swaps.length + (delta ? 1 : 0)
      limited += Math.max(0, delta - roomOf(now.facts))
      now = after
    }
    body.review = { score: now.score, issues: now.issues, lufs: now.facts.lufs, peak_db: now.facts.peak_db, repairs, editorial: now.findings, sound: now.sound }
    body.review.readiness = this.readiness(body.review, material, story)
    this.deps.record?.({ kind: 'readiness', ...body.review.readiness })
    if (now.missing) body.notes.push({ code: 'events_missing', value: now.missing })
    const silence = now.issues.find(i => i.code === 'music_short')
    if (silence) body.notes.push({ code: 'music_short', value: silence.value })
  }

  private readiness(review: CreationReview, material: Material, story: readonly Requirement[]): Readiness {
    const shots = this.onTimeline(material.moments, material.clips)
    const covered = this.covers(story, this.deps.editor.getClips())
    return readinessOf({
      review, story: { needed: covered.required.length, missing: covered.missing.length }, available: new Set(material.moments.filter(m => m.usable).map(m => m.media_id)).size,
      opening: shots[0]?.moment.scores.hook ?? null, ending: shots.at(-1)?.moment.scores.closing ?? null,
      shown: shots.map(s => ({ media: s.moment.media_id, length_us: s.length_us, still: s.moment.still, content: s.moment.content, living: s.moment.living, talks: s.moment.speech.some(p => overlapUs(p, { start_us: s.src_in_us, end_us: s.src_in_us + s.length_us }) > 300_000) })),
    })
  }

  /** The director watches its own draft and can change it, a small number of times. */
  private async revise(job: CreationJob, material: Material, signal: AbortSignal): Promise<void> {
    const { body } = job
    const director = this.director()
    const profile = body.profile!
    const exact = body.options.length_s !== undefined
    while (director && body.plan && (body.revisions ?? 0) < MOST_REVISIONS && !this.deps.editor.getClips().some(c => !c.mine) && timelineMark(this.needProject()) === body.laid) {
      body.revisions = (body.revisions ?? 0) + 1
      this.record(job)
      const music = body.options.music ? await this.chooseMusic(profile, material.moments) : null
      const footage = this.footage(material)
      const laid = this.shotsNow(material)
      const length_us = Math.max(0, ...this.deps.editor.getClips().map(c => c.t_end_us))
      let next: Plan | null = null
      try {
        next = footage.revisionOf(await director.ask(revisionPrompt(footage, body.plan, { profile, exact, music, laid }), REVISION_SCHEMA, { file: body.preview!, length_us }, signal), body.plan)
      } catch (e) {
        if (signal.aborted) throw new Interrupted()
        console.warn('[creation] the video service did not watch the draft', e)
        body.trouble = e instanceof Error ? e.message : String(e)
      }
      this.deps.record?.({ kind: 'revision', pass: body.revisions, plan: next, trouble: body.trouble ?? null })
      const choice = this.choiceFrom(next, material, profile, body.options, [], music)
      if (!next || !choice || this.isLike(choice.sequence)) return
      const cut = await this.cutOf(choice.sequence, profile, music, body.options.captions, signal)
      while (this.deps.locked()) await wait(POLL_MS, signal)
      if (timelineMark(this.needProject()) !== body.laid) return
      this.deps.editor.recut('Improve the video', cut)
      Object.assign(body, { plan: next, hybrid: choice.changes ? { changes: choice.changes } : null, cut, laid: timelineMark(this.needProject()), story: requirementsOf(choice.sequence.coverage, material.events) })
      this.keepDraft(job)
      body.preview = await this.renderPreview(job, signal)
      this.record(job)
    }
  }

  /** A small number of changes, each with one clear cause. A clip of the user never changes. */
  private repairs({ issues, findings }: { issues: ReturnType<typeof reviewTimeline>; findings: ReturnType<typeof findingsOf> }, { moments, clips }: Material, story: readonly Requirement[]): Array<{ clip: string; shots: Placed[] }> {
    const timeline = this.deps.editor.getClips()
    const out: Array<{ clip: string; shots: Placed[] }> = []
    const wrong = [
      ...issues.filter(i => ['black', 'poor', 'repeat', 'similar'].includes(i.code)).map(i => ({ layer: i.layer_id, how: 'other' })),
      ...(this.deps.without?.has('editorial_repairs') ? [] : findings).flatMap(f => f.code === 'cut_action' || f.code === 'cut_speech' ? [{ layer: f.layer_ids[0]!, how: 'slip' }] : f.code === 'lost_subject' ? [{ layer: f.layer_ids[0]!, how: 'other' }] : f.code === 'jump_cut' ? [{ layer: f.layer_ids[1]!, how: 'other' }] : f.code === 'weak_ending' ? [{ layer: f.layer_ids[0]!, how: 'better' }] : []),
    ]
    for (const { layer, how } of wrong) {
      const index = timeline.findIndex(c => c.id === layer)
      const clip = timeline[index]
      if (out.length >= MOST_REPAIRS) break
      if (!clip?.mine || clip.locked || out.some(o => o.clip === clip.id)) continue
      const now = timeline.map(c => { const o = out.find(x => x.clip === c.id)?.shots[0]; return o ? { ...c, media_id: o.moment.media_id, src_in_us: o.src_in_us } : c })
      const found = how === 'slip' ? this.slip(now, index, moments, clips) : this.findSwap(now, index, moments, clips, how === 'better' ? 'better' : 'repair', story)
      if (found) out.push({ clip: clip.id, shots: [{ moment: found.moment, src_in_us: found.src_in_us, length_us: clip.t_end_us - clip.t_start_us }] })
    }
    if (!out.length && !this.deps.without?.has('editorial_repairs') && timeline[0]?.mine && findings.some(f => f.code === 'weak_opening')) return this.betterOpening(timeline, moments, clips, story) ?? []
    return out
  }

  /** Another part of the same shot, so the movement or the phrase is whole. */
  private slip(timeline: ReturnType<EditorAdapter['getClips']>, index: number, moments: readonly EditorialMoment[], clips: readonly Clip[]) {
    const at = this.placed(timeline, moments, clips)
    const p = at[index]!
    if (p.length_us > p.moment.room.end_us - p.moment.room.start_us) return null
    const src_in_us = bestStart(p.moment, p.length_us)
    const span = { start_us: src_in_us, end_us: src_in_us + p.length_us }
    const faults = (s: Placed) => findingsOf([{ ...s, id: '', t_start_us: 0 }], { missing: 0, scenes: new Map(), kept: new Map() }).length
    if (faults({ ...p, src_in_us }) >= faults(p) || !betweenNeighbours(at, index)({ moment: p.moment, src_in_us }) || at.some((o, i) => i !== index && o.moment.media_id === p.moment.media_id && overlapUs(span, { start_us: o.src_in_us, end_us: o.src_in_us + o.length_us }) > 0)) return null
    return { moment: p.moment, src_in_us }
  }

  private async finishing(job: CreationJob): Promise<void> {
    const { body } = job
    const { project_id } = this.needProject()
    const blind = new Set(this.deps.editor.getClips().filter(c => this.blind.has(c.media_id)).map(c => c.media_id)).size
    if (blind) body.notes.push({ code: 'subject_unknown', value: blind })
    const version = this.deps.store.versions(project_id).find(v => v.id === body.version_id)
    if (version) this.deps.store.setInfo(project_id, version.id, { ...version.info, preview: body.preview, review: body.review, notes: body.notes })
    if (!inBackground(body)) return
    const material = this.material()
    const made = timelineMark(this.needProject()) === body.laid ? { cutting: this.needProject(), clips: this.deps.editor.getClips() } : null
    // The user knows the first video, so it stays on the timeline until the user takes the new one.
    if (timelineMark(this.needProject()) === body.laid) this.backTo(body.base)
    const assessed = version && made && timelineMark(this.needProject()) === body.base ? this.assessed({ id: version.id, source: sourceOf(body, 'local'), cutting: made.cutting, clips: made.clips, story: body.story ?? version.info.story ?? [], review: body.review }, material) : null
    const comparison = assessed && this.judge(assessed, material)
    // Each usable version stays, also when the app recommends the first one. Only a version with a fault goes away.
    if (assessed && !assessed.technicalValidity && comparison?.recommended && comparison.recommended !== body.version_id) { this.putBack(job, 'nothing_better'); return }
    Object.assign(body, { study: 'ready', better: body.version_id, comparison })
  }

  /** The new version next to the video on the timeline, both with what the app knows now about the footage. */
  private judge(made: CandidateAssessment, material: Material): Comparison {
    const project = this.needProject()
    const version = this.deps.store.versions(project.project_id).find(v => v.info.fingerprint === timelineMark(project))
    const source = !version || version.kind === 'yours' ? 'manual' : sourceOf(version.info, version.kind === 'enhanced' ? 'local' : 'baseline')
    const first = this.assessed({ id: version?.id ?? '', source, cutting: project, clips: this.deps.editor.getClips(), story: version?.info.story ?? [], review: version?.info.review ?? null }, material)
    const comparison = compare(first, made)
    this.deps.record?.({ kind: 'comparison', first, next: made, ...comparison })
    return comparison
  }

  private drafted(shots: Cut['shots']): Timeline {
    let at = 0
    return shots.map((s, i) => ({ id: `${i}`, media_id: s.media_id, still: false, src_in_us: s.src_in_us, t_start_us: at, t_end_us: at += s.length_us, mine: true, locked: false, placed: false }))
  }

  /** `story` is the own story of this version, because the timeline can show another version now. */
  private assessed({ id: versionId, source, cutting, clips, story, review }: { id: string; source: VersionSource; cutting: Cutting; clips: Timeline; story: readonly Requirement[]; review: CreationReview | null }, material: Material): CandidateAssessment {
    const now = this.needProject()
    const project = { ...now, compositions: cutting.compositions, root_id: cutting.root_id }
    const { fps } = rootOf(project)
    const shots = this.placed(clips, material.moments, material.clips).map((p, i) => ({ ...p, id: clips[i]!.id, t_start_us: clips[i]!.t_start_us }))
    const mine = this.deps.editor.getClips().filter(c => !c.mine)
    const coverage = versionCoverage({ shared: sharedRequirements(material.events, this.shown(mine)), story, parts: this.shown(clips), media: this.mediaHere() })
    const missing = coverage.shared.missing.length + coverage.narrative.missing.length
    const kept = new Map(clips.flatMap(c => { const n = this.keeps.get(keepKey({ ...c, length_us: c.t_end_us - c.t_start_us }, rootOf(project))); return n === undefined ? [] : [[c.id, n] as const] }))
    const issues = reviewTimeline(project, id => this.deps.library()!.segments(id))
    const known = this.deps.store.versions(now.project_id).find(v => v.info.fingerprint === timelineMark(now))
    const asked = this.optionsNow(this.deps.store.versions(now.project_id), known?.id ?? null).length_s
    const frames = usToFrames(Math.max(0, ...clips.map(c => c.t_end_us)), fps)
    return assess({
      versionId, source, shots: shots.length, frames, askedFrames: asked === undefined ? null : usToFrames(asked * 1e6, fps),
      leastFrames: usToFrames(mine.reduce((n, c) => n + c.t_end_us - c.t_start_us, 0), fps), mostFrames: this.mostFrames(material.moments, fps),
      score: this.valueOf(shots, material, issues, missing, fps),
      issues: [...issues, ...(review?.issues.filter(i => i.code === 'black') ?? [])],
      findings: findingsOf(shots, { missing, scenes: material.scenes, kept }), coverage,
      lostEdits: this.lostFrom(now, project),
      openingScore: shots[0]?.moment.scores.hook ?? null, endingScore: shots.at(-1)?.moment.scores.closing ?? null,
      subjectRetention: kept.size ? Math.min(...kept.values()) : null,
      sound: review?.sound ?? this.soundOf(cutting, material.moments, this.optionsNow(this.deps.store.versions(now.project_id), known?.id ?? null), null),
      rendered: review && { lufs: review.lufs, peak_db: review.peak_db },
    })
  }

  /** How many layers of the user are not the same in the other version. */
  private lostFrom(now: Project, other: Project): number {
    const edited = this.deps.editor.getEdited()
    const there = new Map(everyLayer(rootOf(other)).map(({ layer }) => [layer.id, layer]))
    return everyLayer(rootOf(now)).filter(({ layer }) => {
      if (!edited.has(layer.id)) return false
      const copy = there.get(layer.id)
      // The same number of frames at another place can be 1 microsecond longer.
      const length = layer.t_end_us - layer.t_start_us
      const rounded = copy && Math.abs(copy.t_end_us - copy.t_start_us - length) <= ROUNDING_US ? { ...copy, t_end_us: copy.t_start_us + length } : copy
      return !rounded || fingerprint(rounded) !== fingerprint(layer)
    }).length
  }

  /** Save the edits of the user as a version of their own before the app changes the timeline. */
  private saveYours(project: Project): void {
    if (!hasContent(project)) return
    const mark = timelineMark(project)
    if (this.deps.store.versions(project.project_id).some(v => v.info.fingerprint === mark)) return
    this.keep(project, 'yours', { name: null })
  }

  private keep(project: Project, kind: CreationVersion['kind'], { id = randomUUID(), name, body, clips = this.deps.editor.getClips() }: { id?: string; name: string | null; body?: JobBody; clips?: Parameters<CreationEngine['shown']>[0] }): string {
    const root = rootOf(project)
    const notes: CreationNote[] = body?.notes ?? []
    const { current } = this.state()
    const versions = this.deps.store.versions(project.project_id)
    const options = body?.options ?? this.optionsNow(versions, current)
    const steady = body?.cut ? body.cut.shots.some(s => s.steady) : !!this.latest(versions, current)?.info.steady || !!body?.swap?.some(s => s.shots.some(x => x.steady))
    const story = body?.story ?? this.storyNow(project.project_id)
    const edits = kind === 'yours' && this.deps.store.learning() ? this.editsNow(project) : undefined
    const directions: DirectionId[] = body?.directions ?? this.state().directions
    this.deps.store.addVersion({
      id, project_id: project.project_id, name, kind, cutting: { compositions: project.compositions, root_id: project.root_id },
      info: {
        length_us: Math.max(0, ...root.tracks.flatMap(t => t.layers.map(l => l.t_end_us))), width: root.width, height: root.height, clips: clips.length,
        preview: body?.preview ?? null, review: body?.review ?? null, notes, type: body?.profile?.type ?? null, options, fingerprint: timelineMark(project), media: body?.media ?? [], story, coverage: this.covers(story, clips),
        ...(body?.plan ? { plan: body.plan } : {}), ...(body?.plan && body.hybrid ? { hybrid: body.hybrid } : {}), ...(body?.replayed ? { replayed: true } : {}), ...(body?.direction ? { direction: body.direction } : {}), ...(directions.length ? { directions } : {}),
        ...(steady ? { steady } : {}), asked: body ? body.asked ?? {} : this.askedNow(), ...(edits ? { edits } : {}),
      },
    })
    return id
  }
}

const SWAP_SECTIONS = ((all: ReturnType<typeof sectionsFor>) => ({ opening: all[0]!, build: all[1]!, setting: all[1]!, highlight: all[1]!, closing: all[2]! }))(sectionsFor({ type: 'mixed', chronological: false, coverage: [], sections: SECTIONS.mixed }, 3)) satisfies Record<Role, Section>

function unknownMoment(media_id: string, span: { start_us: number; end_us: number }, clips: readonly Clip[]): EditorialMoment {
  const clip = clips.find(c => c.media_id === media_id)
  return {
    id: `${media_id}:${span.start_us}`, media_id, hash: clip?.hash ?? '', label: clip?.label ?? '', still: clip?.still ?? false, room: span, ...span, peak_us: span.start_us,
    scores: { technical: null, composition: null, motion: null, people: null, sound: null, hook: null, closing: null }, flags: [], usable: true, captured_ms: clip?.captured_ms ?? null,
    tags: [], text: [], faces: 0, print: null, shape: 'square', width: clip?.width ?? 0, height: clip?.height ?? 0, curve: null, speech: [], voices: null, songs: [], living: null, content: clip?.still ? 'still_photo' : 'unknown', light: null, loud_db: null, pan: null, actions: [], about: null, view: null, confidence: 0, version: 0,
  }
}
