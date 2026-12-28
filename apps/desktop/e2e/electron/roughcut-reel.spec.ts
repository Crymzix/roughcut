import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AssistantSettings, AssistantState } from '../../src/shared/assistant'
import type { LibraryStatus } from '../../src/shared/library'
import { invokeCmd, launchApp, rootSummary, tmpDir } from './helpers/driver'
import { connectMcp } from './helpers/motif'

/**
 * A real model makes a reel from the analyzed footage of `roughcut-eval.spec.ts`, and changes it.
 * ROUGHCUT_REEL holds the assistant settings as JSON. A model does not give the same answer each time, so this spec checks structure and not taste.
 * A weak model can fail a soft check, and the later steps still run.
 */
const PROFILE = process.env.ROUGHCUT_EVAL_PROFILE ?? ''
const SETTINGS = process.env.ROUGHCUT_REEL ?? ''
test.skip(!PROFILE || !SETTINGS, 'needs an analyzed profile and a model')

interface Layer { id: string; t_start_us: number; t_end_us: number; params: { kind: string; media_id?: string; src_in_us?: number; src_out_us?: number } }
const clips = async (page: Page) => (await rootSummary<{ tracks: Array<{ layers: Layer[] }> }>(page)).tracks.flatMap(t => t.layers)
  .filter(l => l.params.kind === 'VideoClip').sort((a, b) => a.t_start_us - b.t_start_us)
const sourceOf = (l: Layer) => [l.params.media_id, l.params.src_in_us, l.params.src_out_us]

test('a real model plans a reel, the user edits it, and the model improves it with the manual edit kept', async () => {
  test.setTimeout(1_200_000)
  const { app, page } = await launchApp({ userDataDir: PROFILE })
  const state = () => invokeCmd<AssistantState>(page, 'assistant_state')
  const log: unknown[] = []
  const client = await connectMcp(page, 'roughcut-reel')
  const call = async <T>(name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })).structuredContent as T
  try {
    await call('open_project', { path: path.join(PROFILE, 'projects', 'Eval') })
    const before = await invokeCmd<LibraryStatus>(page, 'library_status')
    expect(before, 'the stored analysis is enough').toMatchObject({ steps_left: 0, analyzed: before.total })
    await invokeCmd(page, 'assistant_configure', { settings: { ...(await state()).settings, ...JSON.parse(SETTINGS) as Partial<AssistantSettings> } })
    await invokeCmd(page, 'assistant_new_chat')
    const panel = page.locator('.assistant')
    const ask = async (text: string) => {
      const began = performance.now()
      const from = (await state()).items.length
      await panel.getByRole('textbox').fill(text)
      await panel.getByRole('button', { name: 'Send' }).click()
      await expect.poll(async () => (await state()).items.length).toBeGreaterThan(from)
      await expect.poll(async () => (await state()).busy, { timeout: 480_000, intervals: [500] }).toBe(false)
      const items = (await state()).items.slice(from + 1)
      log.push({ ask: text, seconds: Math.round((performance.now() - began) / 1000), items, clips: (await clips(page)).map(l => [l.t_start_us / 1e6, l.t_end_us / 1e6, l.params.media_id]) })
      return items
    }
    const shot = async (name: string) => {
      const dir = process.env.ROUGHCUT_SHOTS_DIR
      if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
    }
    try {
      const left = (await rootSummary<{ tracks: Array<{ layers: Layer[] }> }>(page)).tracks.flatMap(t => t.layers.map(l => l.id))
      if (left.length) await invokeCmd(page, 'delete_layers', { layerIds: left })
      const old = (await clips(page)).length
      expect(old).toBe(0)
      expect((await ask('Give me three story ideas for a video about this trip.')).map(i => i.kind)).toContain('stories')
      await shot('real-stories')
      const planned = await ask('Make a 30 second vertical travel reel with 10 to 14 different shots. Start with the most beautiful shot, then temples, street life and food, and end with a sunset.')
      expect(planned.map(i => i.kind)).toContain('plan')
      const plan = planned.find(i => i.kind === 'plan')!
      expect(plan.kind === 'plan' && plan.duration_us / 1e6).toBeGreaterThan(20)
      expect(plan.kind === 'plan' && plan.duration_us / 1e6).toBeLessThan(40)
      await shot('real-plan')
      await panel.getByRole('region', { name: 'Plan' }).last().getByRole('button', { name: 'Add to timeline' }).click()
      await expect.poll(async () => (await clips(page)).length).toBeGreaterThan(old + 5)
      const made = await clips(page)
      expect(new Set(made.map(l => JSON.stringify(sourceOf(l)))).size, 'no shot is there two times').toBe(made.length)
      await shot('real-reel')

      const mine = (await clips(page))[old + 3]!
      await invokeCmd(page, 'trim_layer', { layerId: mine.id, edge: 'out', newTUs: mine.t_end_us - 500_000 })
      const kept = sourceOf((await clips(page)).find(l => l.id === mine.id)!)
      const first = (await clips(page))[old]!
      const opening = await ask('Replace the first clip with a stronger opening shot. Keep all other clips.')
      expect.soft(opening.map(i => i.kind)).toContain('edit')
      const after = await clips(page)
      expect.soft(sourceOf(after[old]!)).not.toEqual(sourceOf(first))
      expect(sourceOf(after.find(l => l.id === mine.id)!), 'the manual trim stays').toEqual(kept)
      const last = after.at(-1)!
      expect.soft((await ask('The last clip is too long. Make it one second shorter.')).map(i => i.kind)).toContain('edit')
      expect.soft((await clips(page)).at(-1)!.t_end_us - (await clips(page)).at(-1)!.t_start_us).toBeLessThan(last.t_end_us - last.t_start_us)
      expect(sourceOf((await clips(page)).find(l => l.id === mine.id)!)).toEqual(kept)
      await shot('real-improved')

      const output = path.join(process.env.ROUGHCUT_SHOTS_DIR ?? tmpDir('roughcut-reel-out-'), `reel-${Date.now()}.mp4`)
      const { job_id } = await call<{ job_id: string }>('start_export', { request_id: `reel-${Date.now()}`, output_path: output, preset_id: 'builtin:match', settings: { fps: 30 } })
      await expect.poll(async () => (await call<{ job: { state: string } }>('get_export_status', { job_id })).job.state, { timeout: 180_000 }).toBe('completed')
      const { streams } = JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_type: string; width?: number; height?: number; duration: string }> }
      const video = streams.find(s => s.codec_type === 'video')!
      expect(video).toMatchObject({ width: 1080, height: 1920 })
      expect(Number(video.duration)).toBeCloseTo((await clips(page)).at(-1)!.t_end_us / 1e6, 0)
      await invokeCmd(page, 'project_save')
      expect(await invokeCmd<LibraryStatus>(page, 'library_status'), 'no new analysis').toMatchObject({ steps_done: before.steps_done, steps_left: 0 })
    } finally { writeFileSync(path.join(PROFILE, 'reel.json'), JSON.stringify(log, null, 1)) }
  } finally { await client.close(); await app.close() }
})
