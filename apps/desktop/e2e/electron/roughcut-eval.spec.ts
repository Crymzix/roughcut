import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AiOverview } from '../../src/shared/ai'
import type { ModelsView } from '../../src/shared/inference-models'
import type { LibrarySearchResult, LibraryStatus } from '../../src/shared/library'
import { invokeCmd, launchApp } from './helpers/driver'
import { connectMcp } from './helpers/motif'

/**
 * Runs the real models on a labelled folder. See docs/quality-evaluation.md.
 * ROUGHCUT_EVAL is a folder with the clips and `eval.json`. ROUGHCUT_EVAL_PROFILE keeps the models and the results between runs.
 */
const FOLDER = process.env.ROUGHCUT_EVAL ?? ''
const PROFILE = process.env.ROUGHCUT_EVAL_PROFILE ?? ''
interface Labels { clips: Record<string, string[]>; queries: Array<{ text: string; want: string | null; kind: string }> }

test.describe.configure({ mode: 'serial' })
test.skip(!FOLDER || !PROFILE, 'needs a labelled folder and a profile folder')

const labels = (): Labels => JSON.parse(readFileSync(path.join(FOLDER, 'eval.json'), 'utf8')) as Labels
const files = () => Object.keys(labels().clips).map(f => path.join(FOLDER, f))
const digest = () => files().map(f => createHash('sha256').update(readFileSync(f)).digest('hex'))
const status = (page: Page) => invokeCmd<LibraryStatus>(page, 'library_status')
const project = () => path.join(PROFILE, 'projects', 'Eval')

/** The memory of the app and of each process that it started. */
function memoryMiB(root: number): number {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n').map(r => r.trim().split(/\s+/).map(Number))
  const mine = new Set([root])
  for (let grew = true; grew;) { grew = false; for (const [pid, parent] of rows) if (mine.has(parent!) && !mine.has(pid!)) { mine.add(pid!); grew = true } }
  return Math.round(rows.filter(([pid]) => mine.has(pid!)).reduce((n, [, , kb]) => n + kb!, 0) / 1024)
}
async function shot(page: Page, name: string) {
  const dir = process.env.ROUGHCUT_SHOTS_DIR
  if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
}
/** The panel stays open between sessions. */
async function findMoments(page: Page) {
  const tab = page.locator('.dv-tab', { hasText: 'Find Moments' })
  await tab.or(page.getByRole('button', { name: 'Find moments in your footage' })).first().click()
}
async function open(): Promise<{ app: ElectronApplication; page: Page; client: Awaited<ReturnType<typeof connectMcp>> }> {
  const { app, page } = await launchApp({ userDataDir: PROFILE })
  const client = await connectMcp(page, 'roughcut-eval')
  const call = await client.callTool(existsSync(project())
    ? { name: 'open_project', arguments: { path: project() } }
    : { name: 'create_project', arguments: { parent_folder: path.dirname(project()), name: path.basename(project()), width: 1080, height: 1920, fps: { num: 30, den: 1 } } })
  expect(call.isError, JSON.stringify(call.content)).toBeFalsy()
  return { app, page, client }
}

test('gets the models, and analyzes each clip one time', async () => {
  test.setTimeout(3_600_000)
  mkdirSync(path.dirname(project()), { recursive: true })
  const before = digest()
  const { app, page, client } = await open()
  let peak = 0
  const sampler = setInterval(() => { peak = Math.max(peak, memoryMiB(app.process().pid!)) }, 1000)
  try {
    if ((await status(page)).total === 0) await client.callTool({ name: 'import_media', arguments: { paths: files() } }, undefined, { timeout: 300_000 })
    await expect.poll(async () => (await status(page)).total).toBe(files().length)
    await invokeCmd(page, 'project_save')
    await findMoments(page)
    const models = () => invokeCmd<ModelsView>(page, 'models_list')
    if ((await models()).active.search === null) {
      await page.getByRole('button', { name: 'Set up' }).click()
      await expect(page.getByTestId('footage-ai-search')).toBeVisible()
      await shot(page, 'models-before')
      await page.getByRole('button', { name: /recommended models/ }).click()
      await expect.poll(async () => {
        const v = await models()
        const failed = v.operations.find(o => o.phase === 'error')
        if (failed) throw new Error(`${failed.id}: ${failed.error}`)
        return [v.active.search, v.active.speech, v.active.vlm]
      }, { timeout: 1_800_000 }).toEqual(['footage-search', 'whisper-large-v3-turbo', 'qwen3-vl-4b'])
      await shot(page, 'models-after')
      await page.keyboard.press('Escape')
    }
    const began = performance.now()
    await page.getByRole('button', { name: /^(Analyze|Add the new results to) \d+ files?$/ }).click()
    await expect.poll(async () => (await status(page)).running?.layer ?? null, { timeout: 600_000 }).not.toBeNull()
    await shot(page, 'analysis-running')
    await expect.poll(async () => (await status(page)).steps_left, { timeout: 3_000_000, intervals: [1000] }).toBe(0)
    const seconds = Math.round((performance.now() - began) / 1000)
    const { layers, computer } = await invokeCmd<AiOverview>(page, 'ai_overview')
    const result = { clips: files().length, seconds, peak_memory_mib: peak, computer, layers, failed: (await status(page)).failed }
    writeFileSync(path.join(PROFILE, 'analysis.json'), JSON.stringify(result, null, 1))
    console.log(JSON.stringify(result))
    expect(result.failed).toEqual([])
    expect(digest(), 'the source files do not change').toEqual(before)
  } finally { clearInterval(sampler); await client.close(); await app.close() }
})

test('finds the labelled clips after a restart, with no new analysis', async () => {
  test.setTimeout(300_000)
  const { app, page, client } = await open()
  try {
    await expect.poll(async () => (await status(page)).total).toBe(files().length)
    expect(await status(page)).toMatchObject({ analyzed: files().length, steps_left: 0, improvable: 0 })
    const { clips, queries } = labels()
    const rows = []
    for (const { text, want, kind } of queries) {
      const began = performance.now()
      const answer = await client.callTool({ name: 'search_footage', arguments: { query: text, usable_only: false } })
      const ms = Math.round(performance.now() - began)
      const { moments } = answer.structuredContent as unknown as LibrarySearchResult
      const found = [...new Set(moments.map(m => m.label))]
      const right = Object.keys(clips).filter(f => want !== null && (f === want || clips[f]!.includes(want)))
      const top = found.slice(0, Math.min(5, right.length))
      rows.push({ kind, text, want, ms, first: right.length ? right.includes(found[0]!) : found.length === 0,
        precision_at_5: right.length ? top.filter(f => right.includes(f)).length / Math.min(5, right.length) : null,
        recall: right.length ? found.filter(f => right.includes(f)).length / right.length : null, found: found.length, top: found.slice(0, 5).map(f => clips[f]!.join('+')),
        why: moments.slice(0, 8).map(m => ({ clip: clips[m.label]![0], score: Math.round(m.score * 10) / 10, by: m.found_by.join('+'), matched: m.matched })) })
    }
    writeFileSync(path.join(PROFILE, 'search.json'), JSON.stringify(rows, null, 1))
    for (const r of rows) console.log(`${r.first ? 'ok ' : 'NO '} ${r.kind.padEnd(8)} p5=${r.precision_at_5?.toFixed(1) ?? '-'} recall=${r.recall?.toFixed(2) ?? '-'} n=${r.found} ${r.ms}ms ${r.text} -> ${r.top.join(', ')}`)
    await findMoments(page)
    await page.getByRole('searchbox').fill(queries[0]!.text)
    await expect(page.getByTestId('library-moment').first().locator('img')).toBeVisible()
    await shot(page, 'search-by-meaning')
  } finally { await client.close(); await app.close() }
})
