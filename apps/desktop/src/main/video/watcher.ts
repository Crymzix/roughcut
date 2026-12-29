import { promises as fs } from 'node:fs'
import type { AssistantStore } from '../assistant/store'
import { costOf, ServiceRefused } from '../assistant/providers'
import type { WatchedReport } from '../../shared/creation'
import type { FootageLibrary, WatchableClip } from '../library/library'
import { MOST_LONGER, MOST_QUESTION } from '../creation/plan'
import { DIRECTOR_MODEL, VIDEO_CHANGED_EVENT, VIDEO_MODELS, VideoModelId, type VideoModel, type VideoState, type WatchEnd } from '../../shared/video'
import { GEMINI_URL, NoUse, PICTURES_PER_SECOND, ServiceBusy, type WatchRequest, type WatchService } from './gemini'
import { CLIP_SCHEMA, ClipNotes, clipPrompt, REPORT_PROMPT, REPORT_SCHEMA, VideoReport, WATCH_VERSION } from './prompts'

export const LONGEST_VIDEO_US = 120_000_000
const MOST_PARTS = 20
const REPORT_TOKENS = 6_000
const MOST_FAILURES_IN_A_ROW = 3
const PLAN_TOKENS = 24_000
const USUAL_PLAN = { input: 12_000, output: 6_000 }
const CHARACTERS_PER_TOKEN = 2
/** The most footage that the app sends for one automatic video. */
const MOST_FOR_ONE_US = 3_600_000_000
const AT_ONE_TIME = 4
const HOST = new URL(GEMINI_URL).host
/** Tokens for one picture and for one second of sound, from the video page of the service. */
const PICTURE_TOKENS = { usual: 66, most: 258 }
const SOUND_TOKENS = 32
/** From 12 January 2027, input that the service stores for reuse costs 25% more. */
const SAFETY = 1.25

export interface VideoDeps {
  store: AssistantStore
  library: () => Pick<FootageLibrary, 'watchable' | 'addNotes'> | null
  project: () => string | null
  key: () => string | null
  hasKey: () => boolean
  service: (key: string) => WatchService
  check: (key: string) => Promise<void>
  small: (file: string, start_us: number, end_us: number, signal: AbortSignal) => Promise<Buffer>
  /** The video on the timeline as an export makes it, in a file that is deleted after use. */
  render: (start_us: number, end_us: number, signal: AbortSignal) => Promise<string>
  send: (event: string, payload: unknown) => void
  waitsMs?: readonly number[]
  /** Only a test changes it. */
  director?: VideoModel['id']
  now?: () => Date
}

export interface Piece { clip: WatchableClip; parts: Array<{ start_us: number; end_us: number }> }

/** Neighbouring parts of one clip go in one request, so the model sees how they continue. */
export function piecesOf(clip: WatchableClip): Piece[] {
  const pieces: Piece[] = []
  for (const part of [...clip.parts].sort((a, b) => a.start_us - b.start_us)) {
    const last = pieces.at(-1)?.parts
    if (last && part.start_us === last.at(-1)!.end_us && last.length < MOST_PARTS && part.end_us - last[0]!.start_us <= LONGEST_VIDEO_US) last.push(part)
    else pieces.push({ clip, parts: [part] })
  }
  return pieces
}

const OVERLAP_US = 4_000_000
/** Parts that share some seconds, so the service sees each cut with its context. */
export function partsOf(length_us: number): Array<{ start_us: number; end_us: number }> {
  if (length_us <= LONGEST_VIDEO_US) return [{ start_us: 0, end_us: length_us }]
  const count = Math.ceil((length_us - OVERLAP_US) / (LONGEST_VIDEO_US - OVERLAP_US))
  const step = (length_us - OVERLAP_US) / count
  return Array.from({ length: count }, (_, i) => ({ start_us: Math.round(i * step), end_us: Math.round(i * step + step + OVERLAP_US) }))
}

const spanOf = ({ parts }: Piece) => ({ start_us: parts[0]!.start_us, end_us: parts.at(-1)!.end_us })
const outputLimit = (parts: number) => 2_000 + 400 * parts
const inputTokens = (seconds: number, picture: number) => Math.ceil(seconds * (PICTURES_PER_SECOND * picture + SOUND_TOKENS)) + 1_500

class End extends Error { constructor(readonly code: WatchEnd, readonly detail = '') { super(detail || code) } }
export class OverLimit extends Error {}

/** Sends small copies of videos to the video service, only with the permission of the user. */
export class VideoWatcher {
  private running: { abort: AbortController; label: string; done: number; total: number } | null = null
  private ended: VideoState['ended'] = null
  private failed: VideoState['failed'] = []

  constructor(private readonly deps: VideoDeps) {}

  private get directorModel(): VideoModel['id'] { return this.deps.director ?? DIRECTOR_MODEL }

  private now(): Date { return this.deps.now?.() ?? new Date() }
  private price(id = this.deps.store.videoModel()) { return VIDEO_MODELS.find(m => m.id === id)! }
  private usd(input: number, output: number, p = this.price()): number { return (input * p.input + output * p.output) / 1e6 }
  private most(seconds: number, output: number, text = '', p = this.price()): number { return this.usd((inputTokens(seconds, PICTURE_TOKENS.most) + text.length / CHARACTERS_PER_TOKEN) * SAFETY, output, p) }

  /** True only while the user allows it, with a key, and not in the profile that stays on this computer. */
  mayWatch(): boolean { return this.deps.store.videos() === 'allowed' && this.deps.store.profile() !== 'local' && this.deps.hasKey() }

  /** The user allows the service to direct each automatic video. */
  mayDirect(): boolean { return this.mayWatch() && this.deps.store.directs() }
  setDirects(on: boolean): void {
    if (on && !this.mayWatch()) throw new Error('Allow videos for Google Gemini first.')
    this.deps.store.setDirects(on)
    this.changed()
  }

  /** The unwatched pieces of these files, the best files first, inside the limit for one video. */
  private piecesFor(hashes: readonly string[]): Piece[] {
    const clips = new Map((this.deps.library()?.watchable() ?? []).map(c => [c.hash, c]))
    let left = MOST_FOR_ONE_US
    return hashes.flatMap(h => { const c = clips.get(h); return c ? piecesOf(c) : [] }).filter(p => {
      const { start_us, end_us } = spanOf(p)
      if (end_us - start_us > left) return false
      left -= end_us - start_us
      return true
    })
  }

  private mostForDirector(seconds: number): number { return this.usd((inputTokens(seconds, PICTURE_TOKENS.most) + MOST_QUESTION / CHARACTERS_PER_TOKEN) * SAFETY, PLAN_TOKENS, this.price(this.directorModel)) }

  /** What it costs to direct one video from these files: watch them, plan the cut, and watch two drafts. */
  directCost(hashes: readonly string[], length_us: number): { seconds: number; about_usd: number; most_usd: number } {
    const boss = this.price(this.directorModel)
    const draft = length_us / 1e6
    const cost = { seconds: 0, about_usd: this.usd(USUAL_PLAN.input, USUAL_PLAN.output, boss) + 2 * this.usd(USUAL_PLAN.input + inputTokens(draft, PICTURE_TOKENS.usual), USUAL_PLAN.output, boss),
most_usd: this.mostForDirector(0) + 2 * this.mostForDirector(draft * MOST_LONGER) }
    for (const piece of this.piecesFor(hashes)) {
      const { start_us, end_us } = spanOf(piece)
      const seconds = (end_us - start_us) / 1e6
      cost.seconds += seconds
      const watch = this.watchCost(seconds, piece.parts.length)
      cost.about_usd += watch.about_usd
      cost.most_usd += watch.most_usd
    }
    return cost
  }

  /** Watches footage for the director. A clip that fails stays without notes, but a refusal of the service stops the work. */
  async watchFor(hashes: readonly string[], signal: AbortSignal, progress: (done: number, total: number) => void): Promise<void> {
    while (this.running) { signal.throwIfAborted(); await new Promise(r => setTimeout(r, 500)) }
    signal.throwIfAborted()
    if (!this.mayDirect()) throw new Error('The user did not allow videos.')
    const stop = () => { this.stop() }
    signal.addEventListener('abort', stop, { once: true })
    try { await this.watchClips(this.piecesFor(hashes), AT_ONE_TIME, progress) } finally { signal.removeEventListener('abort', stop) }
    signal.throwIfAborted()
    if (this.ended) throw new Error(this.ended.detail || this.ended.code)
  }

  /** One question to the director, with a finished video or without one. */
  async direct(prompt: string, schema: Record<string, unknown>, video: { file: string; length_us: number } | null, signal: AbortSignal): Promise<unknown> {
    const project = this.deps.project()
    if (!project || !this.mayDirect()) throw new Error('The user did not allow videos.')
    const length_us = video?.length_us ?? 0
    const { answer } = await this.ask(project, video?.file ?? null, 0, length_us, this.mostForDirector(length_us / 1e6), { prompt, schema, max_tokens: PLAN_TOKENS, thinking: 'high' }, signal, this.directorModel)
    return answer
  }

  /** A wrong key must show before the user adds footage. */
  async checkKey(key: unknown): Promise<void> {
    if (typeof key !== 'string' || !key.trim()) throw new Error('Type the key first.')
    await this.deps.check(key.trim())
  }

  private watchCost(seconds: number, parts: number): { about_usd: number; most_usd: number } {
    return { about_usd: this.usd(inputTokens(seconds, PICTURE_TOKENS.usual), 500 + 150 * parts), most_usd: this.most(seconds, outputLimit(parts)) }
  }

  /** A typical video, for a user who has no footage in the app yet. */
  private example(): VideoState['example'] {
    const edit = this.directCost([], 30e6)
    const piece = this.watchCost(120, 20)
    return { about_usd: edit.about_usd + 5 * piece.about_usd, most_usd: edit.most_usd + 5 * piece.most_usd }
  }

  state(): VideoState {
    const { store } = this.deps
    const clips = this.deps.library()?.watchable() ?? []
    const pieces = clips.flatMap(piecesOf)
    const left = { clips: clips.filter(c => c.parts.length).length, seconds: 0, about_usd: 0, most_usd: 0 }
    for (const piece of pieces) {
      const { start_us, end_us } = spanOf(piece)
      const seconds = (end_us - start_us) / 1e6
      left.seconds += seconds
      const watch = this.watchCost(seconds, piece.parts.length)
      left.about_usd += watch.about_usd
      left.most_usd += watch.most_usd
    }
    const run = this.running
    return {
      host: HOST, permission: store.profile() === 'local' && store.videos() === 'allowed' ? 'ask' : store.videos(), has_key: this.deps.hasKey(), model: store.videoModel(), directs: this.mayDirect(), example: this.example(), left,
      watched_clips: clips.filter(c => !c.parts.length).length,
      running: run && { label: run.label, done: run.done, total: run.total }, ended: this.ended, failed: this.failed,
    }
  }

  private changed(): void { this.deps.send(VIDEO_CHANGED_EVENT, this.state()) }

  allow(allow: unknown): VideoState {
    if (typeof allow !== 'boolean') throw new Error('The answer must be yes or no.')
    const { store } = this.deps
    if (allow && !this.deps.hasKey()) throw new Error('Save a key for Google Gemini first.')
    store.setVideos(allow ? 'allowed' : 'declined')
    if (!allow) store.setDirects(false)
    if (allow && store.profile() === 'local') store.setProfile('balanced')
    if (!allow) this.stop()
    this.changed()
    return this.state()
  }

  chooseModel(id: unknown): VideoState {
    if (this.running) throw new Error('Stop the work with the videos first.')
    this.deps.store.setVideoModel(VideoModelId.parse(id))
    this.changed()
    return this.state()
  }

  profileChanged(): void {
    if (this.deps.store.profile() !== 'local') return
    this.deps.store.setVideos('ask')
    this.deps.store.setDirects(false)
    this.stop()
    this.changed()
  }

  stop(): VideoState { this.running?.abort.abort(); return this.state() }

  start(): VideoState {
    void this.watchClips().catch(e => console.warn('[video]', e))
    return this.state()
  }

  async watchClips(chosen?: Piece[], atOneTime = 1, progress?: (done: number, total: number) => void): Promise<void> {
    if (this.running) throw new Error('The app watches videos already.')
    if (!this.mayWatch()) throw new Error('The user did not allow videos.')
    const project = this.deps.project()
    const library = this.deps.library()
    if (!project || !library) throw new Error('Open a project first.')
    const pieces = chosen ?? library.watchable().flatMap(piecesOf)
    const run = this.running = { abort: new AbortController(), label: pieces[0]?.clip.label ?? '', done: 0, total: pieces.length }
    this.ended = null
    this.failed = []
    this.changed()
    let inARow = 0
    try {
      const waiting = [...pieces]
      progress?.(0, pieces.length)
      const work = async () => { for (let piece = waiting.shift(); piece; piece = waiting.shift()) {
        run.label = piece.clip.label
        this.changed()
        if (this.deps.project() !== project) throw new End('project_changed')
        try {
          const notes = await this.watchPiece(project, piece, run.abort.signal)
          library.addNotes(piece.clip.hash, `${this.deps.store.videoModel()}/${WATCH_VERSION}`, notes)
          inARow = 0
        } catch (e) {
          if (run.abort.signal.aborted) throw new End('stopped')
          if (e instanceof End) throw e
          if (e instanceof OverLimit) throw new End('month_limit')
          const error = e instanceof Error ? e.message : String(e)
          if (e instanceof ServiceRefused) throw new End('service', error)
          this.failed.push({ label: piece.clip.label, error })
          if (++inARow === MOST_FAILURES_IN_A_ROW) throw new End('failed', error)
        }
        run.done++
        progress?.(run.done, run.total)
      } }
      await Promise.all(Array.from({ length: Math.min(atOneTime, pieces.length) }, () => work().catch(e => { run.abort.abort(); throw e })))
    } catch (e) {
      this.ended = e instanceof End ? { code: e.code, detail: e.detail } : { code: 'failed', detail: e instanceof Error ? e.message : String(e) }
    } finally {
      this.running = null
      this.changed()
    }
  }

  private async watchPiece(project: string, piece: Piece, signal: AbortSignal) {
    const { start_us, end_us } = spanOf(piece)
    const at = (us: number) => (us - start_us) / 1e6
    const json = await this.ask(project, piece.clip.path, start_us, end_us, Infinity, {
      prompt: clipPrompt(piece.parts.map(p => ({ from_s: at(p.start_us), to_s: at(p.end_us) }))), schema: CLIP_SCHEMA, max_tokens: outputLimit(piece.parts.length),
    }, signal)
    const { parts } = ClipNotes.parse(json.answer)
    return piece.parts.map((part, i) => {
      const n = parts.find(p => p.part === i + 1)
      if (!n?.shows) throw new Error('The service did not describe each part of this video.')
      const best = Math.round(start_us + n.best_s * 1e6)
      const inside = best >= part.start_us && best <= part.end_us
      return { ...part, note: { text: n.shows, sound: n.sound, problem: n.problem, best_us: inside ? best : Math.round((part.start_us + part.end_us) / 2), opening: Math.round(n.opening), ending: Math.round(n.ending) } }
    })
  }

  /** The finished video, for the assistant. `limit_usd` is what the message of the user can still cost. */
  async watchTimeline(start_us: number, end_us: number, limit_usd: number, signal: AbortSignal): Promise<{ report: VideoReport }> {
    const project = this.deps.project()
    if (!project || !this.mayWatch()) throw new Error('The user did not allow videos.')
    this.assertBudget((end_us - start_us) / 1e6, REPORT_TOKENS, limit_usd)
    const file = await this.deps.render(start_us, end_us, signal)
    try {
      const { answer } = await this.ask(project, file, 0, end_us - start_us, limit_usd, { prompt: REPORT_PROMPT, schema: REPORT_SCHEMA, max_tokens: REPORT_TOKENS }, signal)
      return { report: VideoReport.parse(answer) }
    } finally { await fs.rm(file, { force: true }) }
  }

  /** The most that a look at the whole video costs. */
  mostForVideo(length_us: number): number { return partsOf(length_us).reduce((n, p) => n + this.most((p.end_us - p.start_us) / 1e6, REPORT_TOKENS), 0) }

  /** The whole finished video, also a long one. The service sees a part again only after that part changed. */
  async watchVideo(length_us: number, mark: (start_us: number, end_us: number) => string, known: WatchedReport['sections'], signal: AbortSignal): Promise<WatchedReport> {
    const project = this.deps.project()
    if (!project || !this.mayWatch()) throw new Error('The user did not allow videos.')
    const sections: WatchedReport['sections'] = []
    const parts = partsOf(length_us)
    for (const { start_us, end_us } of parts) {
      const at = mark(start_us, end_us)
      const old = known.find(s => s.mark === at)
      if (old) { sections.push({ ...old, start_us, end_us, faults: old.faults.map(f => ({ ...f, at_us: f.at_us - old.start_us + start_us })) }); continue }
      const file = await this.deps.render(start_us, end_us, signal)
      try {
        const before = sections.at(-1)
        const prompt = parts.length === 1 ? REPORT_PROMPT : `${REPORT_PROMPT}\nThis is part ${sections.length + 1} of ${parts.length} of the video.${before ? ` The part before it shows: ${before.summary}` : ''}${sections.length + 1 < parts.length ? ' The video goes on after this part, so its end is not the end of the video.' : ''}`
        const { answer } = await this.ask(project, file, 0, end_us - start_us, Infinity, { prompt, schema: REPORT_SCHEMA, max_tokens: REPORT_TOKENS }, signal)
        const { faults, ...said } = VideoReport.parse(answer)
        sections.push({ mark: at, start_us, end_us, ...said, faults: faults.map(f => ({ at_us: start_us + Math.round(f.at_s * 1e6), fault: f.fault, advice: f.advice })).filter(f => f.at_us < end_us) })
      } finally { await fs.rm(file, { force: true }) }
    }
    return { reviewer: this.price().id, at: this.now().toISOString(), sections }
  }

  private assertBudget(seconds: number, output: number, limit_usd: number, text = '', p = this.price()): number {
    const { store } = this.deps
    const most = this.most(seconds, output, text, p)
    if (most > Math.min(limit_usd, store.settings().month_limit_usd - store.spentMonth(this.now()))) throw new OverLimit('This video can cost more than the spending limit.')
    return most
  }

  private async ask(project: string, file: string | null, start_us: number, end_us: number, limit_usd: number, request: Pick<WatchRequest, 'prompt' | 'schema' | 'max_tokens' | 'thinking'>, signal: AbortSignal, by?: VideoModel['id']): Promise<{ answer: unknown }> {
    const { store } = this.deps
    const model = this.price(by)
    const mp4 = file === null ? null : await this.deps.small(file, start_us, end_us, signal)
    const waits = this.deps.waitsMs ?? [5_000, 20_000]
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      if (!this.mayWatch()) throw new End('stopped')
      const most = this.assertBudget((end_us - start_us) / 1e6, request.max_tokens, limit_usd, request.prompt, model)
      const entry = store.reserve(project, 'gemini-video', model.id, most, this.now())
      const cost = (usage: NoUse['usage']) => usage ? costOf([usage], model.id, { model: { input: model.input, output: model.output, cache_read: model.input, cache_write: model.input }, fallback: null }) : most
      try {
        const { json, usage } = await this.deps.service(this.deps.key()!)({ ...request, model: model.id, mp4, signal })
        store.settle(entry, cost(usage))
        return { answer: json }
      } catch (e) {
        store.settle(entry, e instanceof ServiceRefused ? 0 : e instanceof NoUse ? cost(e.usage) : most)
        if (!(e instanceof ServiceBusy) || attempt >= waits.length) throw e
        await new Promise<void>((done, stop) => {
          const timer = setTimeout(() => { signal.removeEventListener('abort', off); done() }, waits[attempt])
          const off = () => { clearTimeout(timer); stop(new End('stopped')) }
          signal.addEventListener('abort', off, { once: true })
        })
      }
    }
  }

  close(): void { this.running?.abort.abort() }
}
