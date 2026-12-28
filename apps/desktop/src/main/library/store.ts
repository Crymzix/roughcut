import type { DatabaseSync as Database } from 'node:sqlite'
import { LAYERS, type Layer } from '../../shared/ai'
import type { WatchedNote } from '../../shared/video'
import type { Beats } from './beats'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

export const ANALYSIS_VERSION = 2
export const MAX_ATTEMPTS = 3
const BEATS_VERSION = 1

export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export interface Job { hash: string; state: JobState; attempts: number; error: string | null }
export interface Tag { name: string; confidence: number }
export interface Segment {
  start_us: number; end_us: number; keyframe_us: number
  brightness: number | null; motion: number | null; sharpness: number | null
  flags: string[]; tags: Tag[]; text: string[]; faces: number
  quality: number | null; utility: boolean
  /** The picture as a vector, from `vision/main.swift`; null when the helper is not available. */
  print: string | null
}
export interface StoredSegment extends Segment { id: number; hash: string }

const MIGRATIONS = [`
  CREATE TABLE segments (
    id INTEGER PRIMARY KEY, hash TEXT NOT NULL, version INTEGER NOT NULL,
    start_us INTEGER NOT NULL, end_us INTEGER NOT NULL, body TEXT NOT NULL
  );
  CREATE INDEX segments_by_hash ON segments(hash, version);
  CREATE VIRTUAL TABLE segment_words USING fts5(tags, words, tokenize = 'porter unicode61 remove_diacritics 2');
  CREATE TABLE jobs (
    hash TEXT NOT NULL, version INTEGER NOT NULL, state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT, seq INTEGER NOT NULL,
    PRIMARY KEY (hash, version)
  );
`, `CREATE TABLE music (hash TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (hash, version))`,
`CREATE TABLE layers (
    hash TEXT NOT NULL, layer TEXT NOT NULL, wanted TEXT NOT NULL, state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT, seq INTEGER NOT NULL,
    made_by TEXT, made_at TEXT, took_ms INTEGER, body TEXT, vectors BLOB,
    PRIMARY KEY (hash, layer)
  )`,
`CREATE TABLE watched (
    hash TEXT NOT NULL, start_us INTEGER NOT NULL, end_us INTEGER NOT NULL,
    made_by TEXT NOT NULL, made_at TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (hash, start_us, end_us)
  )`]

export interface LayerJob { hash: string; layer: Layer; wanted: string }
/** What an online video model saw in one part of a file. */
export interface PartNote { start_us: number; end_us: number; note: WatchedNote }
/** What a model made from one file. `made_by` names the model, its version, the method and the input. */
export interface LayerRow { hash: string; layer: Layer; made_by: string; made_at: string; body: unknown; vectors: Float32Array | null }
export interface LayerUse { layer: Layer; files: number; average_ms: number | null }

/** Analysis results and the job queue, keyed by file content, so every project
 *  that holds the same file shares one analysis. */
export class LibraryStore {
  private readonly db: Database

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;')
    const at = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (at > MIGRATIONS.length) {
      this.db.close()
      throw new Error('The footage library was made by a newer version of this app.')
    }
    for (let v = at; v < MIGRATIONS.length; v++) {
      this.transaction(() => this.db.exec(`${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1}`))
    }
    this.db.prepare(`UPDATE jobs SET state = 'failed', error = 'The app stopped during this analysis ${MAX_ATTEMPTS} times.'
      WHERE state = 'running' AND attempts >= ?`).run(MAX_ATTEMPTS)
    this.db.exec(`UPDATE jobs SET state = 'queued' WHERE state = 'running'`)
    this.db.prepare(`UPDATE layers SET state = 'failed', error = 'The app stopped during this step ${MAX_ATTEMPTS} times.'
      WHERE state = 'running' AND attempts >= ?`).run(MAX_ATTEMPTS)
    this.db.exec(`UPDATE layers SET state = 'queued' WHERE state = 'running'`)
  }

  close(): void { this.db.close() }

  /** Queue the files that have no finished or waiting analysis. */
  enqueue(hashes: readonly string[]): void {
    const add = this.db.prepare(`INSERT INTO jobs (hash, version, state, seq)
      VALUES (?, ?, 'queued', (SELECT coalesce(max(seq), 0) + 1 FROM jobs))
      ON CONFLICT (hash, version) DO UPDATE SET state = 'queued', attempts = 0, error = NULL, seq = excluded.seq
      WHERE state IN ('failed', 'cancelled')`)
    this.transaction(() => { for (const hash of hashes) add.run(hash, ANALYSIS_VERSION) })
  }

  /** Take the oldest waiting job among `hashes`. */
  claim(hashes: readonly string[]): string | null {
    const row = this.db.prepare(`UPDATE jobs SET state = 'running', attempts = attempts + 1
      WHERE rowid = (SELECT rowid FROM jobs WHERE state = 'queued' AND version = ?
        AND hash IN (SELECT value FROM json_each(?)) ORDER BY seq LIMIT 1) RETURNING hash`)
      .get(ANALYSIS_VERSION, JSON.stringify(hashes)) as { hash: string } | undefined
    return row?.hash ?? null
  }

  finish(hash: string, segments: readonly Segment[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM segment_words WHERE rowid IN (SELECT id FROM segments WHERE hash = ?)').run(hash)
      this.db.prepare('DELETE FROM segments WHERE hash = ?').run(hash)
      const add = this.db.prepare('INSERT INTO segments (hash, version, start_us, end_us, body) VALUES (?, ?, ?, ?, ?)')
      const index = this.db.prepare('INSERT INTO segment_words (rowid, tags, words) VALUES (?, ?, ?)')
      for (const s of segments) {
        const { lastInsertRowid } = add.run(hash, ANALYSIS_VERSION, s.start_us, s.end_us, JSON.stringify(s))
        index.run(lastInsertRowid, s.tags.map(t => t.name).join('\n'), s.text.join('\n'))
      }
      this.setState(hash, 'done', null)
    })
  }

  fail(hash: string, error: string): void { this.setState(hash, 'failed', error) }

  /** Put a job back that stopped for a reason outside the file. */
  release(hash: string): void {
    this.db.prepare(`UPDATE jobs SET state = 'queued', attempts = max(attempts - 1, 0)
      WHERE hash = ? AND version = ? AND state = 'running'`).run(hash, ANALYSIS_VERSION)
  }

  cancel(hashes: readonly string[]): void {
    this.db.prepare(`UPDATE jobs SET state = 'cancelled' WHERE version = ? AND state IN ('queued', 'running')
      AND hash IN (SELECT value FROM json_each(?))`).run(ANALYSIS_VERSION, JSON.stringify(hashes))
    this.db.prepare(`UPDATE layers SET state = 'cancelled' WHERE state IN ('queued', 'running') AND hash IN (SELECT value FROM json_each(?))`)
      .run(JSON.stringify(hashes))
  }

  jobs(hashes: readonly string[]): Job[] {
    return this.db.prepare(`SELECT hash, state, attempts, error FROM jobs WHERE version = ?
      AND hash IN (SELECT value FROM json_each(?)) ORDER BY seq`)
      .all(ANALYSIS_VERSION, JSON.stringify(hashes)) as unknown as Job[]
  }

  segments(hashes: readonly string[]): StoredSegment[] {
    const rows = this.db.prepare(`SELECT id, hash, body FROM segments WHERE version = ?
      AND hash IN (SELECT value FROM json_each(?)) ORDER BY id`)
      .all(ANALYSIS_VERSION, JSON.stringify(hashes)) as Array<{ id: number; hash: string; body: string }>
    return rows.map(row => ({ ...JSON.parse(row.body) as Segment, id: row.id, hash: row.hash }))
  }

  /** Queue the layers that are missing, or that another model or method made. The old result stays until the new one is ready. */
  wantLayers(jobs: readonly LayerJob[]): void {
    const add = this.db.prepare(`INSERT INTO layers (hash, layer, wanted, state, seq)
      VALUES (?, ?, ?, 'queued', (SELECT coalesce(max(seq), 0) + 1 FROM layers))
      ON CONFLICT (hash, layer) DO UPDATE SET state = 'queued', attempts = 0, error = NULL, wanted = excluded.wanted, seq = excluded.seq
      WHERE state IN ('failed', 'cancelled') OR wanted <> excluded.wanted`)
    this.transaction(() => { for (const j of jobs) add.run(j.hash, j.layer, j.wanted) })
  }

  /** The next layer of an analyzed file. One layer runs for all files before the next, so each model loads one time. */
  claimLayer(hashes: readonly string[]): LayerJob | null {
    const order = LAYERS.map((layer, i) => `WHEN '${layer}' THEN ${i}`).join(' ')
    const row = this.db.prepare(`UPDATE layers SET state = 'running', attempts = attempts + 1
      WHERE (hash, layer) = (SELECT l.hash, l.layer FROM layers l JOIN jobs j ON j.hash = l.hash AND j.version = ? AND j.state = 'done'
        WHERE l.state = 'queued' AND l.hash IN (SELECT value FROM json_each(?)) ORDER BY CASE l.layer ${order} END, l.seq LIMIT 1)
      RETURNING hash, layer, wanted`).get(ANALYSIS_VERSION, JSON.stringify(hashes)) as unknown as LayerJob | undefined
    return row ? { ...row } : null
  }

  finishLayer({ hash, layer, wanted }: LayerJob, body: unknown, vectors: readonly Float32Array[] | null, took_ms: number): void {
    const all = vectors && new Float32Array(vectors.reduce((n, v) => n + v.length, 0))
    vectors?.reduce((at, v) => { all!.set(v, at); return at + v.length }, 0)
    this.db.prepare(`UPDATE layers SET state = 'done', error = NULL, made_by = ?, made_at = ?, took_ms = ?, body = ?, vectors = ? WHERE hash = ? AND layer = ?`)
      .run(wanted, new Date().toISOString(), Math.round(took_ms), JSON.stringify(body), all && new Uint8Array(all.buffer), hash, layer)
  }

  /** `failed` keeps the cause, and `queued` puts a step back that stopped for a reason outside the file. */
  endLayer({ hash, layer }: Pick<LayerJob, 'hash' | 'layer'>, state: 'failed' | 'queued' | 'cancelled', error: string | null = null): void {
    this.db.prepare(`UPDATE layers SET state = ?, error = ?, attempts = CASE ? WHEN 'queued' THEN max(attempts - 1, 0) ELSE attempts END
      WHERE hash = ? AND layer = ? AND state = 'running'`).run(state, error, state, hash, layer)
  }

  layerJobs(hashes: readonly string[]): Array<LayerJob & { state: JobState; error: string | null }> {
    return this.db.prepare(`SELECT hash, layer, wanted, state, error FROM layers WHERE hash IN (SELECT value FROM json_each(?)) ORDER BY seq`)
      .all(JSON.stringify(hashes)) as unknown as Array<LayerJob & { state: JobState; error: string | null }>
  }

  layers(hashes: readonly string[], withVectors = true): LayerRow[] {
    const rows = this.db.prepare(`SELECT hash, layer, made_by, made_at, body, ${withVectors ? 'vectors' : 'NULL AS vectors'} FROM layers WHERE made_by IS NOT NULL AND hash IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(hashes)) as unknown as Array<{ hash: string; layer: Layer; made_by: string; made_at: string; body: string; vectors: Uint8Array | null }>
    return rows.map(({ body, vectors, ...row }) => ({ ...row, body: JSON.parse(body) as unknown, vectors: vectors && new Float32Array(vectors.slice().buffer) }))
  }

  /** The origin of each stored layer, without the results. */
  makers(hashes: readonly string[]): Array<Pick<LayerRow, 'hash' | 'layer' | 'made_by' | 'made_at'>> {
    return this.db.prepare(`SELECT hash, layer, made_by, made_at FROM layers WHERE made_by IS NOT NULL AND hash IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(hashes)) as unknown as Array<Pick<LayerRow, 'hash' | 'layer' | 'made_by' | 'made_at'>>
  }

  /** Real work on this computer, for all projects. */
  layerUse(): LayerUse[] {
    return this.db.prepare(`SELECT layer, count(*) AS files, avg(took_ms) AS average_ms FROM layers WHERE made_by IS NOT NULL GROUP BY layer`).all() as unknown as LayerUse[]
  }

  addNotes(hash: string, made_by: string, notes: readonly PartNote[]): void {
    const add = this.db.prepare('INSERT OR REPLACE INTO watched (hash, start_us, end_us, made_by, made_at, body) VALUES (?, ?, ?, ?, ?, ?)')
    this.transaction(() => { for (const n of notes) add.run(hash, n.start_us, n.end_us, made_by, new Date().toISOString(), JSON.stringify(n.note)) })
  }
  notes(hashes: readonly string[]): Array<PartNote & { hash: string }> {
    return (this.db.prepare('SELECT hash, start_us, end_us, body FROM watched WHERE hash IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(hashes)) as unknown as Array<{ hash: string; start_us: number; end_us: number; body: string }>).map(({ body, ...n }) => ({ ...n, note: JSON.parse(body) as WatchedNote }))
  }

  beats(hash: string): Beats | null {
    const row = this.db.prepare('SELECT body FROM music WHERE hash = ? AND version = ?').get(hash, BEATS_VERSION) as { body: string } | undefined
    return row ? JSON.parse(row.body) as Beats : null
  }
  setBeats(hash: string, beats: Beats): void {
    this.db.prepare('INSERT OR REPLACE INTO music (hash, version, body) VALUES (?, ?, ?)').run(hash, BEATS_VERSION, JSON.stringify(beats))
  }

  /** Segment ids whose tags or picture text hold `term`, with word stems. */
  matches(column: 'tags' | 'words', term: string): Set<number> {
    const rows = this.db.prepare('SELECT rowid AS id FROM segment_words WHERE segment_words MATCH ?')
      .all(`${column} : "${term.replaceAll('"', '""')}"`) as Array<{ id: number }>
    return new Set(rows.map(row => row.id))
  }

  private setState(hash: string, state: JobState, error: string | null): void {
    this.db.prepare('UPDATE jobs SET state = ?, error = ? WHERE hash = ? AND version = ?').run(state, error, hash, ANALYSIS_VERSION)
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try { work(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
}
