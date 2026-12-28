import { LIBRARY_CHANGED_EVENT, type LibraryQuery, type LibrarySearchResult, type LibraryStatus } from '../../shared/library'
import type { MediaItem } from '../state/model'
import { findBeats, NO_BEATS, type Beats } from './beats'
import { searchLibrary } from './search'
import type { LibraryStore, Segment, StoredSegment } from './store'
import type { Vision } from './vision'

const LONGEST_SEGMENT_US = 8_000_000
const HASH = /^[0-9a-f]{64}$/

export interface Span { start_us: number; end_us: number }
interface SpanStats { brightness: number; motion: number; sharpness: number; flags: string[] }

export interface LibraryDeps {
  store: LibraryStore
  vision: Vision
  /** The open project's media, or null with no project open. */
  pool: () => Record<string, MediaItem> | null
  shots: (item: MediaItem) => Promise<Span[]>
  stats: (item: MediaItem, spans: readonly Span[]) => Promise<SpanStats[]>
  /** Write the frame at each time into a picture file. The caller calls `dispose`. */
  frames: (item: MediaItem, timesUs: readonly number[]) => Promise<{ files: string[]; dispose: () => Promise<void> }>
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

export class FootageLibrary {
  private running: { hash: string; label: string } | null = null
  private loop: Promise<void> | null = null
  private closed = false

  constructor(private readonly deps: LibraryDeps) {}

  /** Continue waiting jobs of the open project. */
  resume(): void {
    if (this.closed || this.loop) return
    this.loop = this.work()
      .catch(e => console.warn('[library] the job loop stopped', e))
      .finally(() => { this.loop = null })
  }

  analyze(): LibraryStatus {
    this.deps.store.enqueue([...this.items().keys()])
    this.resume()
    this.changed()
    return this.status()
  }

  cancel(): LibraryStatus {
    this.deps.store.cancel([...this.items().keys()])
    this.changed()
    return this.status()
  }

  status(): LibraryStatus {
    const items = this.items()
    const jobs = this.deps.store.jobs([...items.keys()])
    const name = (hash: string) => labelOf(items.get(hash)!)
    return {
      total: items.size,
      analyzed: jobs.filter(j => j.state === 'done').length,
      queued: jobs.filter(j => j.state === 'queued' || j.state === 'running').length,
      running: this.running && items.has(this.running.hash) ? this.running.label : null,
      failed: jobs.filter(j => j.state === 'failed').map(j => ({ label: name(j.hash), error: j.error ?? '' })),
      labels_available: this.deps.vision.available(),
    }
  }

  search(query: LibraryQuery, limit?: number): Promise<LibrarySearchResult> {
    return searchLibrary(this.deps.store, this.deps.vision, this.items(), query, limit)
  }

  /** The analyzed parts of one file, by media id. */
  segments(mediaId: string): StoredSegment[] {
    const hash = this.deps.pool()?.[mediaId]?.file_hash_blake3
    return hash && HASH.test(hash) ? this.deps.store.segments([hash]) : []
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
    if (this.running) this.deps.store.release(this.running.hash)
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
      if (this.deps.busy()) { await new Promise(done => setTimeout(done, this.deps.idleMs ?? 2000)); continue }
      const items = this.items()
      const hash = this.deps.store.claim([...items.keys()])
      if (!hash) return
      const item = items.get(hash)!
      this.running = { hash, label: labelOf(item) }
      this.changed()
      try {
        const segments = await this.segmentsOf(item, () => this.check(hash))
        this.check(hash)
        this.deps.store.finish(hash, segments)
      } catch (e) {
        if (this.closed) return
        if (!(e instanceof Stopped)) {
          if (this.items().has(hash)) this.deps.store.fail(hash, e instanceof Error ? e.message : String(e))
          else this.deps.store.release(hash)
        }
      } finally {
        this.running = null
        this.changed()
      }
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

  private changed(): void {
    if (!this.closed) this.deps.send(LIBRARY_CHANGED_EVENT, this.status())
  }
}

function labelOf(item: MediaItem): string {
  return item.label ?? item.path_abs.split(/[\\/]/).at(-1) ?? item.id
}
