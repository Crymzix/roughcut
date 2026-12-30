import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { exportAndCheck } from './helpers/compare'
import { ffmpeg, makeFootage } from './helpers/footage'

test.skip(process.platform !== 'darwin', 'needs the footage analysis of macOS')
const OUT = process.env.ROUGHCUT_SHOTS_DIR

test('a video without sound says that it needs work, shows no score, and the user can still export it', async () => {
  test.setTimeout(300_000)
  const files = makeFootage({ clips: 6, seconds: 6 })
  for (const file of files) {
    const mute = file.replace('.mp4', '-mute.mp4')
    ffmpeg('-i', file, '-map', '0:v', '-c', 'copy', '-map_metadata', '0', mute)
    renameSync(mute, file)
  }
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-readiness-') })
  const state = () => invokeCmd<CreationState>(page, 'creation_state')
  try {
    await app.evaluate(({ app: a, dialog }, { folder, filePaths }) => { a.setPath('documents', folder); dialog.showOpenDialog = async () => ({ canceled: false, filePaths }) }, { folder: tmpDir('roughcut-documents-'), filePaths: files })
    await expect(page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Choose files' }).click()
    await expect.poll(async () => { const { job } = await state(); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 180_000 }).toBe('ready')
    await expect.poll(async () => (await state()).study?.state === 'running', { timeout: 120_000, intervals: [500] }).toBe(false)
    const made = await state()
    const version = made.versions.find(v => v.id === made.current)!
    const readiness = version.review!.readiness!
    expect(readiness.status).toBe('needs_work')
    expect(readiness.parts.find(p => p.id === 'sound')!.state).toBe('poor')

    const part = page.getByRole('region', { name: 'This video needs more work' })
    await expect(part).toBeVisible()
    await expect(part.getByText(/^Unplanned silence/)).toBeVisible()
    await expect(page.getByText(/of the video has no sound/), 'the same fault does not show two times').toHaveCount(0)
    await expect(page.locator('.creation-view')).not.toContainText(/\d+\s*\/\s*100/)
    if (OUT) { mkdirSync(OUT, { recursive: true }); await part.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(OUT, 'readiness-needs-work.png') }) }
    await expect(page.locator('.creation-view').getByRole('button', { name: /^Export/ })).toBeEnabled()
    const out = tmpDir('roughcut-readiness-out-')
    await exportAndCheck(page, version.preview!, out, made)
    expect(existsSync(path.join(out, 'export.mp4'))).toBe(true)
  } finally { await app.close() }
})
