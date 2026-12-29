import { AI_PROFILES, type AiProfile } from '../../shared/ai'
import type { DatabaseSync as Database } from 'node:sqlite'
import { VIDEO_MODELS, VideoModelId, type VideoModel } from '../../shared/video'
import { AssistantSettingsInput, type AssistantSettings, type CreativePlan, type EditChanges, type NoticeCode, type PicturePermission, type PlanSceneView, type PlanState, type ReviewIssue, type StoryView } from '../../shared/assistant'
import type { ClipOrder, Provenance } from './adapter'
import type { Picture, Turn } from './providers'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

export type PlanMusic = { label: string; bpm: number | null; on_beat: boolean }

/** One row of a chat. The model reads only the first four kinds; the order and text stay fixed, because a service can refuse a changed chat. Only `forgetPictures` changes rows. */
export type ChatRow =
  | { kind: 'user'; text: string; shown: string }
  | Exclude<Turn, { kind: 'user' }>
  | { kind: 'event'; text: string }
  | { kind: 'notice'; code: NoticeCode; detail: string }
  | { kind: 'edit'; title: string; checkpoint_id: string; changes: EditChanges }
  | { kind: 'plan'; plan_id: string; music: PlanMusic | null }
  | { kind: 'stories'; stories: StoryView[] }
  | { kind: 'review'; issues: ReviewIssue[] }
  | { kind: 'looked'; count: number; host: string }
  | { kind: 'watched'; seconds: number; host: string }

export const DEFAULT_SETTINGS: AssistantSettings = {
  provider: 'anthropic', model: 'claude-opus-5-6', url: '', input_price: null, output_price: null, message_limit_usd: 1, month_limit_usd: 10,
}

const MAX_ORDERS = 40

const SCHEMA = `
  CREATE TABLE rows (id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, body TEXT NOT NULL);
  CREATE INDEX rows_by_project ON rows(project);
  CREATE TABLE plans (id TEXT PRIMARY KEY, project TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL);
  CREATE TABLE spending (id INTEGER PRIMARY KEY, at TEXT NOT NULL, project TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, usd REAL NOT NULL, open INTEGER NOT NULL);
  CREATE TABLE made (layer TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (layer, fingerprint)) WITHOUT ROWID;
  CREATE TABLE facts (name TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
`

/** Chats, spending and the origin of clips, on this computer only. */
export class AssistantStore implements Provenance {
  private readonly db: Database

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;')
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (user_version > 1) { this.db.close(); throw new Error('The assistant data was made by a newer version of this app.') }
    if (user_version === 0) this.db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = 1; COMMIT`)
    this.db.exec('CREATE TABLE IF NOT EXISTS pictures (id TEXT PRIMARY KEY, project TEXT NOT NULL, jpeg BLOB NOT NULL) WITHOUT ROWID')
  }

  close(): void { this.db.close() }

  add(project: string, row: ChatRow): void { this.db.prepare('INSERT INTO rows (project, body) VALUES (?, ?)').run(project, JSON.stringify(row)) }
  rows(project: string): Array<{ id: string; row: ChatRow }> {
    return (this.db.prepare('SELECT id, body FROM rows WHERE project = ? ORDER BY id').all(project) as Array<{ id: number; body: string }>)
      .map(r => ({ id: String(r.id), row: JSON.parse(r.body) as ChatRow }))
  }
  clear(project: string): void {
    this.db.prepare('DELETE FROM pictures WHERE project = ?').run(project)
    this.db.prepare('DELETE FROM rows WHERE project = ?').run(project)
    this.db.prepare('DELETE FROM plans WHERE project = ?').run(project)
    this.setFact(`chat-start:${project}`, new Date().toISOString())
  }

  addPicture(project: string, id: string, jpeg: Uint8Array): void { this.db.prepare('INSERT INTO pictures (id, project, jpeg) VALUES (?, ?, ?)').run(id, project, jpeg) }
  /** The chat with the pictures that belong to it, ready for a request. */
  withPictures(history: Turn[]): Turn[] {
    const read = this.db.prepare('SELECT jpeg FROM pictures WHERE id = ?')
    const full = (p: Picture): Picture => ({ ...p, jpeg: Buffer.from((read.get(p.id) as { jpeg: Uint8Array }).jpeg).toString('base64') })
    return history.map(t => t.kind !== 'results' ? t : { ...t, results: t.results.map(r => r.pictures ? { ...r, pictures: r.pictures.map(full) } : r) })
  }
  /** Take the pictures out of a chat. The thoughts of the Anthropic models belong to the exact chat, so they go too. */
  forgetPictures(project: string): void {
    const rows = this.rows(project)
    if (!rows.some(({ row }) => row.kind === 'results' && row.results.some(r => r.pictures))) return
    const write = this.db.prepare('UPDATE rows SET body = ? WHERE id = ?')
    this.db.exec('BEGIN')
    try {
      for (const { id, row } of rows) {
        if (row.kind === 'assistant' && row.provider === 'anthropic') write.run(JSON.stringify({ ...row, raw: null }), Number(id))
        if (row.kind === 'results') write.run(JSON.stringify({ ...row, results: row.results.map(({ pictures, ...r }) => pictures ? { ...r, content: `${r.content}\nThe user turned pictures off, so they are not here now.` } : r) }), Number(id))
      }
      this.db.prepare('DELETE FROM pictures WHERE project = ?').run(project)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  addPlan(project: string, id: string, plan: CreativePlan, scenes: PlanSceneView[]): void {
    this.db.prepare(`INSERT INTO plans (id, project, body, state) VALUES (?, ?, ?, 'proposed')`).run(id, project, JSON.stringify({ plan, scenes }))
  }
  plan(project: string, id: string): { plan: CreativePlan; scenes: PlanSceneView[]; state: PlanState } | null {
    const row = this.db.prepare('SELECT body, state FROM plans WHERE id = ? AND project = ?').get(id, project) as { body: string; state: PlanState } | undefined
    return row ? { ...JSON.parse(row.body) as { plan: CreativePlan; scenes: PlanSceneView[] }, state: row.state } : null
  }
  setPlanState(id: string, state: PlanState): void { this.db.prepare('UPDATE plans SET state = ? WHERE id = ?').run(state, id) }

  /** Count the highest cost before the request, so a crash or a stopped request never looks free. */
  reserve(project: string, provider: string, model: string, usd: number, at: Date): number {
    return Number(this.db.prepare('INSERT INTO spending (at, project, provider, model, usd, open) VALUES (?, ?, ?, ?, ?, 1)')
      .run(at.toISOString(), project, provider, model, usd).lastInsertRowid)
  }
  settle(id: number, usd: number): void { this.db.prepare('UPDATE spending SET usd = ?, open = 0 WHERE id = ?').run(usd, id) }
  spentMonth(at: Date): number {
    const from = new Date(at.getFullYear(), at.getMonth(), 1).toISOString()
    return (this.db.prepare('SELECT coalesce(sum(usd), 0) AS usd FROM spending WHERE at >= ?').get(from) as { usd: number }).usd
  }
  spentChat(project: string): number {
    return (this.db.prepare('SELECT coalesce(sum(usd), 0) AS usd FROM spending WHERE project = ? AND at >= ?')
      .get(project, this.fact<string>(`chat-start:${project}`) ?? '') as { usd: number }).usd
  }

  isMine(layer: string, fingerprint: string): boolean {
    return this.db.prepare('SELECT 1 FROM made WHERE layer = ? AND fingerprint = ?').get(layer, fingerprint) !== undefined
  }
  remember(layers: Array<{ id: string; fingerprint: string }>): void {
    const add = this.db.prepare('INSERT OR IGNORE INTO made (layer, fingerprint) VALUES (?, ?)')
    for (const l of layers) add.run(l.id, l.fingerprint)
  }

  orders(project: string): ClipOrder[] { return this.fact<ClipOrder[]>(`orders:${project}`) ?? [] }
  rememberOrder(project: string, order: ClipOrder): void {
    const same = JSON.stringify(order)
    this.setFact(`orders:${project}`, [order, ...this.orders(project).filter(o => JSON.stringify(o) !== same)].slice(0, MAX_ORDERS))
  }

  settings(): AssistantSettings {
    const saved = AssistantSettingsInput.safeParse(this.fact('settings'))
    return saved.success ? saved.data : DEFAULT_SETTINGS
  }
  setSettings(s: AssistantSettings): void { this.setFact('settings', s) }
  /** The second consent text also names the speech and the descriptions of the footage. */
  consents(): string[] { return this.fact<string[]>('consents-2') ?? [] }
  /** The text of this consent says that no picture leaves, so an earlier permission for pictures ends. */
  consent(host: string): void { this.setFact('consents-2', [...new Set([...this.consents(), host])]); this.setPictures(host, 'ask') }
  pictures(host: string): PicturePermission { return this.fact<Record<string, PicturePermission>>('pictures')?.[host] ?? 'ask' }
  setPictures(host: string, permission: PicturePermission): void { this.setFact('pictures', { ...this.fact<object>('pictures'), [host]: permission }) }
  /** The permission to send small copies of videos with sound to the video service. */
  videos(): PicturePermission { return this.fact<PicturePermission>('videos') ?? 'ask' }
  setVideos(permission: PicturePermission): void { this.setFact('videos', permission) }
  /** The permission to let the video service direct each automatic video, without a click for each video. */
  directs(): boolean { return this.fact<boolean>('video-director') === true }
  setDirects(on: boolean): void { this.setFact('video-director', on) }
  videoModel(): VideoModel['id'] { const saved = VideoModelId.safeParse(this.fact('video-model')); return saved.success ? saved.data : VIDEO_MODELS[0].id }
  setVideoModel(id: VideoModel['id']): void { this.setFact('video-model', id) }
  profile(): AiProfile { return AI_PROFILES.find(p => p === this.fact('profile')) ?? 'local' }
  setProfile(profile: AiProfile): void { this.setFact('profile', profile) }

  private fact<T>(name: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM facts WHERE name = ?').get(name) as { body: string } | undefined
    return row ? JSON.parse(row.body) as T : undefined
  }
  private setFact(name: string, body: unknown): void {
    this.db.prepare('INSERT INTO facts (name, body) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET body = excluded.body').run(name, JSON.stringify(body))
  }
}
