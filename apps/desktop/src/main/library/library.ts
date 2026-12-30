import { LAYERS, type Layer, type LayerView } from '../../shared/ai'
import { LIBRARY_CHANGED_EVENT, type LibraryQuery, type LibrarySearchResult, type LibraryStatus } from '../../shared/library'
import type { LibraryAi } from '../ai/local-models'
import type { MediaItem } from '../state/model'
import { findBeats, NO_BEATS, type Beats } from './beats'
import type { Phrase, Speech } from '../ai/speech'
import { makeLayer, wantedMaker, type DescriptionBody } from './layers'
import { Searcher } from './search'
import type { LayerJob, LibraryStore, PartNote, Segment, StoredSegment } from './store'
import { isUsable } from './usable'
import { VisionFailed, type Point, type SubjectFrame, type Vision } from './vision'

const LONGEST_SEGMENT_US = 8_000_000
const SUBJECT_LOOKS_KEPT = 200
const LEAST_ANSWERS = 0.5
const HASH = /^[0-9a-f]{64}$/

export interface Span { start_us: number; end_us: number }
interface SpanStats { brightness: number; motion: number; sharpness: number; flags: string[] }

export interface LibraryDeps {
  store: LibraryStore
  vision: Vision
  ai: LibraryAi
  /** The open project's media, or null with no project open. */
  pool: () => Record<string, MediaItem> | null
  shots: (item: MediaItem) => Promise<Span[]>
  stats: (item: MediaItem, spans: readonly Span[]) => Promise<SpanStats[]>
  /** Write the frame at each time into a picture file. The caller calls `dispose`. */
  frames: (item: MediaItem, timesUs: readonly number[]) => Promise<{ files: string[]; dispose: () => Promise<void> }>
  /** Small pictures at equal steps through one part of a video. The caller calls `dispose`. */
  strip: (item: MediaItem, startUs: number, lengthUs: number) => Promise<{ files: string[]; timesUs: number[]; dispose: () => Promise<void> }>
  /** The sound as mono samples at `BEAT_RATE`. */
  sound: (item: MediaItem) => Promise<Float32Array>
  /** True while something more important, such as an export, uses the computer. */
  busy: () => boolean
  send: (event: string, payload: unknown) => void
  idleMs?: number
}

/** Cut long shots into equal parts, so search can name a moment inside one long take. */
export function splitLong(spans: readonly Span[], longestUs = LONGEST_SEGMENT_US): Span[] {
  return spans.flatMap(({ start_us, end_us }) => {
    const parts = Math.max(1, Math.ceil((end_us - start_us) / longestUs))
    const at = (i: number) => Math.round(start_us + ((end_us - start_us) * i) / parts)
    return Array.from({ length: parts }, (_, i) => ({ start_us: at(i), end_us: at(i + 1) }))
  })
}

class Stopped extends Error {}

/** An analyzed video of the open project, with the usable parts that the video service has not watched. */
export interface WatchableClip { hash: string; label: string; path: string; parts: Span[] }

export class FootageLibrary {
  private running: { hash: string; label: string; layer: Layer | null; abort: AbortController } | null = null
  private loop: Promise<void> | null = null
  private closed = false
  private readonly looks = new Map<string, SubjectFrame[]>()

  private readonly searcher: Searcher

  constructor(private readonly deps: LibraryDeps) { this.searcher = new Searcher(deps.store, deps.vision, deps.ai) }

  /** Continue waiting jobs of the open project. */
  resume(): void {
    if (this.closed || this.loop) return
    this.loop = this.work()
      .catch(e => console.warn('[library] the job loop stopped', e))
      .finally(() => { this.loop = null })
  }

  /** `first` names files by content. The app looks at them in that order, and at no other file. */
  analyze(only?: readonly Layer[], first?: readonly string[]): LibraryStatus {
    const items = this.items()
    const hashes = [...items.keys()]
    this.deps.store.enqueue(hashes)
    this.deps.store.wantLayers(this.missing(first ? first.filter(h => items.has(h)) : hashes).filter(m => !only || only.includes(m.layer)))
    this.resume()
    this.changed()
    return this.status()
  }

  cancel(): LibraryStatus {
    this.deps.store.cancel([...this.items().keys()])
    this.running?.abort.abort()
    this.changed()
    return this.status()
  }

  status(): LibraryStatus {
    const items = this.items()
    const hashes = [...items.keys()]
    const { store } = this.deps
    const jobs = store.jobs(hashes)
    const layers = store.layerJobs(hashes)
    const possible = new Set(jobs.filter(j => j.state !== 'failed' && j.state !== 'cancelled').map(j => j.hash))
    const name = (hash: string) => labelOf(items.get(hash)!)
    const waits = (j: { state: string }) => j.state === 'queued' || j.state === 'running'
    const steps = [...jobs.map(j => ({ ...j, layer: null })), ...layers.filter(l => possible.has(l.hash))]
    return {
      total: items.size,
      analyzed: jobs.filter(j => j.state === 'done').length,
      queued: jobs.filter(waits).length,
      steps_done: steps.filter(s => s.state === 'done').length,
      steps_left: steps.filter(waits).length,
      running: this.running && items.has(this.running.hash) ? { label: this.running.label, layer: this.running.layer } : null,
      failed: steps.filter(s => s.state === 'failed').map(s => ({ label: name(s.hash), layer: s.layer, error: s.error ?? '' })),
      improvable: new Set(this.missing(jobs.filter(j => j.state === 'done').map(j => j.hash))
        .filter(m => !layers.some(l => l.state === 'failed' && l.hash === m.hash && l.layer === m.layer)).map(m => m.hash)).size,
      labels_available: this.deps.vision.available(),
    }
  }

  /** The layers that the models of this computer can add. */
  private missing(hashes: readonly string[]): LayerJob[] {
    const { store } = this.deps
    const routes = new Map(LAYERS.map(layer => [layer, this.deps.ai.route(layer)] as const))
    const ai = { route: (layer: Layer) => routes.get(layer)!, picturesPerDescription: () => this.deps.ai.picturesPerDescription() }
    const rows = byHash(store.makers(hashes))
    const jobs = byHash(store.layerJobs(hashes))
    return hashes.flatMap(hash => LAYERS.flatMap((layer): LayerJob[] => {
      const wanted = wantedMaker(ai, layer, rows.get(hash) ?? [])
      if (!wanted) return []
      const job = jobs.get(hash)?.find(j => j.layer === layer)
      return job?.wanted === wanted && job.state !== 'cancelled' && job.state !== 'failed' ? [] : [{ hash, layer, wanted }]
    }))
  }

  /** Each analysis step with its model and the real time it took on this computer. */
  layers(): LayerView[] {
    const use = this.deps.store.layerUse()
    return LAYERS.map(layer => {
      const route = this.deps.ai.route(layer)
      const { files = 0, average_ms = null } = use.find(u => u.layer === layer) ?? {}
      return { layer, model: route.ready ? route.name : route.model, off: route.ready ? null : route.off, files, average_ms }
    })
  }

  search(query: LibraryQuery, limit?: number): Promise<LibrarySearchResult> {
    return this.searcher.search(this.items(), query, limit)
  }

  nearness(text: string): ReturnType<Searcher['nearness']> { return this.searcher.nearness(this.items(), text) }

  /** The analyzed parts of one file, by media id. */
  segments(mediaId: string): StoredSegment[] {
    const hash = this.deps.pool()?.[mediaId]?.file_hash_blake3
    return hash && HASH.test(hash) ? this.deps.store.segments([hash]) : []
  }

  /** How far the first analysis and `layers` are, for the open project. */
  progress(layers: readonly Layer[]): { done: number; total: number } {
    const hashes = [...this.items().keys()]
    const jobs = this.deps.store.jobs(hashes)
    const usable = new Set(jobs.filter(j => j.state !== 'failed' && j.state !== 'cancelled').map(j => j.hash))
    const steps = [...jobs, ...this.deps.store.layerJobs(hashes).filter(j => layers.includes(j.layer) && usable.has(j.hash))]
    return { total: steps.length, done: steps.filter(j => j.state !== 'queued' && j.state !== 'running').length }
  }

  /** The files of the open project whose analysis failed, by content. */
  failures(): Map<string, string> {
    return new Map(this.deps.store.jobs([...this.items().keys()]).filter(j => j.state === 'failed').map(j => [j.hash, j.error ?? '']))
  }

  /** What the models of this computer wrote about one file earlier. */
  notesOf(hash: string): { speech: Phrase[]; transcribed?: boolean; moments: DescriptionBody['moments'] } {
    const rows = this.deps.store.layers([hash], false)
    const body = (layer: Layer) => rows.find(r => r.layer === layer)?.body
    return { speech: (body('speech') as Speech | undefined)?.phrases ?? [], transcribed: !!body('speech'), moments: (body('description') as DescriptionBody | undefined)?.moments ?? [] }
  }

  /** The picture vectors of one file, from the local picture model. */
  viewsOf(hash: string): Array<{ at_us: number; vector: Float32Array }> {
    const row = this.deps.store.layers([hash]).find(r => r.layer === 'pictures')
    const { at = [] } = (row?.body ?? {}) as { at?: number[] }
    const width = row?.vectors && at.length ? row.vectors.length / at.length : 0
    return Number.isInteger(width) && width > 0 ? at.map((at_us, i) => ({ at_us, vector: row!.vectors!.slice(i * width, (i + 1) * width) })) : []
  }

  /** What the video service said about the parts of one file. */
  watchedOf(hash: string): PartNote[] { return this.deps.store.notes([hash]) }

  /** How many of these files a local model could still look at. */
  unseen(layers: readonly Layer[], hashes: readonly string[]): number {
    return new Set(this.missing(hashes).filter(m => layers.includes(m.layer)).map(m => m.hash)).size
  }

  async focus(mediaId: string, timesUs: readonly number[]): Promise<Array<Point | null>> {
    const item = this.deps.pool()?.[mediaId]
    if (!item || !this.deps.vision.available()) return timesUs.map(() => null)
    const { files, dispose } = await this.deps.frames(item, timesUs)
    try { return await this.deps.vision.focus(files) } finally { await dispose() }
  }

  /** Where the subjects of a part of a video are over time, or null without the picture helper. Times without an answer are absent, and it fails when most of them are. */
  async subjects(mediaId: string, startUs: number, lengthUs: number): Promise<SubjectFrame[] | null> {
    const item = this.deps.pool()?.[mediaId]
    if (item?.kind !== 'Video' || !this.deps.vision.available()) return null
    const key = `${item.file_hash_blake3}:${startUs}:${lengthUs}`
    const known = this.looks.get(key)
    if (known) return known
    const { files, timesUs, dispose } = await this.deps.strip(item, startUs, lengthUs)
    try {
      const found = files.length ? await this.deps.vision.subjects(files) : []
      const frames = found.flatMap((f, i) => f.status === 'success' ? [{ t_us: timesUs[i]!, subjects: f.subjects }] : [])
      const problem = found.find(f => f.status === 'unknown')
      if (problem && frames.length < found.length * LEAST_ANSWERS) throw new VisionFailed(problem.code, problem.message)
      if (problem) return frames
      if (this.looks.size >= SUBJECT_LOOKS_KEPT) this.looks.delete(this.looks.keys().next().value!)
      this.looks.set(key, frames)
      return frames
    } finally { await dispose() }
  }

  watchable(): WatchableClip[] {
    const items = new Map([...this.items()].filter(([, item]) => item.kind === 'Video'))
    const segments = byHash(this.deps.store.segments([...items.keys()]))
    const notes = byHash(this.deps.store.notes([...items.keys()]))
    return [...items].flatMap(([hash, item]) => {
      const usable = (segments.get(hash) ?? []).filter(s => isUsable(s))
      const known = new Set(notes.get(hash)?.map(n => `${n.start_us}:${n.end_us}`))
      return usable.length ? [{ hash, label: labelOf(item), path: item.path_abs, parts: usable.filter(s => s.end_us > s.start_us && !known.has(`${s.start_us}:${s.end_us}`)).map(({ start_us, end_us }) => ({ start_us, end_us })) }] : []
    })
  }

  addNotes(hash: string, by: string, notes: readonly PartNote[]): void {
    if (this.closed) return
    this.deps.store.addNotes(hash, by, notes)
    this.searcher.forget(hash)
    this.changed()
  }

  /** The sound files of the open project. */
  music(): MediaItem[] {
    return Object.values(this.deps.pool() ?? {}).filter(item => item.kind === 'Audio')
  }

  async beats(mediaId: string): Promise<Beats> {
    const item = this.deps.pool()?.[mediaId]
    if (!item) return NO_BEATS
    const hash = HASH.test(item.file_hash_blake3) ? item.file_hash_blake3 : null
    const known = hash && this.deps.store.beats(hash)
    if (known) return known
    const found = await findBeats(await this.deps.sound(item))
    if (hash && !this.closed) this.deps.store.setBeats(hash, found)
    return found
  }

  close(): void {
    this.closed = true
    if (this.running) {
      this.running.abort.abort()
      if (this.running.layer) this.deps.store.endLayer({ hash: this.running.hash, layer: this.running.layer }, 'queued')
      else this.deps.store.release(this.running.hash)
    }
    this.deps.ai.settle(null)
    this.deps.store.close()
  }

  private items(): Map<string, MediaItem> {
    const out = new Map<string, MediaItem>()
    for (const item of Object.values(this.deps.pool() ?? {})) {
      if ((item.kind === 'Video' || item.kind === 'Image') && HASH.test(item.file_hash_blake3) && !out.has(item.file_hash_blake3)) {
        out.set(item.file_hash_blake3, item)
      }
    }
    return out
  }

  private async work(): Promise<void> {
    while (!this.closed) {
      if (this.deps.busy()) { this.deps.ai.settle(null); await new Promise(done => setTimeout(done, this.deps.idleMs ?? 2000)); continue }
      const items = this.items()
      const hash = this.deps.store.claim([...items.keys()])
      const job = hash ? null : this.deps.store.claimLayer([...items.keys()])
      if (!hash && !job) { this.deps.ai.settle('meaning'); return }
      const item = items.get(hash ?? job!.hash)!
      this.running = { hash: hash ?? job!.hash, label: labelOf(item), layer: job?.layer ?? null, abort: new AbortController() }
      this.changed()
      try {
        if (hash) await Promise.all([this.analyzeFile(hash, item), this.analyzeNext(items)])
        else await this.addLayer(job!, item, this.running.abort.signal)
      } finally {
        this.running = null
        this.changed()
      }
    }
  }

  private async analyzeNext(items: ReadonlyMap<string, MediaItem>): Promise<void> {
    const hash = this.deps.store.claim([...items.keys()])
    if (hash) await this.analyzeFile(hash, items.get(hash)!)
  }

  private async analyzeFile(hash: string, item: MediaItem): Promise<void> {
    const { store } = this.deps
    try {
      const segments = await this.segmentsOf(item, () => this.check(hash))
      this.check(hash)
      store.finish(hash, segments)
    } catch (e) {
      if (this.closed || e instanceof Stopped) return
      if (this.items().has(hash)) store.fail(hash, e instanceof Error ? e.message : String(e))
      else store.release(hash)
    }
  }

  private async addLayer(job: LayerJob, item: MediaItem, signal: AbortSignal): Promise<void> {
    const { store, ai } = this.deps
    const check = () => { if (this.closed || signal.aborted) throw new Stopped() }
    if (!ai.route(job.layer).ready) { store.endLayer(job, 'cancelled'); return }
    ai.settle(job.layer)
    const began = performance.now()
    try {
      const made = await makeLayer({ ai, frames: this.deps.frames }, job, item, store.segments([job.hash]), store.layers([job.hash], false), check, signal)
      check()
      store.finishLayer(job, made.body, made.vectors, performance.now() - began)
      this.searcher.forget(job.hash)
      if (job.layer === 'speech' || job.layer === 'description') store.wantLayers(this.missing([job.hash]).filter(j => j.layer === 'meaning'))
    } catch (e) {
      if (this.closed || signal.aborted || e instanceof Stopped) return
      if (this.items().has(job.hash)) store.endLayer(job, 'failed', e instanceof Error ? e.message : String(e))
      else store.endLayer(job, 'queued')
    }
  }

  private check(hash: string): void {
    if (this.closed || this.deps.store.jobs([hash])[0]?.state !== 'running') throw new Stopped()
  }

  private async segmentsOf(item: MediaItem, check: () => void): Promise<Segment[]> {
    const { deps } = this
    const image = item.kind === 'Image'
    const spans = image ? [{ start_us: 0, end_us: 0 }] : splitLong(await deps.shots(item))
    check()
    const stats = image ? [] : await deps.stats(item, spans)
    check()
    const keyframes = spans.map(s => Math.round((s.start_us + s.end_us) / 2))
    let pictures: Awaited<ReturnType<Vision['look']>> = []
    if (deps.vision.available()) {
      const { files, dispose } = await deps.frames(item, keyframes)
      try { check(); pictures = await deps.vision.look(files) } finally { await dispose() }
      const broken = pictures.find(p => p.error)
      if (broken) throw new Error(`A picture of this file cannot be read: ${broken.error}`)
    }
    return spans.map((span, i) => {
      const s = stats[i]
      const p = pictures[i]
      return {
        ...span, keyframe_us: keyframes[i]!,
        brightness: s?.brightness ?? null, motion: s?.motion ?? null, sharpness: s?.sharpness ?? null, flags: s?.flags ?? [],
        tags: p?.labels ?? [], text: p?.text ?? [], faces: p?.faces ?? 0, quality: p?.score ?? null, utility: p?.utility ?? false, print: p?.print ?? null,
      }
    })
  }

  /** The user chose, added or removed a model. */
  modelsChanged(): void { this.changed() }

  private changed(): void {
    if (!this.closed) this.deps.send(LIBRARY_CHANGED_EVENT, this.status())
  }
}

function byHash<T extends { hash: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const row of rows) { const list = out.get(row.hash); if (list) list.push(row); else out.set(row.hash, [row]) }
  return out
}

function labelOf(item: MediaItem): string {
  return item.label ?? item.path_abs.split(/[\\/]/).at(-1) ?? item.id
}
