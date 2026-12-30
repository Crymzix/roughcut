import { chromium, expect, type Page } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { mediaIn } from '../../../src/main/creation/files'
import { measurePreview } from '../../../src/main/creation/review'
import { VideoWatcher, type VideoDeps } from '../../../src/main/video/watcher'
import { SHAPES, type CreationReview, type CreationState, type CreationVersion } from '../../../src/shared/creation'
import { exportTerminal, type ExportJob } from '../../../src/shared/exportJob'
import { VIDEO_EXTENSIONS } from '../../../src/shared/mediaExtensions'
import type { VideoModel } from '../../../src/shared/video'
import { proposalOf } from '../../lib/compare-authorization.mjs'
import { continuityOf, faultsOf, manifestOf, measure } from '../../lib/compare-export.mjs'
import { copyProfile, type Mode } from '../../lib/compare-profile.mjs'
import type { datasetOf, provenanceOf } from '../../lib/compare-verdict.mjs'
import { invokeCmd, MAIN, summary, tmpDir } from './driver'
import { hashOf } from './footage'

export const shapeInput = (text: string | undefined) => SHAPES.find(s => s === text)

/** What one configuration made. It has no path and no file name. */
export interface CompareRun extends Pick<CreationVersion, 'direction' | 'story' | 'notes' | 'width' | 'height'> {
  id: string; config: string; mode: Mode; learned: boolean
  /** The content of the footage folder as one hash. */
  footage: string
  asked: { length_s?: number | undefined; shape?: string | undefined }
  dataset: ReturnType<typeof datasetOf>
  provenance: ReturnType<typeof provenanceOf>
  export?: Awaited<ReturnType<typeof exportAndCheck>>
  without: string[]; files: number; first_s: number; all_s: number; memory_mb: number; better_version: boolean; study: string | null
  length_s: number; review: CreationReview | null; options: CreationState['options']; originals_unchanged: boolean
  shots: Array<{ n: number; at_s: number; length_s: number }>
  engine: Array<Record<string, unknown>>
  /** Only for a video service. */
  replayed?: { from_run: string; missing: string[]; adjusted: CreationVersion['adjusted'] }
  cloud?: { watches: string; directs: string; spent_usd: number; trouble: string | null; failed: string[]; idea: string | null }
}

/** Its own copy of the profile, so each run starts with the same analysis and the source profile stays as it is. */
export function profileCopy(from: string, options: Parameters<typeof copyProfile>[2] = {}): string {
  const to = tmpDir('roughcut-compare-')
  copyProfile(from, to, options)
  return to
}

/** The media that the app takes from a folder, by the rule of the app. */
export async function footageIn(folder: string): Promise<string[]> {
  const { files, unsupported } = await mediaIn([path.resolve(folder)])
  return [...files, ...unsupported]
}
export const projectOf = (hashes: readonly string[]) => createHash('sha256').update([...hashes].sort().join('\n')).digest('hex')

const videoSeconds = (file: string) => {
  if (!(VIDEO_EXTENSIONS as readonly string[]).includes(path.extname(file).slice(1).toLowerCase())) return 0
  const seconds = Number(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))
  return Number.isFinite(seconds) ? seconds : 0
}

/** The usual part of a clip in the example of the app: 20 parts in 120 seconds. */
const PART_US = 6_000_000
/** The usual cost by the formula of the app, for a video without a request for a length. */
function aboutUsd(seconds: readonly number[], { watches, directs }: { watches: VideoModel['id']; directs: VideoModel['id'] }, length_s: number): number {
  const clips = seconds.filter(s => s > 0).map((s, i) => ({ hash: String(i), label: '', path: '', parts: Array.from({ length: Math.ceil(s * 1e6 / PART_US) }, (_, n) => ({ start_us: n * PART_US, end_us: Math.min((n + 1) * PART_US, Math.round(s * 1e6)) })) }))
  const deps: Partial<VideoDeps> = { store: { videoModel: () => watches } as VideoDeps['store'], library: () => ({ watchable: () => clips, addNotes: () => {} }), director: directs }
  return new VideoWatcher(deps as VideoDeps).directCost(clips.map(c => c.hash), length_s * 1e6).about_usd
}

/** Writes what the owner must approve. It never replaces a file. */
export async function writeProposal(file: string, { footage, runs, results, length_s = 60 }: { footage: string; runs: Record<string, { watches: VideoModel['id']; directs: VideoModel['id']; limit_usd: number }>; results: string; length_s?: number | undefined }) {
  const files = (await footageIn(footage)).map(f => ({ sha256: hashOf(f), seconds: videoSeconds(f) }))
  const priced = Object.fromEntries(Object.entries(runs).map(([name, run]) => [name, { ...run, about_usd: aboutUsd(files.map(f => f.seconds), run, length_s) }]))
  const proposal = proposalOf({ files, runs: priced, results })
  writeFileSync(file, JSON.stringify(proposal, null, 2), { flag: 'wx' })
  return proposal
}

/** The export of the button in the app, at full size, checked against the preview. The timeline shows the wanted version already. */
export async function exportAndCheck(page: Page, preview: string, out: string, { dir, name }: Pick<CreationState, 'dir' | 'name'>) {
  const root = await summary(page)
  const { job_id } = await invokeCmd<ExportJob>(page, 'export_job_start', { preset_id: 'builtin:match', output_path: path.join(dir!, 'output', `${name ?? 'video'}.mp4`), on_conflict: 'rename' })
  const status = () => invokeCmd<ExportJob>(page, 'export_job_status', { job_id })
  await expect.poll(async () => { const { state } = await status(); return exportTerminal(state) || state === 'awaiting_retry' ? state : 'running' }, { timeout: 3_600_000, intervals: [1000] }).toBe('completed')
  const file = path.join(out, 'export.mp4')
  copyFileSync((await status()).output_path, file)
  const manifest = manifestOf(root)
  writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2))
  const { signal } = new AbortController()
  const [exported, small, loud, quiet] = [await measure(file), await measure(preview), await measurePreview(file, signal), await measurePreview(preview, signal)]
  const wanted = { width: root.width, height: root.height, fps: root.fps_num / root.fps_den, length_us: root.duration_us }
  const { width, height, fps, frames, length_us } = exported
  const continuity = { exported: continuityOf(loud.levels, length_us), preview: continuityOf(quiet.levels, small.length_us) }
  return { width, height, fps, frames, length_s: length_us / 1e6, lufs: loud.lufs, peak_db: loud.peak_db, preview_lufs: quiet.lufs, continuity: continuity.exported, faults: faultsOf({ exported, preview: small, sound: { exported: loud, preview: quiet }, continuity, wanted, shots: manifest.shots }) }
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
