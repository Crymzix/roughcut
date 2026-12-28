import { test, expect } from '@playwright/test'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { CreationState, RefineInput } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

/**
 * The automatic video from real footage, for a person to look at. ROUGHCUT_EVAL is a folder with clips and photos.
 * ROUGHCUT_EVAL_PROFILE, when it is there, is an app profile with installed models. The results go to ROUGHCUT_SHOTS_DIR and never into the repository.
 */
const FOOTAGE = process.env.ROUGHCUT_EVAL ?? ''
const OUT = process.env.ROUGHCUT_SHOTS_DIR ?? ''
test.skip(!FOOTAGE || !OUT, 'needs a folder with footage, and a folder for the results')

test('real footage becomes a video with no faults that the app can measure', async () => {
  test.setTimeout(900_000)
  mkdirSync(OUT, { recursive: true })
  const files = readdirSync(FOOTAGE).filter(f => !f.startsWith('.')).map(f => path.join(FOOTAGE, f))
  const before = files.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: process.env.ROUGHCUT_EVAL_PROFILE || tmpDir('roughcut-real-') })
  const report: object[] = []
  try {
    await app.evaluate(({ app: a }, dir) => { a.setPath('documents', dir) }, tmpDir('roughcut-documents-'))
    const state = () => invokeCmd<CreationState>(page, 'creation_state')
    const finish = async (name: string, began: number) => {
      await expect.poll(async () => (await state()).job?.state, { timeout: 600_000, intervals: [500] }).not.toBe('running')
      const s = await state()
      expect(s.job).toMatchObject({ state: 'ready', error: null })
      const version = s.versions.find(v => v.id === s.current)!
      copyFileSync(version.preview!, path.join(OUT, `real-${name}.mp4`))
      report.push({ name, seconds: Math.round((Date.now() - began) / 1000), length_s: version.length_us / 1e6, type: version.type, review: version.review, notes: s.notes, skipped: s.job!.skipped.length,
        shots: s.shots.map(x => `${(x.t_start_us / 1e6).toFixed(2)} +${(x.length_us / 1e6).toFixed(2)} ${x.label}`) })
      return s
    }
    let began = Date.now()
    await invokeCmd(page, 'creation_start', { paths: [FOOTAGE] })
    const made = await finish('first', began)
    const changes: Array<[string, RefineInput]> = [['opening', { kind: 'opening' }], ['wide', { kind: 'shape', shape: '16:9' }], ...(made.has_speech ? [['captions', { kind: 'captions', on: true }] as [string, RefineInput]] : [])]
    for (const [name, change] of changes) {
      began = Date.now()
      await invokeCmd(page, 'creation_refine', { change })
      await finish(name, began)
    }
    await page.screenshot({ path: path.join(OUT, 'real-result.png') })
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
  } finally {
    writeFileSync(path.join(OUT, 'real-report.json'), JSON.stringify(report, null, 2))
    await app.close()
  }
})
