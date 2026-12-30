import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf } from './helpers/footage'

test.skip(process.platform !== 'darwin', 'needs the footage analysis of macOS')

const SECONDS = 8

/** Files with one invented still picture each, and a camera that moves evenly over it. With `alive`, things in the picture move by themselves too. */
function footage(count: number, alive: boolean): string[] {
  const dir = tmpDir('roughcut-content-')
  return Array.from({ length: count }, (_, i) => {
    const file = path.join(dir, `clip-${i + 1}.mp4`)
    const picture = path.join(dir, `picture-${i + 1}.png`)
    ffmpeg('-f', 'lavfi', '-i', `mandelbrot=s=1920x1080:start_scale=${(1.2 - i * 0.12).toFixed(2)}:start_x=${(-0.74 + i * 0.03).toFixed(2)}`, '-frames:v', '1', '-vf', `noise=alls=60:all_seed=${i + 1},gblur=3,hue=h=${i * 47}`, picture)
    const thing = (n: number) => `[${n + 1}:v]crop=300:300:${200 + 300 * n}:${120 + 200 * n},negate[t${n}]`
    const walk = (n: number) => `overlay=x='600+${400 - 120 * n}*sin(${1.1 + 0.5 * n}*t+${n})':y='330+${240 - 40 * n}*cos(${0.9 + 0.4 * n}*t)'`
    const things = alive ? `${thing(0)};${thing(1)};${thing(2)};[0:v][t0]${walk(0)}[a];[a][t1]${walk(1)}[b];[b][t2]${walk(2)},` : '[0:v]'
    ffmpeg('-loop', '1', '-r', '30', '-t', String(SECONDS), '-i', picture, ...(alive ? [0, 1, 2].flatMap(() => ['-loop', '1', '-r', '30', '-t', String(SECONDS), '-i', picture]) : []),
      '-f', 'lavfi', '-t', String(SECONDS), '-i', `anoisesrc=c=pink:a=0.1:seed=${i}`,
      '-filter_complex', `${things}crop=1280:720:x='${i % 2 ? `600-60*t` : '60*t'}':y=180,format=yuv420p[v]`, '-map', '[v]', '-map', `${alive ? 4 : 1}:a`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-t', String(SECONDS), '-metadata', `creation_time=2024-03-01T10:0${i}:00Z`, file)
    return file
  })
}

async function motionOf(page: Page, files: string[]) {
  const state = () => invokeCmd<CreationState>(page, 'creation_state')
  await invokeCmd(page, 'creation_start', { paths: files })
  await expect.poll(async () => { const { job } = await state(); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 180_000 }).toBe('ready')
  const made = await state()
  return made.versions.find(v => v.id === made.current)!.review!.readiness!.parts.find(p => p.id === 'motion')!
}

for (const { name, alive, reasons } of [
  { name: 'photos with a camera move are not movement, and the app says it', alive: false, reasons: ['mostly_photos'] },
  { name: 'things that move under the same camera move are movement', alive: true, reasons: [] },
]) test(name, async () => {
  test.setTimeout(300_000)
  const files = footage(5, alive)
  const before = files.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-content-profile-') })
  try {
    await app.evaluate(({ app: a }, folder) => { a.setPath('documents', folder) }, tmpDir('roughcut-documents-'))
    expect((await motionOf(page, files)).reasons.map(r => r.code)).toEqual(reasons)
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
  } finally { await app.close() }
})
