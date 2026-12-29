import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { launchWithKeychain, profileCopy, shapeInput, type CompareRun } from './helpers/compare'
import type { AssistantState } from '../../src/shared/assistant'
import type { CreationState } from '../../src/shared/creation'
import type { VideoModel, VideoState } from '../../src/shared/video'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

/**
 * The same footage through different parts of the engine, for a person who compares the videos without their names.
 * ROUGHCUT_COMPARE lists the configurations, for example A,B,E. ROUGHCUT_EVAL, ROUGHCUT_EVAL_PROFILE and ROUGHCUT_SHOTS_DIR are the same as for roughcut-real-footage.
 * After the runs, `node e2e/scripts/compare-viewer.mjs <results>` makes the page. Nothing goes into the repository.
 */
const WITHOUT: Record<string, string[]> = {
  A: ['directions', 'second_look', 'story_model', 'editorial_repairs', 'video_director'],
  B: ['second_look', 'story_model', 'video_director'],
  C: ['story_model', 'editorial_repairs', 'video_director'],
  D: ['editorial_repairs', 'video_director'],
  E: ['video_director'],
  F: [], F2: [], F3: [],
}
/** These send the footage to Google and cost money. ROUGHCUT_EVAL_KEYS is the key file of a profile with a Gemini key; the app encrypts it. */
const CLOUD: Record<string, { watches: VideoModel['id']; directs: VideoModel['id']; limit_usd: number }> = {
  F: { watches: 'gemini-helium', directs: 'gemini-4-neon', limit_usd: 2.65 },
  F2: { watches: 'gemini-3.5-flash-lite', directs: 'gemini-4-neon', limit_usd: 1.9 },
  F3: { watches: 'gemini-helium', directs: 'gemini-helium', limit_usd: 1.83 },
}
const WANTED = (process.env.ROUGHCUT_COMPARE ?? '').split(',').filter(c => WITHOUT[c])
const FOOTAGE = process.env.ROUGHCUT_EVAL ?? ''
const PROFILE = process.env.ROUGHCUT_EVAL_PROFILE ?? ''
const OUT = process.env.ROUGHCUT_SHOTS_DIR ?? ''
const ASKED = { length_s: Number(process.env.ROUGHCUT_COMPARE_LENGTH) || undefined, shape: shapeInput(process.env.ROUGHCUT_COMPARE_SHAPE) }
test.skip(!WANTED.length || !FOOTAGE || !OUT, 'runs only on request: ROUGHCUT_COMPARE=A,B,E, a folder with footage, and a folder for the results')

for (const config of WANTED) test(`configuration ${config}`, async () => {
  test.setTimeout(1_500_000)
  const id = randomBytes(4).toString('hex')
  const out = path.join(OUT, id)
  mkdirSync(out, { recursive: true })
  const files = readdirSync(FOOTAGE).filter(f => !f.startsWith('.')).map(f => path.join(FOOTAGE, f))
  const before = files.map(hashOf)
  const log = path.join(out, 'engine.jsonl')
  const cloud = CLOUD[config]
  const userDataDir = profileCopy(PROFILE)
  const keys = path.join(userDataDir, 'cloud_keys.json')
  if (cloud) copyFileSync(process.env.ROUGHCUT_EVAL_KEYS!, keys)
  const env = { ...(cloud ? { ROUGHCUT_E2E_DIRECTOR: cloud.directs } : {}), ROUGHCUT_E2E_DOCUMENTS: tmpDir('roughcut-documents-'), ROUGHCUT_E2E_CREATION_LOG: log, ROUGHCUT_E2E_WITHOUT: WITHOUT[config]!.join(',') }
  const { page, said, close, memoryOf } = cloud ? { ...await launchWithKeychain(userDataDir, env), memoryOf: async () => 0 } : await launchApp({ userDataDir, env }).then(({ app, page }) => {
    const said: string[] = []
    for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', (text: Buffer) => { said.push(String(text)) })
    return { page, said, close: () => app.close(), memoryOf: () => app.evaluate(({ app: a }) => a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0)) }
  })
  try {
    let memory = 0
    const state = async () => {
      memory = Math.max(memory, await memoryOf())
      return invokeCmd<CreationState>(page, 'creation_state')
    }
    const settle = async () => {
      await expect.poll(async () => { const { job } = await state(); return job?.state === 'running' && !job.background }, { timeout: 900_000, intervals: [500] }).toBe(false)
      const s = await state()
      expect(s.job).toMatchObject({ state: 'ready', error: null })
      return s
    }
    if (cloud) {
      const { settings } = await invokeCmd<AssistantState>(page, 'assistant_state')
      const { settings: saved } = await invokeCmd<AssistantState>(page, 'assistant_configure', { settings: { ...settings, month_limit_usd: cloud.limit_usd } })
      expect(saved.month_limit_usd).toBe(cloud.limit_usd)
      await invokeCmd(page, 'video_watch_model', { model: cloud.watches })
      await invokeCmd(page, 'video_watch_allow', { allow: true })
    }
    const began = Date.now()
    await invokeCmd(page, 'creation_start', { paths: [FOOTAGE] })
    await settle()
    const first_s = (Date.now() - began) / 1000
    if (ASKED.shape) { await invokeCmd(page, 'creation_refine', { change: { kind: 'shape', shape: ASKED.shape } }); await settle() }
    if (ASKED.length_s) { await invokeCmd(page, 'creation_refine', { change: { kind: 'length', length_s: ASKED.length_s } }); await settle() }
    if (cloud) await invokeCmd(page, 'creation_direct', { on: true })
    await expect.poll(async () => (await state()).study?.state ?? 'none', { timeout: 1_200_000, intervals: [1000] }).not.toBe('running')
    let now = await settle()
    const better = now.study?.version
    const trouble = now.study?.trouble ?? null
    const spent_usd = cloud ? (await invokeCmd<AssistantState>(page, 'assistant_state')).spent_month_usd : 0
    const failed = cloud ? (await invokeCmd<VideoState>(page, 'video_watch_state')).failed.map(f => f.error) : []
    if (better) { await invokeCmd(page, 'creation_restore', { id: better }); now = await state() }
    const version = now.versions.find(v => v.id === now.current)!
    if (!version.preview) { await invokeCmd(page, 'creation_preview'); now = await settle() }
    const shown = now.versions.find(v => v.id === now.current)!
    copyFileSync(shown.preview!, path.join(out, 'video.mp4'))
    const same = JSON.stringify(files.map(hashOf)) === JSON.stringify(before)
    const run: CompareRun = {
      id, config, without: WITHOUT[config]!, files: files.length, first_s, all_s: (Date.now() - began) / 1000, memory_mb: Math.round(memory / 1024), better_version: !!better, study: now.study?.state ?? null,
      length_s: shown.length_us / 1e6, width: shown.width, height: shown.height, direction: shown.direction, story: shown.story, review: shown.review, notes: shown.notes, options: now.options, originals_unchanged: same,
      shots: now.shots.map((s, i) => ({ n: i + 1, at_s: s.t_start_us / 1e6, length_s: s.length_us / 1e6 })),
      engine: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>) : [],
      ...(cloud ? { cloud: { watches: cloud.watches, directs: cloud.directs, spent_usd, trouble, failed, idea: shown.directed } } : {}),
    }
    writeFileSync(path.join(out, 'run.json'), JSON.stringify(run, null, 2))
    expect(same, 'the original files stay the same').toBe(true)
    if (cloud) expect(trouble, 'the director finished').toBeNull()
  } finally {
    rmSync(keys, { force: true })
    writeFileSync(path.join(out, 'app.log'), said.join(''))
    await close()
  }
})
