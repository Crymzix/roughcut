import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { dockPanel, driveExport, importAndPlaceMedia, invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'
import { ffmpeg } from './helpers/footage'

const OUT = process.env.ROUGHCUT_SHOTS_DIR
const [W, H] = [1280, 720]
const SAID = [['Every', 0.2], ['word', 0.8], ['has', 1.4], ['its', 1.9], ['moment', 2.4]] as const

/** Where the yellow and the white of the letters stand: count, left and right edge. */
function letters(file: string, at: number) {
  const raw = execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 })
  const seen = { lit: { n: 0, from: W, to: 0 }, plain: { n: 0, from: W, to: 0 } }
  for (let i = 0; i < raw.length; i += 3) {
    const [r, g, b] = [raw[i]!, raw[i + 1]!, raw[i + 2]!]
    const s = r > 200 && g > 160 && b < 110 ? seen.lit : r > 200 && g > 200 && b > 200 ? seen.plain : null
    if (!s) continue
    const x = (i / 3) % W
    s.n++; s.from = Math.min(s.from, x); s.to = Math.max(s.to, x)
  }
  return seen
}

async function openCaptions(page: import('@playwright/test').Page) {
  await page.locator('.menu-trigger').nth(2).click();
  await page.locator('.app-menu-item').filter({ hasText: /^Caption$/ }).click();
  const panel = dockPanel(page, 'caption');
  await expect(panel).toHaveCount(1);
  return panel;
}

test('captions show word by word at the time of the voice, in the exported video too', async () => {
  test.setTimeout(240_000)
  if (OUT) mkdirSync(OUT, { recursive: true })
  const file = path.join(tmpDir('roughcut-words-'), 'back.mp4')
  ffmpeg('-f', 'lavfi', '-i', `color=c=0x203850:s=${W}x${H}:r=30:d=3`, '-c:v', 'libx264', '-preset', 'ultrafast', file)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-words-profile-') })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 840))
    await newProject(page, { parentFolder: tmpDir('roughcut-words-projects-'), name: 'Words', canvas: { width: W, height: H, fpsNum: 30, fpsDen: 1 } })
    await importAndPlaceMedia(page, { mediaAbsPath: file })
    const us = (s: number) => Math.round(s * 1e6)
    const { project_id, root_id } = await invokeCmd<{ project_id: string; root_id: string }>(page, 'project_summary')
    await invokeCmd(page, 'apply_transcripts', { project_id, composition_id: root_id, transcripts: [{ word_timing: 'exact', segments: [{ text: SAID.map(w => w[0]).join(' '), t_start_us: 0, t_end_us: us(3),
      words: SAID.map(([text, at], i) => ({ text, t_start_us: us(at), t_end_us: us(SAID[i + 1]?.[1] ?? 3) })) }] }] })
    await openCaptions(page)
    const choose = async (name: string) => {
      await page.getByRole('combobox', { name: 'Words' }).click()
      await page.getByRole('option', { name }).click()
      await expect(page.getByRole('combobox', { name: 'Words' })).toContainText(name)
    }
    const exported = async (name: string) => {
      const out = path.join(tmpDir('roughcut-words-out-'), `${name}.mp4`)
      const { done } = await driveExport(page, { outputAbsPath: out }, { hook: 'exportTimeline' })
      expect(done.ok, done.error).toBe(true)
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      return out
    }
    const mid = SAID.map(([, at]) => at + 0.25)

    await choose('Highlight each word')
    await expect(page.getByText(/estimate/), 'the transcript has real times').toHaveCount(0)
    if (OUT) await page.screenshot({ path: path.join(OUT, 'words-highlight.png') })
    const highlight = await exported('highlight')
    if (OUT) ffmpeg('-ss', '1', '-i', highlight, '-frames:v', '1', path.join(OUT, 'words-frame-highlight.png'))
    expect(letters(highlight, 0.05).lit.n, 'nobody speaks yet').toBe(0)
    const lit = mid.map(t => letters(highlight, t))
    for (const [i, s] of lit.entries()) {
      expect(s.lit.n, `"${SAID[i]![0]}" has the color`).toBeGreaterThan(50)
      expect(s.plain.n, 'the other words stay').toBeGreaterThan(50)
      if (i) expect(s.lit.from, 'the color goes to the next word').toBeGreaterThan(lit[i - 1]!.lit.to)
    }

    await choose('Words appear')
    const reveal = await exported('reveal')
    if (OUT) ffmpeg('-ss', '1.1', '-i', reveal, '-frames:v', '1', path.join(OUT, 'words-frame-reveal.png'))
    for (const [i, s] of mid.map(t => letters(reveal, t)).entries()) {
      expect(s.lit.from, 'a word stands where the whole line has it').toBe(lit[i]!.lit.from)
      expect(s.plain.to, 'no later word shows').toBeLessThan(s.lit.from)
    }

    await choose('One word at a time')
    const single = await exported('single')
    if (OUT) ffmpeg('-ss', '2.6', '-i', single, '-frames:v', '1', path.join(OUT, 'words-frame-single.png'))
    for (const s of mid.map(t => letters(single, t))) {
      expect(s.lit.n).toBe(0)
      expect(Math.abs((s.plain.from + s.plain.to) / 2 - W / 2), 'the word is in the middle').toBeLessThan(6)
    }

    await invokeCmd(page, 'project_undo')
    await expect(page.getByRole('combobox', { name: 'Words' })).toContainText('Words appear')
  } finally { await app.close() }
})
