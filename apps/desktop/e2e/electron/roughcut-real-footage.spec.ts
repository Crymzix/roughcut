import { test, expect } from '@playwright/test'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AssistantSettings, AssistantState } from '../../src/shared/assistant'
import type { CreationState, RefineInput } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

/**
 * The automatic video from real footage, for a person to look at. ROUGHCUT_EVAL is a folder with clips and photos.
 * ROUGHCUT_EVAL_PROFILE, when it is there, is an app profile with installed models. The results go to ROUGHCUT_SHOTS_DIR and never into the repository.
 */
const FOOTAGE = process.env.ROUGHCUT_EVAL ?? ''
/** The assistant settings as JSON, for a change through the chat with a real model. */
const CHAT = process.env.ROUGHCUT_REEL ?? ''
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
    if (CHAT) {
      const chat = () => invokeCmd<AssistantState>(page, 'assistant_state')
      await invokeCmd(page, 'assistant_configure', { settings: { ...(await chat()).settings, ...JSON.parse(CHAT) as Partial<AssistantSettings> } })
      for (const [index, word] of [[2, 'third'], [4, 'fifth'], [6, 'seventh']] as const) {
        const { shots } = await state()
        began = Date.now()
        void invokeCmd(page, 'assistant_send', { input: { text: `Replace the ${word} clip with a different shot. Keep all other clips.`, mode: 'edit', allow_protected: false, selection: [] } }).catch(() => {})
        await expect.poll(async () => (await chat()).busy).toBe(true)
        await expect.poll(async () => (await chat()).busy, { timeout: 120_000, intervals: [500] }).toBe(false)
        const now = (await state()).shots
        const changed = now.flatMap((s, i) => s.id === shots[i]?.id ? [] : [i])
        const text = (await chat()).items.at(-1)
        report.push({ name: `chat: the ${word} clip`, seconds: Math.round((Date.now() - began) / 1000), changed, says: text?.kind === 'assistant' ? text.text : text })
        expect.soft(changed, `only the ${word} clip changes`).toEqual([index])
      }
    }
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
  } finally {
    writeFileSync(path.join(OUT, 'real-report.json'), JSON.stringify(report, null, 2))
    await app.close()
  }
})
