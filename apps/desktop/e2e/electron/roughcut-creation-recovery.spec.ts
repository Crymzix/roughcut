import { test, expect, type Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import type { CreationState } from '../../src/shared/creation'
import { forceCloseApp, invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf, makeFootage } from './helpers/footage'

const state = (page: Page) => invokeCmd<CreationState>(page, 'creation_state')

test('a video continues after the app is killed, with no duplicate project or version', async () => {
  test.setTimeout(240_000)
  const files = makeFootage({ clips: 5 })
  const before = files.map(hashOf)
  const userDataDir = tmpDir('roughcut-recovery-')
  const first = await launchApp({ userDataDir })
  const documents = tmpDir('roughcut-documents-')
  await first.app.evaluate(({ app }, dir) => { app.setPath('documents', dir) }, documents)
  await invokeCmd(first.page, 'creation_start', { paths: files })
  await expect.poll(async () => (await state(first.page)).job?.stage, { timeout: 60_000, intervals: [50] }).toMatch(/analyzing|profiling|selecting|building|rendering/)
  forceCloseApp(first.app)

  const { app, page } = await launchApp({ userDataDir })
  try {
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
    await expect(page.locator('.creation-unfinished')).toHaveCount(1)
    await page.getByRole('button', { name: 'Not Now' }).click()
    await page.locator('.creation-unfinished').getByRole('button', { name: 'Continue' }).click()
    await expect.poll(async () => (await state(page)).job?.state, { timeout: 60_000 }).not.toBe('running')
    expect((await state(page)).job).toMatchObject({ state: 'ready', error: null })
    const { versions, unfinished, dir } = await state(page)
    expect(dir!.startsWith(documents)).toBe(true)
    expect(readdirSync(documents)).toHaveLength(1)
    expect(versions).toHaveLength(1)
    expect(unfinished).toEqual([])
    await expect(page.locator('.creation-view video')).toBeVisible()
    expect(files.map(hashOf)).toEqual(before)
  } finally { await app.close() }
})
