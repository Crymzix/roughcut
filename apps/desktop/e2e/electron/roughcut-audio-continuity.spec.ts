import { expect, test } from '@playwright/test'
import { renameSync } from 'node:fs'
import type { CreationState } from '../../src/shared/creation'
import { exportAndCheck } from './helpers/compare'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf, makeFootage } from './helpers/footage'

test.skip(process.platform !== 'darwin', 'needs the footage analysis of macOS')

/** Some cameras write no sound. The other files of the same event then give the real sound of the place. */
function footage(silent: readonly number[]): string[] {
  const files = makeFootage({ clips: 6, seconds: 8 })
  for (const i of silent) {
    const mute = files[i]!.replace('.mp4', '-mute.mp4')
    ffmpeg('-i', files[i]!, '-map', '0:v', '-c', 'copy', '-map_metadata', '0', mute)
    renameSync(mute, files[i]!)
  }
  return files
}

test('a video from files with and without sound has no long silence, also in the exported file', async () => {
  test.setTimeout(300_000)
  const files = footage([1, 4])
  const before = files.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-continuity-profile-') })
  const state = () => invokeCmd<CreationState>(page, 'creation_state')
  try {
    await app.evaluate(({ app: a }, folder) => { a.setPath('documents', folder) }, tmpDir('roughcut-documents-'))
    await invokeCmd(page, 'creation_start', { paths: files })
    await expect.poll(async () => { const { job } = await state(); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 120_000 }).toBe('ready')
    await expect.poll(async () => (await state()).study?.state === 'running', { timeout: 120_000, intervals: [500] }).toBe(false)
    const made = await state()
    const version = made.versions.find(v => v.id === made.current)!
    const result = await exportAndCheck(page, version.preview!, tmpDir('roughcut-continuity-out-'), made)
    expect(result.faults, 'the export shows and plays the same as the preview').toEqual([])
    expect(result.continuity.silences, 'silences of one second or more').toEqual([])
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
  } finally { await app.close() }
})
