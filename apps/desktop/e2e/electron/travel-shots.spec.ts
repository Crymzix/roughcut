import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { importAndPlaceMedia, invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const OUT = process.env.TRAVEL_SHOTS_DIR
const SCENES = [
  ['sunset-beach', '0x1b2a4e', '0xf0a35e'],
  ['night-market', '0x2a1030', '0xe0563f'],
  ['longtail-boat', '0x0b3a4a', '0x7fd1c0'],
  ['temple-morning', '0x4a3418', '0xf4dca0'],
] as const

function footage(): string[] {
  const dir = tmpDir('travel-shots-src-')
  return SCENES.map(([name, a, b]) => {
    const file = path.join(dir, `${name}.mp4`)
    execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${a}:c1=${b}:x0=0:y0=0:x1=0:y1=720:speed=0.01:seed=7:d=6:r=30`,
      '-f', 'lavfi', '-i', 'anoisesrc=d=6:c=pink:a=0.2:r=48000', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', file], { timeout: 30_000 })
    return file
  })
}

test('the dashboard and the editor keep their look', async () => {
  test.skip(process.platform !== 'darwin', 'the baseline images hold macOS font rendering')
  test.setTimeout(120_000)
  if (OUT) mkdirSync(OUT, { recursive: true })
  const userDataDir = tmpDir('travel-shots-profile-')
  const parentFolder = tmpDir('travel-shots-projects-')
  const resize = (app: ElectronApplication, width: number, height: number) =>
    app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height])
  const shoot = async (page: Page, name: string) => {
    await page.addStyleTag({ content: '.dev-splash-toggle { display: none !important }' })
    if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) })
    await expect(page).toHaveScreenshot(`${name}.png`, {
      mask: [page.locator('.status-bar'), page.locator('canvas'), page.getByTestId('link-tab-anchor'), page.locator('.new-project-folder-path, .new-project-preview')],
      maxDiffPixelRatio: 0.01,
    })
  }

  const first = await launchApp({ userDataDir })
  try {
    await expect(first.page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
    await expect(first.page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
    await resize(first.app, 1440, 860)
    await shoot(first.page, 'dashboard-empty')
    await first.page.locator('.startup-format').nth(1).click()
    await expect(first.page.getByRole('radio', { name: /Vertical/ })).toBeChecked()
    await shoot(first.page, 'new-project')

    await newProject(first.page, { parentFolder, name: 'Thailand Reel', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
    const story = (await rootSummary<{ tracks: Array<{ id: string }> }>(first.page)).tracks[0]!.id
    let layer = ''
    for (const [i, file] of footage().entries()) {
      layer = (await importAndPlaceMedia(first.page, { mediaAbsPath: file })).layerId
      await invokeCmd(first.page, 'move_layer', { layerId: layer, newTrackId: story, newTStartUs: i * 3_000_000 })
      await invokeCmd(first.page, 'trim_layer', { layerId: layer, edge: 'out', newTUs: (i + 1) * 3_000_000 })
    }
    await first.page.locator(`.timeline-layer[data-layer-id="${layer}"]`).click()
    await expect(first.page.locator('.media-optimizing-dot')).toHaveCount(0, { timeout: 30_000 })
    await expect(first.page.locator('.status-bar')).not.toContainText('in progress', { timeout: 30_000 })
    await shoot(first.page, 'editor')
    await resize(first.app, 1000, 680)
    await shoot(first.page, 'editor-small')
  } finally { await first.app.close() }

  const second = await launchApp({ userDataDir })
  try {
    await expect(second.page.locator('.startup-recent-ratio')).toBeVisible({ timeout: 20_000 })
    await expect(second.page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
    await resize(second.app, 1000, 680)
    await shoot(second.page, 'dashboard-recent')
  } finally { await second.app.close() }
})
