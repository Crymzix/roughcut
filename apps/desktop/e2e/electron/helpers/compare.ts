import { chromium, type Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { SHAPES, type CreationReview, type CreationState, type CreationVersion } from '../../../src/shared/creation'
import { MAIN, tmpDir } from './driver'

export const shapeInput = (text: string | undefined) => SHAPES.find(s => s === text)

/** What one configuration made. It has no path and no file name. */
export interface CompareRun extends Pick<CreationVersion, 'direction' | 'story' | 'notes' | 'width' | 'height'> {
  id: string; config: string; without: string[]; files: number; first_s: number; all_s: number; memory_mb: number; better_version: boolean; study: string | null
  length_s: number; review: CreationReview | null; options: CreationState['options']; originals_unchanged: boolean
  shots: Array<{ n: number; at_s: number; length_s: number }>
  engine: Array<Record<string, unknown>>
  /** Only for a video service. */
  cloud?: { watches: string; directs: string; spent_usd: number; trouble: string | null; failed: string[]; idea: string | null }
}

/** Its own copy of the profile, so each run starts with the same analysis and the source profile stays as it is. */
export function profileCopy(from: string): string {
  const to = tmpDir('roughcut-compare-')
  if (!from) return to
  for (const name of readdirSync(from)) if (name !== 'projects') execFileSync('cp', [...(process.platform === 'darwin' ? ['-cRp'] : ['-a', '--reflink=auto']), path.join(from, name), to])
  for (const dir of ['creation', 'assistant']) execFileSync('rm', ['-rf', path.join(to, 'data', dir)])
  const file = path.join(to, 'data', 'library', 'library.db')
  if (existsSync(file)) {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(file)
    db.exec("DELETE FROM layers WHERE layer IN ('pictures', 'description', 'meaning')")
    db.close()
  }
  return to
}

/** Playwright starts Electron with a false keychain, so a key that the user saved cannot open. This starts the app as a user does and connects to it. */
export async function launchWithKeychain(userDataDir: string, env: Record<string, string>): Promise<{ page: Page; said: string[]; close: () => Promise<void> }> {
  const app = spawn(createRequire(import.meta.url)('electron') as unknown as string, ['--lang=en-US', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, path.resolve(path.dirname(MAIN), '../..')],
    { env: { ...process.env, WEFTCUT_SUPPRESS_ELEVATION_NOTICE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const said: string[] = []
  const ended = new Promise<void>(done => app.once('exit', () => done()))
  const address = await new Promise<string>((found, failed) => {
    const timer = setTimeout(() => { app.kill(); failed(new Error('The app did not start.')) }, 60_000)
    for (const stream of [app.stdout, app.stderr]) stream.on('data', (text: Buffer) => {
      said.push(String(text))
      const at = /DevTools listening on (ws:\S+)/.exec(said.join(''))?.[1]
      if (at) { clearTimeout(timer); found(at) }
    })
  })
  const browser = await chromium.connectOverCDP(address)
  const close = async () => { await browser.close().catch(() => {}); app.kill(); await ended }
  try {
    const context = browser.contexts()[0]!
    const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 60_000 })
    await page.waitForFunction(() => !!(window as unknown as { api?: { backend?: unknown } }).api?.backend, undefined, { timeout: 60_000 })
    return { page, said, close }
  } catch (e) { await close(); throw e }
}
