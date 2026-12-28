import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, rootSummary, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf, makeFootage } from './helpers/footage'

const VIEWS = ['testsrc2', 'smptehdbars', 'rgbtestsrc', 'yuvtestsrc', 'mandelbrot']
const state = (page: Page) => invokeCmd<CreationState>(page, 'creation_state')
const usual = async (page: Page) => { const { shots } = await state(page); return shots.map(s => s.length_us).sort((a, b) => a - b)[Math.floor(shots.length / 2)]! }
const choose = (app: ElectronApplication, filePaths: string[]) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, filePaths)
const versions = async (page: Page, count: number) => {
  await expect.poll(async () => { const s = await state(page); return s.job?.state === 'failed' ? s.job.error : s.job?.state === 'ready' && s.versions.length }, { timeout: 180_000 }).toBe(count)
}

function reference(name: string, shots: number, seconds: number): string {
  const file = path.join(tmpDir('roughcut-reference-'), name)
  const inputs = Array.from({ length: shots }, (_, i) => ['-f', 'lavfi', '-t', String(seconds), '-i', `${VIEWS[i % VIEWS.length]}=s=640x360:r=30`]).flat()
  const parts = Array.from({ length: shots }, (_, i) => `[${i}:v]format=yuv420p,setsar=1[v${i}]`)
  ffmpeg(...inputs, '-filter_complex', `${parts.join(';')};${parts.map((_, i) => `[v${i}]`).join('')}concat=n=${shots}[out]`, '-map', '[out]', '-c:v', 'libx264', '-preset', 'ultrafast', file)
  return file
}

test('the rhythm of a reference video changes the cut, and the file stays outside the project', async () => {
  test.setTimeout(420_000)
  const files = makeFootage({ clips: 8, seconds: 6 })
  const [fast, slow] = [reference('fast.mp4', 15, 0.8), reference('slow.mp4', 5, 4)]
  const before = hashOf(fast)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-style-') })
  try {
    await expect(page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
    await app.evaluate(({ app: a }, dir) => { a.setPath('documents', dir) }, tmpDir('roughcut-documents-'))
    await choose(app, files)
    await page.getByRole('button', { name: 'Choose files' }).click()
    await versions(page, 1)

    const lengths: number[] = []
    for (const [i, file] of [fast, slow].entries()) {
      await choose(app, [file])
      await page.getByRole('button', { name: 'Choose a video that you like…' }).click()
      await expect.poll(async () => (await state(page)).styles.length, { timeout: 60_000 }).toBe(i + 1)
      await page.getByRole('button', { name: 'Make a version with this style' }).click()
      await versions(page, i + 2)
      lengths.push(await usual(page))
    }
    expect(lengths[0]!).toBeLessThan(lengths[1]!)
    expect(JSON.stringify(await rootSummary(page))).not.toMatch(/fast|slow\.mp4/)
    expect(hashOf(fast)).toBe(before)

    await page.getByRole('button', { name: 'Delete this style' }).click()
    await expect.poll(async () => (await state(page)).styles.length).toBe(1)
    await page.getByRole('button', { name: 'Make a version without a style' }).click()
    await versions(page, 4)
    expect((await state(page)).styled).toBe(false)

    await page.getByRole('switch', { name: 'Learn from my changes' }).click()
    await expect.poll(async () => (await state(page)).learning.on).toBe(false)
  } finally { await app.close() }
})
