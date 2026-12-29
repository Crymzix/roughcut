import type { DatabaseSync as Database } from 'node:sqlite'
import { CreationOptions, type Comparison, type CreationJobState, type CreationNote, type CreationReview, type CreationStage, type CreationVersion, type DirectionId, type LookId, type ProjectType, type RefineInput, type StudyView, type WatchedReport } from '../../shared/creation'
import type { CaptionLine, Cut, Cutting, Swap } from '../assistant/adapter'
import type { CoverageResult, Requirement } from './coverage'
import type { Asked, Edits, Evidence } from './preferences'
import type { Concept } from './director'
import type { Change } from './narrativeOptimizer'
import type { Plan } from './plan'
import type { ProjectProfile } from './profile'
import type { StyleFacts } from './reference'
import { SIGNALS_VERSION, type Signals } from './signals'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

export const MAX_ATTEMPTS = 3

const MIGRATIONS = [`
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, seq INTEGER NOT NULL, project_id TEXT, dir TEXT, state TEXT NOT NULL, stage TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT, made_at TEXT NOT NULL, changed_at TEXT NOT NULL, body TEXT NOT NULL
  );
  CREATE UNIQUE INDEX one_open_job ON jobs(project_id) WHERE state IN ('running', 'paused', 'failed') AND project_id IS NOT NULL;
  CREATE TABLE versions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, number INTEGER NOT NULL, name TEXT, kind TEXT NOT NULL, favourite INTEGER NOT NULL DEFAULT 0,
    made_at TEXT NOT NULL, info TEXT NOT NULL, cutting TEXT NOT NULL
  );
  CREATE INDEX versions_by_project ON versions(project_id, number);
  CREATE TABLE signals (hash TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (hash, version));
  CREATE TABLE captured (hash TEXT PRIMARY KEY, ms INTEGER);
  CREATE TABLE facts (name TEXT PRIMARY KEY, body TEXT NOT NULL);
`, `
  CREATE TABLE styles (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, name TEXT NOT NULL, made_at TEXT NOT NULL, body TEXT NOT NULL);
  CREATE TABLE evidence (
    project TEXT NOT NULL, about TEXT NOT NULL, topic TEXT NOT NULL, version TEXT NOT NULL, type TEXT, value REAL NOT NULL,
    source TEXT NOT NULL, weight REAL NOT NULL, times INTEGER NOT NULL, at_ms INTEGER NOT NULL, PRIMARY KEY (project, about, topic)
  );
  INSERT INTO evidence SELECT 'earlier', 'earlier', j.key, 'earlier', NULL, j.value, 'earlier', 4, 3, CAST(strftime('%s', 'now') AS INTEGER) * 1000
    FROM facts, json_each(facts.body) j WHERE facts.name = 'taste' AND j.key IN ('pace', 'length') AND j.value <> 0;
  DELETE FROM facts WHERE name = 'taste';
`]

export interface JobBody {
  paths: string[]
  name: string
  refine: RefineInput | { kind: 'enhance' } | null
  options: CreationOptions
  /** Original path to media id, for the files that are in the project. */
  imported: Record<string, string>
  skipped: Array<{ file: string; reason: string }>
  profile: ProjectProfile | null
  cut: Cut | null
  /** The clips that change, when the rest of the video must stay the same. */
  swap: Swap[] | null
  captions: CaptionLine[] | null
  /** A change of the look or of the title only. */
  touch?: { look: LookId } | { title: string }
  notes: CreationNote[]
  /** The events that the video must show. A job of an older version has no value. */
  story: Requirement[] | null
  /** The fingerprint of the timeline that the job laid. */
  laid: string | null
  /** The timeline fingerprint before this job changed it. */
  base: string | null
  version_id: string | null
  preview: string | null
  review: CreationReview | null
  /** The media of the project at the start, by content. */
  media: string[]
  asked?: Asked
  /** `wait`: the app still looks deeper into the footage. Absent in the jobs of an older app. */
  study?: StudyView['state'] | 'wait'
  /** The version from the second look. */
  better?: string | null
  direction?: DirectionId
  directions?: DirectionId[]
  /** The story from the language model on this computer. */
  concept?: Concept | null
  /** The exact cut from the video service. */
  plan?: Plan | null
  hybrid?: { changes: Change[] } | null
  replayed?: boolean
  /** A cut of the video service that is not in a version yet. It cost money, so a restart uses it again. */
  next_plan?: Plan | null
  /** The version that this job renders and checks, because nobody saw its video. */
  draft?: string
  /** How many times the video service watched the draft. */
  revisions?: number
  /** Why the video service did not direct the video, when it should have. */
  trouble?: string | null
  /** The version from the second look next to the video that the user knows. */
  comparison?: Comparison | null
  took_ms: Partial<Record<CreationStage, number>>
}
export interface CreationJob {
  id: string; project_id: string | null; dir: string | null; state: CreationJobState; stage: CreationStage; attempts: number; error: string | null; body: JobBody
}
export interface VersionInfo {
  length_us: number; width: number; height: number; clips: number
  preview: string | null; review: CreationReview | null; notes: CreationNote[]; type: ProjectType | null
  options: CreationOptions; fingerprint: string; media: string[]
  /** Absent in the versions of an older app. */
  story?: Requirement[]
  coverage?: CoverageResult
  plan?: Plan
  /** The app made the exact cut from the story of the director. The list says what it changed. */
  hybrid?: { changes: Change[] }
  /** The plan is an old answer of the video service. */
  replayed?: boolean
  asked?: Asked
  edits?: Edits
  direction?: DirectionId
  /** The directions that the footage of this version supports. */
  directions?: DirectionId[]
  watched?: WatchedReport
  /** The app corrected the shake of a shot. */
  steady?: boolean
}
export interface SavedStyle { id: string; name: string; facts: StyleFacts }

type JobRow = Omit<CreationJob, 'body'> & { body: string }
type VersionRow = { id: string; project_id: string; number: number; name: string | null; kind: CreationVersion['kind']; favourite: number; made_at: string; info: string }

/** Jobs, versions and measurements. A restart finds each job at the stage that stopped. */
export class CreationStore {
  private readonly db: Database

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;')
    const at = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (at > MIGRATIONS.length) {
      this.db.close()
      throw new Error('The saved videos were made by a newer version of this app.')
    }
    for (let v = at; v < MIGRATIONS.length; v++) this.transaction(() => this.db.exec(`${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1}`))
  }

  close(): void { this.db.close() }

  addJob(job: Pick<CreationJob, 'id' | 'project_id' | 'dir' | 'stage' | 'body'>): void {
    const now = new Date().toISOString()
    this.db.prepare(`INSERT INTO jobs (id, seq, project_id, dir, state, stage, made_at, changed_at, body)
      VALUES (?, (SELECT coalesce(max(seq), 0) + 1 FROM jobs), ?, ?, 'running', ?, ?, ?, ?)`).run(job.id, job.project_id, job.dir, job.stage, now, now, JSON.stringify(job.body))
  }

  saveJob(job: CreationJob): void {
    this.db.prepare('UPDATE jobs SET project_id = ?, dir = ?, state = ?, stage = ?, attempts = ?, error = ?, changed_at = ?, body = ? WHERE id = ?')
      .run(job.project_id, job.dir, job.state, job.stage, job.attempts, job.error, new Date().toISOString(), JSON.stringify(job.body), job.id)
  }

  /** The newest job of a project. */
  jobOf(project: string): CreationJob | null {
    return this.read(this.db.prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY seq DESC LIMIT 1').get(project))
  }
  job(id: string): CreationJob | null { return this.read(this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)) }
  unfinished(): CreationJob[] {
    return this.db.prepare(`SELECT * FROM jobs WHERE state IN ('running', 'paused', 'failed') ORDER BY seq DESC LIMIT 20`).all().flatMap(r => this.read(r) ?? [])
  }

  private read(row: unknown): CreationJob | null {
    if (!row) return null
    const { id, project_id, dir, state, stage, attempts, error, body } = row as JobRow
    return { id, project_id, dir, state, stage, attempts, error, body: JSON.parse(body) as JobBody }
  }

  removeVersion(project: string, id: string): void { this.db.prepare('DELETE FROM versions WHERE project_id = ? AND id = ?').run(project, id) }
  addVersion(v: { id: string; project_id: string; name: string | null; kind: CreationVersion['kind']; info: VersionInfo; cutting: Cutting }): void {
    this.db.prepare(`INSERT INTO versions (id, project_id, number, name, kind, made_at, info, cutting)
      VALUES (?, ?, (SELECT coalesce(max(number), 0) + 1 FROM versions WHERE project_id = ?), ?, ?, ?, ?, ?) 
      ON CONFLICT (id) DO UPDATE SET info = excluded.info, cutting = excluded.cutting`)
      .run(v.id, v.project_id, v.project_id, v.name, v.kind, new Date().toISOString(), JSON.stringify(v.info), JSON.stringify(v.cutting))
  }

  versions(project: string): Array<Omit<VersionRow, 'info'> & { info: VersionInfo }> {
    return (this.db.prepare('SELECT id, project_id, number, name, kind, favourite, made_at, info FROM versions WHERE project_id = ? ORDER BY number DESC').all(project) as unknown as VersionRow[])
      .map(r => ({ ...r, info: JSON.parse(r.info) as VersionInfo }))
  }
  cutting(project: string, id: string): Cutting | null {
    const row = this.db.prepare('SELECT cutting FROM versions WHERE project_id = ? AND id = ?').get(project, id) as { cutting: string } | undefined
    return row ? JSON.parse(row.cutting) as Cutting : null
  }
  rename(project: string, id: string, name: string): void { this.db.prepare('UPDATE versions SET name = ? WHERE project_id = ? AND id = ?').run(name, project, id) }
  setFavourite(project: string, id: string, on: boolean): void { this.db.prepare('UPDATE versions SET favourite = ? WHERE project_id = ? AND id = ?').run(on ? 1 : 0, project, id) }
  setInfo(project: string, id: string, info: VersionInfo): void { this.db.prepare('UPDATE versions SET info = ? WHERE project_id = ? AND id = ?').run(JSON.stringify(info), project, id) }

  signals(hash: string): Signals | null {
    const row = this.db.prepare('SELECT body FROM signals WHERE hash = ? AND version = ?').get(hash, SIGNALS_VERSION) as { body: string } | undefined
    return row ? JSON.parse(row.body) as Signals : null
  }
  setSignals(hash: string, signals: Signals): void {
    this.db.prepare('INSERT OR REPLACE INTO signals (hash, version, body) VALUES (?, ?, ?)').run(hash, SIGNALS_VERSION, JSON.stringify(signals))
  }
  /** Undefined: the app has not looked for a date. */
  captured(hash: string): number | null | undefined {
    return (this.db.prepare('SELECT ms FROM captured WHERE hash = ?').get(hash) as { ms: number | null } | undefined)?.ms
  }
  setCaptured(hash: string, ms: number | null): void { this.db.prepare('INSERT OR REPLACE INTO captured (hash, ms) VALUES (?, ?)').run(hash, ms) }

  styles(): SavedStyle[] {
    return (this.db.prepare('SELECT id, name, body FROM styles ORDER BY seq DESC').all() as Array<{ id: string; name: string; body: string }>)
      .map(({ body, ...r }) => ({ ...r, facts: JSON.parse(body) as StyleFacts }))
  }
  addStyle({ id, name, facts }: SavedStyle): void {
    this.db.prepare('INSERT INTO styles (id, seq, name, made_at, body) VALUES (?, (SELECT coalesce(max(seq), 0) + 1 FROM styles), ?, ?, ?)').run(id, name, new Date().toISOString(), JSON.stringify(facts))
  }
  renameStyle(id: string, name: string): void { this.db.prepare('UPDATE styles SET name = ? WHERE id = ?').run(name, id) }
  deleteStyle(id: string): void { this.db.prepare('DELETE FROM styles WHERE id = ?').run(id) }

  learning(): boolean { return this.db.prepare(`SELECT 1 FROM facts WHERE name = 'learning_off'`).get() === undefined }
  setLearning(on: boolean): void {
    this.db.prepare(on ? `DELETE FROM facts WHERE name = 'learning_off'` : `INSERT OR IGNORE INTO facts (name, body) VALUES ('learning_off', 'true')`).run()
  }
  fact<T>(name: string): T | null { const row = this.db.prepare('SELECT body FROM facts WHERE name = ?').get(name) as { body: string } | undefined; return row ? JSON.parse(row.body) as T : null }
  setFact(name: string, body: unknown): void {
    if (body === null) this.db.prepare('DELETE FROM facts WHERE name = ?').run(name)
    else this.db.prepare('INSERT OR REPLACE INTO facts (name, body) VALUES (?, ?)').run(name, JSON.stringify(body))
  }
  evidence(): Evidence[] { return this.db.prepare('SELECT * FROM evidence').all() as unknown as Evidence[] }
  /** The same change counts one time, with its strongest source. */
  addEvidence(list: readonly Evidence[]): void {
    const add = this.db.prepare(`INSERT INTO evidence (project, about, topic, version, type, value, source, weight, times, at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (project, about, topic) DO UPDATE SET version = excluded.version, type = excluded.type, value = excluded.value, source = excluded.source, weight = excluded.weight, at_ms = excluded.at_ms WHERE excluded.weight >= weight`)
    this.transaction(() => { for (const e of list) add.run(e.project, e.about, e.topic, e.version, e.type, e.value, e.source, e.weight, e.times, e.at_ms) })
  }
  dropFavourite(version: string): void { this.db.prepare(`DELETE FROM evidence WHERE version = ? AND source = 'favourite'`).run(version) }
  forgetEvidence(): void { this.db.exec('DELETE FROM evidence') }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try { work(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
}
