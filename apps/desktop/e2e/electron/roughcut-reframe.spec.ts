import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf } from './helpers/footage'

const [W, H] = [108, 192]
const BALL = 176
const SPEED = 170

test.skip(process.platform !== 'darwin', 'needs the picture analysis of macOS')

/** The share of a frame that has the color of the ball. */
function ballIn(file: string, at: number): number {
  const raw = execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  let n = 0
  for (let i = 0; i < raw.length; i += 3) if (raw[i]! > raw[i + 2]! + 60) n++
  return n / (W * H)
}

test('a vertical video of wide footage keeps a ball that moves through the picture', async () => {
  test.setTimeout(240_000)
  const file = path.join(tmpDir('roughcut-ball-'), 'ball.mp4')
  ffmpeg('-f', 'lavfi', '-i', 'color=c=0x9fb8c8:s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'color=c=0xd03020:s=180x180:r=30:d=6',
    '-filter_complex', `[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(hypot(X-90,Y-90),${BALL / 2})'[b];[0][b]overlay=x='60+${SPEED}*t':y=300,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'ultrafast', file)
  const before = hashOf(file)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-reframe-') })
  try {
    await app.evaluate(({ app: a }, dir) => { a.setPath('documents', dir) }, tmpDir('roughcut-documents-'))
    const state = () => invokeCmd<CreationState>(page, 'creation_state')
    const ready = async () => {
      await expect.poll(async () => { const { job } = await state(); return job?.state === 'failed' ? `failed: ${job.error}` : job?.state }, { timeout: 120_000 }).toBe('ready')
      return state()
    }
    await invokeCmd(page, 'creation_start', { paths: [file] })
    await ready()
    await invokeCmd(page, 'creation_refine', { change: { kind: 'shape', shape: '9:16' } })
    const { versions, current, shots } = await ready()
    const version = versions.find(v => v.id === current)!
    expect(version).toMatchObject({ width: 1080, height: 1920 })

    const crop = 720 * 9 / 16
    const longest = Math.max(...shots.map(s => s.length_us)) / 1e6
    expect(longest * SPEED, 'one fixed crop cannot show the full movement').toBeGreaterThan(crop - BALL)
    const whole = Math.PI * (BALL / 2) ** 2 / (crop * 720)
    const end = version.length_us / 1e6 - 0.8
    for (let t = 0.1; t < end; t += 0.4) expect(ballIn(version.preview!, t), `the ball at ${t.toFixed(1)} s`).toBeGreaterThan(0.85 * whole)
    expect(hashOf(file), 'the original file stays the same').toBe(before)
  } finally { await app.close() }
})
