import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, rootSummary, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf, makeFootage } from './helpers/footage'

const OUT = process.env.ROUGHCUT_SHOTS_DIR
interface LayerView { id: string; kind: string; t_start_us: number; t_end_us: number; [key: string]: unknown }
interface Root { width: number; height: number; tracks: Array<{ id: string; layers: LayerView[] }> }

const state = (page: Page) => invokeCmd<CreationState>(page, 'creation_state')
const layers = async (page: Page) => (await rootSummary<Root>(page)).tracks.flatMap(t => t.layers)
const clips = async (page: Page) => (await layers(page)).filter(l => /video|image/i.test(l.kind)).sort((a, b) => a.t_start_us - b.t_start_us)
const shoot = async (page: Page, name: string) => { if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, `${name}.png`) }) } }
const ready = async (page: Page, timeout = 180_000) => {
  await expect.poll(async () => { const { job } = await state(page); return job?.state === 'failed' ? `failed: ${job.stage} ${job.error}` : job?.state }, { timeout }).toBe('ready')
  return state(page)
}
async function choose(app: ElectronApplication, files: string[]) {
  await app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }) }, files)
}
async function start(app: ElectronApplication, page: Page, files: string[]) {
  await expect(page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
  await app.evaluate(({ app: a }, dir) => { a.setPath('documents', dir) }, tmpDir('roughcut-documents-'))
  await shoot(page, 'create-home')
  await choose(app, files)
  await page.getByRole('button', { name: 'Choose files' }).click()
}
const lengthOf = (file: string) => Number(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))

test('footage becomes a finished video without a prompt, and the user can change it', async () => {
  test.setTimeout(420_000)
  const files = makeFootage({ clips: 7, black: true, photo: true, music: true })
  const before = files.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-create-') })
  try {
    await start(app, page, files)
    await expect(page.locator('.creation-view')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('.creation-stages')).toBeVisible()
    await shoot(page, 'create-progress')
    const made = await ready(page)

    await expect(page.locator('.creation-view video')).toBeVisible()
    await expect.poll(() => page.locator('.creation-view video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2)
    await shoot(page, 'create-result')
    const [version] = made.versions
    expect(version!.review!.issues).toEqual([])
    const story = await clips(page)
    expect(story.length).toBeGreaterThanOrEqual(4)
    story.forEach((c, i) => { expect(c.t_start_us).toBe(i ? story[i - 1]!.t_end_us : 0) })
    expect(lengthOf(version!.preview!)).toBeCloseTo(version!.length_us / 1e6, 0)
    expect(version!.review!.peak_db!).toBeLessThanOrEqual(-0.5)
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)

    await test.step('a stronger opening changes the opening, and at most one later shot takes its old place', async () => {
      const before = await layers(page)
      await page.getByRole('button', { name: 'Stronger opening' }).click()
      await expect.poll(async () => (await state(page)).job?.state).toBe('running').catch(() => {})
      const after = await ready(page)
      const now = await clips(page)
      expect(now.map(c => [c.t_start_us, c.t_end_us])).toEqual(story.map(c => [c.t_start_us, c.t_end_us]))
      const moved = now.slice(1).filter((c, i) => c.id !== story[i + 1]!.id)
      expect(moved.length).toBeLessThanOrEqual(1)
      if (moved.length) {
        const at = made.shots.findIndex(c => c.t_start_us === moved[0]!.t_start_us)
        expect(made.shots[0]!.label).toBeTruthy()
        expect(after.shots[at]!.label, 'the old first shot takes the place of the shot that went to the start').toBe(made.shots[0]!.label)
        expect(after.shots[0]!.label).toBe(made.shots[at]!.label)
      }
      const all = await layers(page)
      const changed = [now[0]!, ...moved].map(c => c.t_start_us)
      for (const l of before) if (!changed.includes(l.t_start_us)) expect(all).toContainEqual(l)
      expect(after.versions.length + after.versions[0]!.notes.length).toBeGreaterThan(0)
    })

    await test.step('one named shot changes, and a version gets a copy', async () => {
      const was = await clips(page)
      const count = (await state(page)).versions.length
      await page.locator('.creation-shots summary').click()
      await page.locator('.creation-shots li').nth(2).getByRole('button').click()
      await expect.poll(async () => (await state(page)).versions.length, { timeout: 60_000 }).toBe(count + 1)
      await ready(page)
      const now = await clips(page)
      expect(now.map(c => [c.t_start_us, c.t_end_us])).toEqual(was.map(c => [c.t_start_us, c.t_end_us]))
      expect(now.filter((_, i) => i !== 2)).toEqual(was.filter((_, i) => i !== 2))
      expect(now[2]!.id).not.toBe(was[2]!.id)
      await page.locator('.creation-shots summary').click()
      await shoot(page, 'create-shots')
      await page.locator('.creation-versions li').first().getByRole('button', { name: 'Copy this version' }).click()
      await expect.poll(async () => (await state(page)).versions.length).toBe(count + 2)
    })

    await test.step('a look and a title change nothing else', async () => {
      const was = await clips(page)
      await page.getByRole('button', { name: 'Cinematic', exact: true }).click()
      await expect.poll(async () => (await state(page)).options.look, { timeout: 60_000 }).toBe('cinematic')
      await ready(page)
      await page.getByLabel('Title over the start').fill('A day outside')
      await page.getByRole('button', { name: 'Add title' }).click()
      await expect.poll(async () => (await state(page)).options.title, { timeout: 60_000 }).toBe('A day outside')
      await ready(page)
      await shoot(page, 'create-look-title')
      expect((await clips(page)).map(c => [c.id, c.t_start_us, c.t_end_us])).toEqual(was.map(c => [c.id, c.t_start_us, c.t_end_us]))
      expect((await layers(page)).filter(l => /text/i.test(l.kind)).length).toBe(1)
    })

    await test.step('an exact length, then an earlier version', async () => {
      await page.getByRole('button', { name: '15 s', exact: true }).click()
      await expect.poll(async () => (await state(page)).versions[0]!.length_us, { timeout: 180_000 }).toBe(15_000_000)
      await ready(page)
      await shoot(page, 'create-versions')
      const first = (await state(page)).versions.at(-1)!
      await page.locator('.creation-versions li').last().getByRole('button').first().click()
      await page.getByRole('button', { name: 'Use this version' }).click()
      await expect.poll(async () => (await state(page)).current).toBe(first.id)
      expect((await clips(page)).map(c => [c.t_start_us, c.t_end_us])).toEqual(story.map(c => [c.t_start_us, c.t_end_us]))
    })

    await test.step('one click makes a full export', async () => {
      await page.getByRole('button', { name: 'Export', exact: true }).last().click()
      const { dir, name } = await state(page)
      const output = path.join(dir!, 'output', `${name}.mp4`)
      await expect.poll(() => existsSync(output), { timeout: 120_000 }).toBe(true)
      ffmpeg('-xerror', '-i', output, '-f', 'null', '-')
      expect(Math.abs(lengthOf(output) - version!.length_us / 1e6)).toBeLessThan(0.1)
    })

    await test.step('the project opens again with its video and all versions', async () => {
      const was = await state(page)
      const cut = (await clips(page)).map(c => [c.id, c.t_start_us, c.t_end_us])
      await invokeCmd(page, 'project_save')
      await invokeCmd(page, 'project_open', { path: was.dir })
      const now = await state(page)
      expect(now.versions.map(v => [v.id, v.preview !== null])).toEqual(was.versions.map(v => [v.id, v.preview !== null]))
      expect(now.current).toBe(was.current)
      expect((await clips(page)).map(c => [c.id, c.t_start_us, c.t_end_us])).toEqual(cut)
      expect(files.map(hashOf)).toEqual(before)
    })
  } finally { await app.close() }
})
