import { test, expect } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AssistantState } from '../../src/shared/assistant'
import type { CreationState } from '../../src/shared/creation'
import type { VideoModel, VideoState } from '../../src/shared/video'
import { readPermit, readSpent, refusalOf, writeLedger } from '../lib/compare-authorization.mjs'
import { measure } from '../lib/compare-export.mjs'
import { copyGeminiKey, modeOf } from '../lib/compare-profile.mjs'
import { datasetOf, provenanceOf, spendingIn, storedIn } from '../lib/compare-verdict.mjs'
import { exportAndCheck, footageIn, launchWithKeychain, profileCopy, projectOf, shapeInput, writeProposal, type CompareRun } from './helpers/compare'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

/**
 * The same footage through different parts of the engine, for a person who compares the videos without their names.
 * ROUGHCUT_COMPARE lists the configurations, for example A,B,E. ROUGHCUT_EVAL, ROUGHCUT_EVAL_PROFILE and ROUGHCUT_SHOTS_DIR are the same as for roughcut-real-footage.
 * docs/creative-evaluation.md lists all variables. After the runs, `node e2e/scripts/compare-viewer.mjs <results>` makes the page. Nothing goes into the repository.
 */
/** The parts of Phase 4. A to F stay as they were, so an old result still has a partner. */
const NEW = ['sound_beds', 'motivated_lengths', 'variety', 'hybrid', 'early_sound', 'shot_match']
const WITHOUT: Record<string, string[]> = {
  A: ['directions', 'second_look', 'story_model', 'editorial_repairs', 'video_director', 'stabilization', ...NEW],
  B: ['second_look', 'story_model', 'video_director', ...NEW],
  C: ['story_model', 'editorial_repairs', 'video_director', ...NEW],
  D: ['editorial_repairs', 'video_director', ...NEW],
  E: ['video_director', ...NEW],
  F: NEW, F2: NEW, F3: NEW,
  // The improved local video.
  L: ['video_director'],
  // The story of a video service, and the exact cut of the app.
  H: [], H2: [], H3: [],
  // The same from a saved answer, without a request. R0 is the saved cut as it was.
  H4: [], R0: NEW,
  // Phase 5: the same engine choices, but the results keep their own names. An L from before this line is not a P5-L.
  'P5-L': ['video_director'], 'P5-HR': [], 'P5-H': [], 'P5-F': ['hybrid'],
}
const REPLAYED = ['H4', 'R0', 'P5-HR']
/** These send the footage to Google and cost money, so each one needs a file that the owner approved. ROUGHCUT_EVAL_KEYS is the key file of a profile with a Gemini key; the app encrypts it. */
const CLOUD: Record<string, { watches: VideoModel['id']; directs: VideoModel['id']; limit_usd: number }> = {
  F: { watches: 'gemini-helium', directs: 'gemini-4-neon', limit_usd: 2.65 },
  F2: { watches: 'gemini-3.5-flash-lite', directs: 'gemini-4-neon', limit_usd: 1.9 },
  F3: { watches: 'gemini-helium', directs: 'gemini-helium', limit_usd: 1.83 },
  H: { watches: 'gemini-helium', directs: 'gemini-4-neon', limit_usd: 2.65 },
  H2: { watches: 'gemini-3.5-flash-lite', directs: 'gemini-4-neon', limit_usd: 1.9 },
  H3: { watches: 'gemini-helium', directs: 'gemini-helium', limit_usd: 1.83 },
  'P5-H': { watches: 'gemini-helium', directs: 'gemini-4-neon', limit_usd: 2.65 },
  'P5-F': { watches: 'gemini-helium', directs: 'gemini-4-neon', limit_usd: 2.65 },
}
const WANTED = (process.env.ROUGHCUT_COMPARE ?? '').split(',').filter(c => WITHOUT[c])
const FOOTAGE = process.env.ROUGHCUT_EVAL ?? ''
const PROFILE = process.env.ROUGHCUT_EVAL_PROFILE ?? ''
const OUT = process.env.ROUGHCUT_SHOTS_DIR ?? ''
/** From e2e/scripts/replay-from-run.mjs. */
const REPLAY = process.env.ROUGHCUT_COMPARE_REPLAY ?? ''
const ASKED = { length_s: Number(process.env.ROUGHCUT_COMPARE_LENGTH) || undefined, shape: shapeInput(process.env.ROUGHCUT_COMPARE_SHAPE) }
/** A text file with the sentences of the owner, one on each line. */
const STORY = process.env.ROUGHCUT_COMPARE_STORY ?? ''
const PROPOSAL = process.env.ROUGHCUT_COMPARE_PROPOSE ?? ''
const LEARNED = process.env.ROUGHCUT_COMPARE_LEARNED === '1'
const EXPORT = process.env.ROUGHCUT_COMPARE_EXPORT === '1'
const cloudIn = (configs: readonly string[]) => Object.fromEntries(configs.flatMap(c => CLOUD[c] ? [[c, CLOUD[c]]] : []))
test.skip(!WANTED.length || !FOOTAGE || !OUT, 'runs only on request: ROUGHCUT_COMPARE=A,B,E, a folder with footage, and a folder for the results')

test('a proposal for the owner', async () => {
  test.skip(!PROPOSAL, 'ROUGHCUT_COMPARE_PROPOSE names the new file')
  const runs = cloudIn(WANTED)
  expect(Object.keys(runs), 'only the F and H runs of a video service need an approval').not.toEqual([])
  const { files, about_usd, budget_usd, seconds_of_video } = await writeProposal(PROPOSAL, { footage: FOOTAGE, runs, results: OUT, length_s: ASKED.length_s })
  console.log(`${files.length} files, ${seconds_of_video} s of video, about $${about_usd.toFixed(2)}, at most $${budget_usd.toFixed(2)}. The owner must read ${PROPOSAL} and approve it.`)
})

for (const [index, config] of WANTED.entries()) test(`configuration ${config}`, async () => {
  test.skip(!!PROPOSAL, 'a proposal starts no run')
  test.setTimeout(EXPORT ? 7_200_000 : 5_400_000)
  const mode = modeOf(process.env.ROUGHCUT_COMPARE_MODE)
  const files = await footageIn(FOOTAGE)
  const before = files.map(hashOf)
  const cloud = CLOUD[config]
  if (cloud) {
    const refusal = refusalOf(readPermit(process.env.ROUGHCUT_COMPARE_AUTHORIZATION), { hashes: before, runs: cloudIn(WANTED.slice(index)), spent_usd: readSpent(OUT), results: OUT })
    if (refusal) throw new Error(`Configuration ${config} does not start. ${refusal}`)
  }
  const replay = REPLAYED.includes(config)
  if (replay && !REPLAY) throw new Error(`Configuration ${config} needs ROUGHCUT_COMPARE_REPLAY, the file with the saved plan.`)
  const id = randomBytes(4).toString('hex')
  const out = path.join(OUT, id)
  mkdirSync(out, { recursive: true })
  const log = path.join(out, 'engine.jsonl')
  const about = { id, config, mode, learned: LEARNED, footage: projectOf(before), asked: ASKED, without: WITHOUT[config]!, files: files.length }
  const save = (run: object) => { writeFileSync(path.join(out, 'run.json'), JSON.stringify(run, null, 2)) }
  save({ ...about, engine: [], provenance: { verdict: { state: 'not_run', reasons: ['The run stopped before its end. See app.log.'] } } })
  const userDataDir = profileCopy(PROFILE, { mode, learned: LEARNED, cloud: !!cloud })
  const keys = path.join(userDataDir, 'cloud_keys.json')
  if (cloud) {
    copyGeminiKey(process.env.ROUGHCUT_EVAL_KEYS ?? '', keys)
    writeLedger(OUT, { run: id, config, state: 'started', limit_usd: cloud.limit_usd })
  }
  const env = { ...(cloud ? { ROUGHCUT_E2E_DIRECTOR: cloud.directs } : { ROUGHCUT_E2E_VIDEO_URL: 'http://127.0.0.1:9' }), ROUGHCUT_E2E_DOCUMENTS: tmpDir('roughcut-documents-'), ROUGHCUT_E2E_CREATION_LOG: log, ROUGHCUT_E2E_WITHOUT: WITHOUT[config]!.join(','), ...(replay ? { ROUGHCUT_E2E_REPLAY: REPLAY } : {}) }
  const settleCost = () => { if (cloud) writeLedger(OUT, { run: id, config, state: 'ended', usd: spendingIn(userDataDir).reduce((n, c) => n + c.usd, 0) }) }
  const { page, said, close, memoryOf } = cloud ? { ...await launchWithKeychain(userDataDir, env).catch((e: unknown) => { rmSync(keys, { force: true }); throw e }), memoryOf: async () => 0 } : await launchApp({ userDataDir, env }).then(({ app, page }) => {
    const said: string[] = []
    for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', (text: Buffer) => { said.push(String(text)) })
    return { page, said, close: () => app.close(), memoryOf: () => app.evaluate(({ app: a }) => a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0)) }
  })
  try {
    let memory = 0
    let step = ''
    const state = async () => {
      memory = Math.max(memory, await memoryOf())
      const now = await invokeCmd<CreationState>(page, 'creation_state')
      const at = `${now.job?.stage} ${now.study?.state ?? ''}`
      if (at !== step) console.log(`${new Date().toISOString()} ${step = at} ${JSON.stringify(now.job?.progress ?? null)}`)
      return now
    }
    const settle = async () => {
      await expect.poll(async () => { const { job } = await state(); return job?.state === 'running' && !job.background }, { timeout: 1_800_000, intervals: [500] }).toBe(false)
      const s = await state()
      expect(s.job).toMatchObject({ state: 'ready', error: null })
      return s
    }
    if (cloud) {
      // The approved file is the permission of the owner. It counts only for this copy of the profile.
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
    await expect.poll(async () => (await state()).study?.state ?? 'none', { timeout: 3_600_000, intervals: [1000] }).not.toBe('running')
    let now = await settle()
    const { study } = now
    const better = study?.version
    const trouble = study?.trouble ?? null
    const spent_usd = cloud ? (await invokeCmd<AssistantState>(page, 'assistant_state')).spent_month_usd : 0
    const failed = cloud ? (await invokeCmd<VideoState>(page, 'video_watch_state')).failed.map(f => f.error) : []
    if (better) { await invokeCmd(page, 'creation_restore', { id: better }); now = await state() }
    if (STORY) { await invokeCmd(page, 'creation_refine', { change: { kind: 'told', lines: readFileSync(STORY, 'utf8').split('\n').filter(l => l.trim()).map(text => ({ text })) } }); now = await settle() }
    const version = now.versions.find(v => v.id === now.current)!
    if (!version.preview) { await invokeCmd(page, 'creation_preview'); now = await settle() }
    const shown = now.versions.find(v => v.id === now.current)!
    copyFileSync(shown.preview!, path.join(out, 'video.mp4'))
    const video = path.join(out, 'video.mp4')
    const all_s = (Date.now() - began) / 1000
    const { length_us, fps } = await measure(video)
    const after = await state()
    const engine = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>) : []
    const provenance = provenanceOf({
      requested: { config, without: WITHOUT[config]!, cloud: cloud ? { watches: cloud.watches, directs: cloud.directs } : null, replay }, engine, stored: storedIn(userDataDir, engine, new Date(began).toISOString()),
      study, better: STORY ? null : better ?? null, failed,
      video: { version: shown.id, kind: shown.kind, directed: shown.directed !== null, on_timeline: after.current === shown.id && !after.edited, same_file: hashOf(video) === hashOf(shown.preview!), same_length: Math.abs(length_us - shown.length_us) <= 1e6 / fps },
    })
    const run: CompareRun = {
      ...about, dataset: datasetOf(engine), provenance, first_s, all_s, memory_mb: Math.round(memory / 1024), better_version: !!better, study: study?.state ?? null,
      length_s: shown.length_us / 1e6, width: shown.width, height: shown.height, direction: shown.direction, story: shown.story, review: shown.review, notes: shown.notes, options: now.options, originals_unchanged: false,
      shots: now.shots.map((s, i) => ({ n: i + 1, at_s: s.t_start_us / 1e6, length_s: s.length_us / 1e6 })), engine,
      ...(replay ? { replayed: { ...(({ from_run, missing }: { from_run: string; missing: string[] }) => ({ from_run, missing }))(JSON.parse(readFileSync(REPLAY, 'utf8'))), adjusted: shown.adjusted } } : {}),
      ...(cloud ? { cloud: { watches: cloud.watches, directs: cloud.directs, spent_usd, trouble, failed, idea: shown.directed } } : {}),
    }
    if (EXPORT) run.export = await exportAndCheck(page, video, out, now)
    run.originals_unchanged = JSON.stringify(files.map(hashOf)) === JSON.stringify(before)
    save(run)
    expect(run.originals_unchanged, 'the original files stay the same').toBe(true)
    expect.soft(run.export?.faults ?? [], 'the export is whole and shows the edit of the preview').toEqual([])
    expect(provenance.verdict, 'the parts that the configuration names made the video').toMatchObject({ state: 'valid' })
  } finally {
    rmSync(keys, { force: true })
    writeFileSync(path.join(out, 'app.log'), said.join(''))
    await close()
    settleCost()
  }
})
