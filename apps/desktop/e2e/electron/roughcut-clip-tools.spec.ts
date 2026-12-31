import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { measureCamera } from '../../src/main/creation/camera-motion'
import { measureLoudness } from '../../src/main/creation/clip-tools'
import { TARGET_LUFS } from '../../src/main/creation/review'
import { steadyShot } from '../../src/main/creation/stabilize'
import { driveExport, importAndPlaceMedia, invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf } from './helpers/footage'

test.skip(process.platform !== 'darwin', 'needs the picture analysis of macOS')

const OUT = process.env.ROUGHCUT_SHOTS_DIR
const SIZE = { width: 1280, height: 720 }
const LENGTH_US = 4_000_000
const signal = AbortSignal.timeout(200_000)
const shakeOf = async (file: string) => steadyShot(await measureCamera(file, SIZE, 0, LENGTH_US, { num: 30, den: 1 }, signal), SIZE, SIZE, {}).before
const ballIn = (file: string, at: number) => {
  const raw = execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=108:192:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  let n = 0
  for (let i = 0; i < raw.length; i += 3) if (raw[i]! > raw[i + 2]! + 60) n++
  return n / (108 * 192)
}

/** A still scene that a hand holds, with quiet words over a noise. */
function shaky(): string {
  const dir = tmpDir('roughcut-clip-tools-')
  const [still, file] = [path.join(dir, 'still.png'), path.join(dir, 'hand.mp4')]
  ffmpeg('-f', 'lavfi', '-i', 'mandelbrot=s=1440x810:start_scale=0.4', '-frames:v', '1', '-vf', 'format=gray', still)
  ffmpeg('-loop', '1', '-framerate', '30', '-i', still, '-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.01:r=48000:seed=3', '-f', 'lavfi', '-i', 'sine=f=300:r=48000',
    '-filter_complex', "[0]crop=1280:720:x='80+6*sin(2*PI*2.7*t)+3*sin(2*PI*5.1*t)':y='45+6*sin(2*PI*3.3*t)',format=yuv420p[v];[2]volume='0.25*gt(mod(t,1),0.5)':eval=frame[w];[1][w]amix=inputs=2:normalize=0[a]",
    '-map', '[v]', '-map', '[a]', '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-c:a', 'aac', '-ar', '48000', file)
  return file
}

test('the buttons of a clip make the exported video steady, clear and as loud as usual', async () => {
  test.setTimeout(300_000)
  if (OUT) mkdirSync(OUT, { recursive: true })
  const file = shaky()
  const before = hashOf(file)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-clip-tools-profile-') })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 840))
    await newProject(page, { parentFolder: tmpDir('roughcut-clip-tools-projects-'), name: 'Hand', canvas: { ...SIZE, fpsNum: 30, fpsDen: 1 } })
    const { layerId } = await importAndPlaceMedia(page, { mediaAbsPath: file })
    await page.locator(`.timeline-layer[data-layer-id="${layerId}"]`).click()
    const section = page.getByRole('region', { name: 'Improve this clip' })
    const shoot = (name: string) => OUT ? page.screenshot({ path: path.join(OUT, `${name}.png`) }) : undefined
    await expect(section).toBeVisible()
    await shoot('clip-tools-before')

    await section.getByRole('button', { name: 'Stabilize' }).click()
    await expect(section.getByText('The picture is steadier now.')).toBeVisible({ timeout: 60_000 })
    await shoot('clip-tools-steady')
    await section.getByRole('button', { name: 'Stabilize' }).click()
    await expect(section.getByRole('button', { name: 'Replace' })).toBeVisible()
    await shoot('clip-tools-ask')
    await section.getByRole('button', { name: 'Keep mine' }).click()

    await section.getByRole('button', { name: 'Better voice' }).click()
    await expect(section.getByRole('button', { name: 'Better voice' })).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => Object.values(await invokeCmd<Record<string, { ready: unknown }>>(page, 'audio_fx_snapshot')).some(s => s.ready), { timeout: 60_000 }).toBe(true)
    await section.getByRole('button', { name: 'Equal loudness' }).click()
    await expect(section.getByText('The volume is set')).toBeVisible({ timeout: 60_000 })
    await shoot('clip-tools-done')

    const out = path.join(tmpDir('roughcut-clip-tools-out-'), 'out.mp4')
    const { done } = await driveExport(page, { outputAbsPath: out }, { hook: 'exportTimeline' })
    expect(done.ok, done.error).toBe(true)
    expect(existsSync(out)).toBe(true)
    const [was, is] = [await shakeOf(file), await shakeOf(out)]
    expect(is, `shake ${was.toFixed(2)} before, ${is.toFixed(2)} now`).toBeLessThan(was / 2)
    const heard = await measureLoudness({ file: out, start_us: 0, length_us: LENGTH_US }, signal)
    expect(Math.abs(heard.lufs! - TARGET_LUFS), `${heard.lufs} LUFS`).toBeLessThan(1.5)
    expect(hashOf(file), 'the original file stays the same').toBe(before)
  } finally { await app.close() }
})

test('the reframe button keeps a subject at the side of a wide clip in a tall video', async () => {
  test.setTimeout(240_000)
  const file = path.join(tmpDir('roughcut-clip-ball-'), 'ball.mp4')
  ffmpeg('-f', 'lavfi', '-i', 'color=c=0x9fb8c8:s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'color=c=0xd03020:s=180x180:r=30:d=4',
    '-filter_complex', "[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(hypot(X-90,Y-90),88)'[b];[0][b]overlay=x='980+20*t':y=300,format=yuv420p", '-c:v', 'libx264', '-preset', 'ultrafast', file)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-clip-ball-profile-') })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 840))
    await newProject(page, { parentFolder: tmpDir('roughcut-clip-ball-projects-'), name: 'Ball', canvas: { width: 720, height: 1280, fpsNum: 30, fpsDen: 1 } })
    const { layerId } = await importAndPlaceMedia(page, { mediaAbsPath: file })
    await page.locator(`.timeline-layer[data-layer-id="${layerId}"]`).click()
    const section = page.getByRole('region', { name: 'Improve this clip' })
    await expect(section.getByRole('button', { name: 'Equal loudness' }), 'the clip has no sound').toHaveCount(0)
    await section.getByRole('button', { name: 'Reframe' }).click()
    await expect(section.getByText('The clip fills the frame')).toBeVisible({ timeout: 60_000 })
    if (OUT) await page.screenshot({ path: path.join(OUT, 'clip-tools-reframe.png') })
    const out = path.join(tmpDir('roughcut-clip-ball-out-'), 'out.mp4')
    const { done } = await driveExport(page, { outputAbsPath: out }, { hook: 'exportTimeline' })
    expect(done.ok, done.error).toBe(true)
    const whole = Math.PI * 88 ** 2 / (720 * 9 / 16 * 720)
    for (const t of [0.2, 2, 3.7]) expect(ballIn(out, t), `the ball at ${t} s`).toBeGreaterThan(0.85 * whole)
  } finally { await app.close() }
})
