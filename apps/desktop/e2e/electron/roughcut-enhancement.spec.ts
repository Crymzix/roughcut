import { test, expect, type Page } from '@playwright/test'
import { copyFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { profileCopy } from './helpers/compare'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

/** The second look needs local models, so this test needs ROUGHCUT_EVAL and ROUGHCUT_EVAL_PROFILE, as roughcut-real-footage does. It works on copies of both. */
const FOOTAGE = process.env.ROUGHCUT_EVAL ?? ''
const PROFILE = process.env.ROUGHCUT_EVAL_PROFILE ?? ''
const FILES = 16
test.skip(!FOOTAGE || !PROFILE, 'needs a folder with footage, and a profile with local models')

const state = (page: Page) => invokeCmd<CreationState>(page, 'creation_state')
const span = (s: CreationState['shots'][number]) => [s.id, s.t_start_us, s.length_us]

test('an edit during the second look stays, and the user can compare the better version', async () => {
  test.setTimeout(900_000)
  const dir = tmpDir('roughcut-second-look-')
  const files = readdirSync(FOOTAGE).filter(f => !f.startsWith('.')).slice(0, FILES).map(f => { const to = path.join(dir, f); copyFileSync(path.join(FOOTAGE, f), to); return to })
  const before = files.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: profileCopy(PROFILE) })
  try {
    await app.evaluate(({ app: a }, folder) => { a.setPath('documents', folder) }, tmpDir('roughcut-documents-'))
    await invokeCmd(page, 'creation_start', { paths: files })
    await expect.poll(async () => { const { job } = await state(page); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 300_000 }).toBe('ready')
    await expect.poll(async () => (await state(page)).study?.state).toBe('running')
    await page.getByRole('button', { name: 'Open editor' }).click()
    await expect(page.locator('.creation-view')).toHaveCount(0)

    const fourth = (await state(page)).shots[3]!
    await invokeCmd(page, 'trim_layer', { layerId: fourth.id, edge: 'out', newTUs: fourth.t_start_us + fourth.length_us - 400_000 })
    const mine = (await state(page)).shots
    expect(mine[3]!.length_us).toBeLessThan(fourth.length_us)
    expect((await state(page)).study?.state, 'the edit comes before the end of the second look').toBe('running')

    await expect.poll(async () => (await state(page)).study?.state, { timeout: 600_000, intervals: [1000] }).not.toBe('running')
    const after = await state(page)
    expect(after.shots.map(span), 'the timeline is the one of the user').toEqual(mine.map(span))
    expect(['ready', 'nothing_better']).toContain(after.study!.state)
    test.info().annotations.push({ type: 'second look', description: after.study!.state })
    if (after.study!.version) {
      await invokeCmd(page, 'creation_restore', { id: after.study!.version })
      const better = await state(page)
      expect(better.current).toBe(after.study!.version)
      expect(Math.abs(better.shots.find(s => s.id === fourth.id)!.length_us - mine[3]!.length_us), 'the better version keeps the edited clip, to the rounding of a microsecond').toBeLessThanOrEqual(2)
      const yours = better.versions.find(v => v.kind === 'yours')!
      await invokeCmd(page, 'creation_restore', { id: yours.id })
      expect((await state(page)).shots.map(span)).toEqual(mine.map(span))
    }
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
  } finally { await app.close() }
})
