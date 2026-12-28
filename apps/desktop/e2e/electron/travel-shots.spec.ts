import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { importAndPlaceMedia, launchApp, newProject, tmpDir } from './helpers/driver'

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
      '-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${a}:c1=${b}:x0=0:y0=0:x1=0:y1=720:speed=0.01:d=6:r=30`,
      '-f', 'lavfi', '-i', 'anoisesrc=d=6:c=pink:a=0.2:r=48000', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', file], { timeout: 30_000 })
    return file
  })
}

test.describe('Travel Studio screenshots', () => {
  test.skip(!OUT, 'set TRAVEL_SHOTS_DIR to capture')

  test('dashboard and editor at two window sizes', async () => {
    test.setTimeout(120_000)
    mkdirSync(OUT!, { recursive: true })
    const userDataDir = tmpDir('travel-shots-profile-')
    const shoot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT!, `${name}.png`) })
    const parentFolder = tmpDir('travel-shots-projects-')

    const first = await launchApp({ userDataDir })
    try {
      await expect(first.page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
      await expect(first.page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
      await shoot(first.page, 'dashboard-empty')
      await newProject(first.page, { parentFolder, name: 'Thailand Reel', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
      let at = 0
      for (const file of footage()) {
        await importAndPlaceMedia(first.page, { mediaAbsPath: file, tStartUs: at })
        at += 6_000_000
      }
      await first.page.waitForTimeout(2500)
      await shoot(first.page, 'editor')
      await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1000, 680))
      await first.page.waitForTimeout(700)
      await shoot(first.page, 'editor-small')
    } finally { await first.app.close() }

    const second = await launchApp({ userDataDir })
    try {
      await expect(second.page.locator('.startup-screen')).toBeVisible({ timeout: 20_000 })
      await expect(second.page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
      await second.page.waitForTimeout(500)
      await shoot(second.page, 'dashboard-recent')
    } finally { await second.app.close() }
  })
})
