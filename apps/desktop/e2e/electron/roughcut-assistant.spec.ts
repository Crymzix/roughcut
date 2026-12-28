import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { AssistantState } from '../../src/shared/assistant'
import type { McpInfoView } from '../../src/renderer/ipc'
import type { LibraryStatus } from '../../src/shared/library'
import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

test.skip(process.platform !== 'darwin', 'the footage analysis needs macOS')

const KEY = 'stand-in-secret-key'
const COLORS = [['0x1b2a4e', '0xf0a35e'], ['0x2a1030', '0xe0563f'], ['0x0b3a4a', '0x7fd1c0'], ['0x4a3418', '0xf4dca0'], ['0x123018', '0xa8d060'], ['0x301020', '0xf090b0']]

function footage(): string[] {
  const dir = tmpDir('roughcut-assistant-src-')
  return COLORS.map(([a, b], i) => {
    const file = path.join(dir, `IMG_000${i + 1}.mp4`)
    execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y',
      '-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${a}:c1=${b}:x0=0:y0=0:x1=0:y1=720:speed=0.01:seed=${i}:d=6:r=30`,
      '-f', 'lavfi', '-i', `sine=f=${300 + i * 60}:d=6`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file], { timeout: 30_000 })
    return file
  })
}

const BPM = 100
const FIRST_KICK_S = 0.3
function song(): string {
  const file = path.join(tmpDir('roughcut-assistant-song-'), 'island-drums.wav')
  const beat = `mod(t-${FIRST_KICK_S}+${60 / BPM},${60 / BPM})`
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.7*exp(-${beat}*18)*sin(2*PI*70*${beat})+0.05*sin(2*PI*220*t)':d=30:s=44100`, file], { timeout: 30_000 })
  return file
}

async function shoot(page: Page, name: string) {
  const dir = process.env.ROUGHCUT_SHOTS_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`) })
}

interface Message { role: string; content: string | null; tool_calls?: unknown[] }
interface Moment { id: string; file: string }
interface Clip { id: string; file: string; protected: boolean }

/** A model server on this computer. It answers from what the app really sent, as a model does. */
async function standIn() {
  const seen: Array<{ messages: Message[]; key: string | undefined; raw: string }> = []
  let hold: Promise<void> | null = null
  const decide = (messages: Message[]): { text?: string; tool?: [string, unknown] } => {
    const user = messages.findLastIndex(m => m.role === 'user' && typeof m.content === 'string')
    const ask = messages[user]!.content!
    const answers = messages.slice(user + 1).filter(m => m.role === 'tool').map(m => m.content!)
    if (answers.at(-1)?.startsWith('Error')) return { text: `I could not do that. ${answers.at(-1)}` }
    if (ask.includes('Look at')) {
      if (answers.length === 0) return { tool: ['search_footage', { query: '', usable_only: false, hide_similar: false, limit: 40 }] }
      if (answers.length === 1) return { tool: ['look_at_footage', { moments: (JSON.parse(answers[0]!) as { moments: Moment[] }).moments.map(m => m.id) }] }
      if (answers.length === 2) return { tool: ['look_at_video', {}] }
      return { text: 'I looked at your shots and at the video.' }
    }
    if (ask.includes('ideas')) {
      if (answers.length === 0) return { tool: ['describe_footage', {}] }
      if (answers.length === 1) return { tool: ['search_footage', { query: '', usable_only: false, hide_similar: false, limit: 40 }] }
      const { moments } = JSON.parse(answers[1]!) as { moments: Moment[] }
      const story = (title: string, from: number) => ({ title, hook: 'The first color fills the screen.', idea: `${title}, told in five fast shots.`, length_s: 9, moments: moments.slice(from, from + 4).map(m => m.id) })
      return { tool: ['suggest_stories', { stories: [story('One day of color', 0), story('From sea to street', 2)] }] }
    }
    if (ask.includes('Make the video')) {
      if (answers.length === 0) return { tool: ['describe_footage', {}] }
      if (answers.length === 1) return { tool: ['search_footage', { query: '', usable_only: false, hide_similar: false, limit: 40 }] }
      const { music } = JSON.parse(answers[0]!) as { music: Array<{ id: string }> }
      const { moments } = JSON.parse(answers[1]!) as { moments: Moment[] }
      const shots = [...new Set(moments.map(m => m.file))].slice(0, 5).map(file => ({ moment: moments.find(m => m.file === file)!.id, duration_s: 1.7, from: 'start', why: 'A new color on each beat.' }))
      return { tool: ['propose_plan', { title: 'One day of color', concept: 'Five colors on the drums.', scenes: [{ purpose: 'The day', shots }], music: { music: music[0]!.id, clip_sound: 'quiet', cut_to_beat: true } }] }
    }
    if (ask.includes('reel')) {
      if (answers.length === 0) return { text: 'I look for your best moments.', tool: ['search_footage', { query: '', usable_only: false, hide_similar: false, limit: 40 }] }
      const { moments } = JSON.parse(answers[0]!) as { moments: Moment[] }
      const files = [...new Set(moments.map(m => m.file))].sort().slice(0, 5)
      const shots = files.map((file, i) => ({ moment: moments.find(m => m.file === file)!.id, duration_s: 2, from: 'start', why: `Shot ${i + 1} keeps the colors in motion.`, ...(i === 0 ? { text: 'Six days in Phuket' } : {}) }))
      return { tool: ['propose_plan', { title: 'Phuket in ten seconds', concept: 'Fast colors, from the first sunset to the last night.', scenes: [{ purpose: 'Hook', shots: shots.slice(0, 2) }, { purpose: 'Day trip', shots: shots.slice(2) }] }] }
    }
    if (ask.includes('opening') || ask.includes('second clip')) {
      if (answers.length === 0) return { tool: ['read_timeline', {}] }
      const { clips } = JSON.parse(answers[0]!) as { clips: Clip[] }
      if (answers.length === 1) return { tool: ['edit_timeline', ask.includes('opening')
        ? { title: 'Faster opening', commands: [{ op: 'trim', clip: clips[0]!.id, from_start_s: 0.5, from_end_s: 0.5 }] }
        : { title: 'Remove the second clip', commands: [{ op: 'remove', clip: clips[1]!.id }] }] }
      return { text: 'The first shot is now one second long. Your own changes stay as they are.' }
    }
    return { text: 'Hello.' }
  }
  const server = createServer((q, s) => {
    let raw = ''
    q.on('data', d => { raw += d }).on('end', async () => {
      const { messages } = JSON.parse(raw) as { messages: Message[] }
      seen.push({ messages, key: q.headers.authorization, raw })
      s.writeHead(200, { 'content-type': 'text/event-stream' })
      if (hold) { s.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'I start to think' } }] })}\n\n`); await hold; s.destroy(); return }
      const { text, tool } = decide(messages)
      const send = (v: unknown) => s.write(`data: ${JSON.stringify(v)}\n\n`)
      if (text) send({ choices: [{ delta: { content: text } }] })
      if (tool) send({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${seen.length}`, type: 'function', function: { name: tool[0], arguments: JSON.stringify(tool[1]) } }] } }] })
      send({ choices: [{ delta: {}, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } })
      s.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    holdNext: () => { let go!: () => void; hold = new Promise(r => { go = () => { hold = null; r() } }); return go },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r) }),
  }
}

interface Layer { id: string; t_start_us: number; t_end_us: number; params: { kind: string; role?: string; media_id?: string; src_in_us?: number; src_out_us?: number } }
const clips = async (page: Page) => (await rootSummary<{ tracks: Array<{ layers: Layer[] }> }>(page)).tracks.flatMap(t => t.layers)
  .filter(l => l.params.kind === 'VideoClip').sort((a, b) => a.t_start_us - b.t_start_us)
const spans = async (page: Page) => (await clips(page)).map(l => [l.t_start_us / 1e6, l.t_end_us / 1e6])

const everyLayer = async (page: Page) => (await rootSummary<{ tracks: Array<{ layers: Layer[] }> }>(page)).tracks.flatMap(t => t.layers)

async function exportVideo(page: Page): Promise<string> {
  const output = path.join(tmpDir('roughcut-assistant-out-'), 'video.mp4')
  const info = await page.evaluate(() => window.api.mcp.getInfo()) as McpInfoView
  const client = new Client({ name: 'roughcut-assistant', version: '1' }, { capabilities: {} })
  await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
  const call = async <T>(name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })).structuredContent as T
  const { job_id } = await call<{ job_id: string }>('start_export', { request_id: 'video', output_path: output, preset_id: 'builtin:match', settings: { fps: 30 } })
  await expect.poll(async () => (await call<{ job: { state: string } }>('get_export_status', { job_id })).job.state, { timeout: 90_000 }).toBe('completed')
  await client.close()
  return output
}

/** Where the picture of a finished file changes, in seconds. */
function cutsOf(file: string): number[] {
  const { stderr } = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-i', file, '-an', '-vf', "select='gt(scene,0.08)',showinfo", '-f', 'null', '-'], { encoding: 'utf8', timeout: 60_000 })
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1]))
}

test('a story idea becomes a video that cuts on the beat of real music, and the check needs no service', async () => {
  test.setTimeout(180_000)
  const model = await standIn()
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-story-profile-') })
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 860))
    await newProject(page, { parentFolder: tmpDir('roughcut-story-projects-'), name: 'Story', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
    for (const file of [...footage(), song()]) await invokeCmd(page, 'import_media', { path: file })
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).total).toBe(6)
    await invokeCmd(page, 'library_analyze')
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).analyzed, { timeout: 60_000 }).toBe(6)

    const panel = page.locator('.assistant')
    const result = panel.getByRole('region', { name: 'Check result' })
    await panel.getByRole('button', { name: 'Check video' }).click()
    await expect(result.getByText('The timeline has no picture.'), 'the check needs no key').toBeVisible()

    await panel.getByRole('button', { name: 'Assistant settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Assistant settings' })
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Other compatible service' }).click()
    await dialog.getByRole('textbox', { name: 'Address' }).fill(model.url)
    await dialog.getByRole('textbox', { name: 'Model' }).fill('stand-in')
    await dialog.locator('input[type=password]').fill(KEY)
    await dialog.getByRole('button', { name: 'Save' }).click()

    const input = panel.getByRole('textbox')
    await input.fill('Give me ideas')
    await input.press('Enter')
    const stories = panel.getByRole('region', { name: 'Story ideas' })
    await expect(stories.getByRole('article')).toHaveCount(2)
    await expect(stories.locator('img')).toHaveCount(8)
    await shoot(page, 'assistant-stories')
    await stories.getByRole('article').first().getByRole('button', { name: 'Make this' }).click()
    await expect(input, 'the user reads the request before it goes out').toHaveValue(/One day of color/)
    await input.press('Enter')
    const plan = panel.getByRole('region', { name: 'Plan' })
    await expect(plan.getByText('Music: island-drums.wav, cuts on the beat')).toBeVisible()
    await shoot(page, 'assistant-music-plan')
    await plan.getByRole('button', { name: 'Add to timeline' }).click()
    await expect.poll(async () => (await clips(page)).length).toBe(5)

    const cuts = (await clips(page)).slice(1).map(l => l.t_start_us / 1e6)
    const offBeat = (t: number) => { const b = (t - FIRST_KICK_S) / (60 / BPM); return Math.abs(b - Math.round(b)) * (60 / BPM) }
    for (const cut of cuts) expect(offBeat(cut), `cut at ${cut} s`).toBeLessThan(0.07)
    const end = (await clips(page)).at(-1)!.t_end_us
    const bed = (await everyLayer(page)).find(l => l.params.role === 'music')!
    expect([bed.t_start_us, bed.t_end_us]).toEqual([0, end])

    const requests = model.seen.length
    await panel.getByRole('button', { name: 'Check video' }).click()
    await expect(result).toHaveCount(2)
    await expect(result.last()).toContainText("Enlarged 2.7 times")
    expect(model.seen, 'the check sends nothing').toHaveLength(requests)
    await expect(page.locator('.media-optimizing-dot')).toHaveCount(0, { timeout: 30_000 })
    await shoot(page, 'assistant-check')

    const output = await exportVideo(page)
    const found = cutsOf(output)
    for (const cut of cuts) expect(Math.min(...found.map(f => Math.abs(f - cut))), `the file changes picture at ${cut} s`).toBeLessThan(0.05)
    const { streams } = JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_type: string; duration: string }> }
    expect(Number(streams.find(s => s.codec_type === 'audio')!.duration)).toBeCloseTo(end / 1e6, 0)
  } finally {
    await app.close()
    await model.close()
  }
})

test('the assistant plans a reel, the user edits it, and the assistant improves it with the manual edit kept', async () => {
  test.setTimeout(180_000)
  const model = await standIn()
  const sources = footage()
  const userDataDir = tmpDir('roughcut-assistant-profile-')
  let app: ElectronApplication, page: Page
  ;({ app, page } = await launchApp({ userDataDir }))
  const state = () => invokeCmd<AssistantState>(page, 'assistant_state')
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 860))
    await newProject(page, { parentFolder: tmpDir('roughcut-assistant-projects-'), name: 'Reel', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
    for (const file of sources) await invokeCmd(page, 'import_media', { path: file })
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).total).toBe(6)
    await invokeCmd(page, 'library_analyze')
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).analyzed, { timeout: 60_000 }).toBe(6)

    const panel = page.locator('.assistant')
    const input = panel.getByRole('textbox')
    const send = panel.getByRole('button', { name: 'Send' })
    await expect(panel.getByText('The assistant needs a key')).toBeVisible()
    await input.fill('Make a reel')
    await expect(send, 'no key, no request').toBeDisabled()
    await shoot(page, 'assistant-setup')

    await panel.getByRole('button', { name: 'Open settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Assistant settings' })
    await dialog.getByLabel('API key').getByRole('textbox').or(dialog.locator('input[type=password]')).first().fill('not-a-real-key')
    await shoot(page, 'assistant-settings')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(panel.getByText('Send text to api.anthropic.com?')).toBeVisible()
    await expect(send, 'no consent, no request').toBeDisabled()
    await shoot(page, 'assistant-consent')

    await panel.getByRole('button', { name: 'Assistant settings' }).click()
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Other compatible service' }).click()
    await dialog.getByRole('textbox', { name: 'Address' }).fill(model.url)
    await dialog.getByRole('textbox', { name: 'Model' }).fill('stand-in')
    await dialog.locator('input[type=password]').fill(KEY)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(panel.getByText('Make a video with the assistant')).toBeVisible()
    await input.fill('')
    await shoot(page, 'assistant-intro')

    await panel.getByRole('button', { name: /30 second vertical reel/ }).click()
    await send.click()
    const plan = panel.getByRole('region', { name: 'Plan' })
    await expect(plan.getByText('Phuket in ten seconds')).toBeVisible()
    await expect(plan.locator('img')).toHaveCount(5)
    expect(await clips(page), 'a plan changes nothing').toEqual([])
    expect(model.seen[0]!.key).toBe(`Bearer ${KEY}`)
    await shoot(page, 'assistant-plan')
    await plan.getByRole('button', { name: 'Add to timeline' }).click()
    await expect.poll(() => spans(page)).toEqual([[0, 2], [2, 4], [4, 6], [6, 8], [8, 10]])
    await expect(page.locator('.timeline-layer', { hasText: 'Six days in Phuket' }), 'the user sees each clip that the assistant adds').toBeVisible()

    const mine = (await clips(page))[1]!
    await invokeCmd(page, 'trim_layer', { layerId: mine.id, edge: 'out', newTUs: 3_500_000 })
    const manual = (await clips(page)).find(l => l.id === mine.id)!
    await input.fill('Make the opening stronger')
    await input.press('Enter')
    await expect(panel.getByText('The first shot is now one second long.')).toBeVisible()
    const after = await clips(page)
    expect(after.map(l => [l.t_start_us / 1e6, l.t_end_us / 1e6])).toEqual([[0, 1], [1, 2.5], [3, 5], [5, 7], [7, 9]])
    expect(after[1]).toMatchObject({ id: mine.id, params: { src_in_us: manual.params.src_in_us, src_out_us: manual.params.src_out_us } })
    await expect(page.locator('.media-optimizing-dot')).toHaveCount(0, { timeout: 30_000 })
    const title = (await rootSummary<{ tracks: Array<{ layers: Layer[] }> }>(page)).tracks.flatMap(t => t.layers).find(l => l.params.kind === 'Text')!
    expect([title.t_start_us, title.t_end_us], 'the title stays on its shot').toEqual([0, 1_000_000])
    await page.locator(`.timeline-layer[data-layer-id="${title.id}"]`).click()
    await shoot(page, 'assistant-edited')

    const output = await exportVideo(page)
    const { streams } = JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', output], { encoding: 'utf8' })) as { streams: Array<{ codec_type: string; width?: number; height?: number; duration: string }> }
    const video = streams.find(x => x.codec_type === 'video')!
    expect(video).toMatchObject({ width: 1080, height: 1920 })
    expect(Number(video.duration)).toBeCloseTo(9, 1)
    if (process.env.ROUGHCUT_SHOTS_DIR) execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-ss', '0.5', '-i', output, '-frames:v', '1', '-vf', 'scale=360:-1', path.join(process.env.ROUGHCUT_SHOTS_DIR, 'assistant-export.png')])

    await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await input.fill('Remove the second clip')
    await send.click()
    await expect(panel.getByText(/I could not do that.*protected/)).toBeVisible()
    expect(await clips(page)).toHaveLength(5)
    await panel.getByText('Can change my clips').click()
    await input.fill('Remove the second clip')
    await send.click()
    await expect.poll(async () => (await clips(page)).map(l => l.id)).not.toContain(mine.id)
    await panel.getByRole('button', { name: 'Go back' }).last().click()
    await expect.poll(async () => (await clips(page)).map(l => l.id)).toEqual(after.map(l => l.id))

    const release = model.holdNext()
    await input.fill('Think for a long time')
    await send.click()
    await expect(panel.getByText('I start to think')).toBeVisible()
    await panel.getByRole('button', { name: 'Stop' }).click()
    await expect(panel.getByText('Stopped.')).toBeVisible()
    release()

    const sent = model.seen.map(s => s.raw).join('\n')
    for (const secret of [path.dirname(sources[0]!), userDataDir, KEY]) expect(sent, 'no path and no key in a request').not.toContain(secret)
    expect(readFileSync(path.join(userDataDir, 'cloud_keys.json'), 'utf8')).not.toContain(KEY)

    await invokeCmd(page, 'project_save')
    const chat = (await state()).items
    const project = (await invokeCmd<{ project_id: string }>(page, 'project_summary')).project_id
    await app.close()
    ;({ app, page } = await launchApp({ userDataDir }))
    const recent = page.locator('.startup-screen').getByText('Reel', { exact: true }).first()
    await recent.click()
    await expect.poll(async () => (await state()).project_id).toBe(project)
    expect((await state()).items, 'the chat stays with its project').toEqual(chat)
    expect(await clips(page)).toHaveLength(5)
  } finally {
    await app.close()
    await model.close()
  }
})

/** A phone photo: its Exif part holds a private text, and a tag that turns the picture to landscape. */
function privatePhoto(): string {
  const file = path.join(tmpDir('roughcut-assistant-photo-'), 'IMG_0009.jpg')
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=1200x1600:c0=red:c1=blue:seed=3', '-frames:v', '1', file], { timeout: 30_000 })
  const tiff = Buffer.concat([Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x02\x01\x0e\0\x02\0\0\0\x10\0\0\0\x26\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0', 'latin1'), Buffer.from('SECRET-POSITION\0', 'latin1')])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(tiff.length + 2, 2)
  const jpeg = readFileSync(file)
  writeFileSync(file, Buffer.concat([jpeg.subarray(0, 2), head, tiff, jpeg.subarray(2)]))
  return file
}

test('the assistant sees small pictures only while the user allows it', async () => {
  test.setTimeout(120_000)
  const model = await standIn()
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-pictures-profile-') })
  const jpegs = (raw: string) => [...raw.matchAll(/data:image\/jpeg;base64,([^"]+)/g)].map(m => Buffer.from(m[1]!, 'base64'))
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 860))
    await newProject(page, { parentFolder: tmpDir('roughcut-pictures-projects-'), name: 'Pictures', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
    const photo = privatePhoto()
    expect(readFileSync(photo).includes('SECRET-POSITION')).toBe(true)
    for (const file of [...footage().slice(0, 2), photo]) await invokeCmd(page, 'import_media', { path: file })
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).total).toBe(3)
    await invokeCmd(page, 'library_analyze')
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).analyzed, { timeout: 60_000 }).toBe(3)
    const settings = { provider: 'custom', model: 'stand-in', url: model.url, input_price: null, output_price: null, message_limit_usd: 1, month_limit_usd: 10 }
    await invokeCmd(page, 'assistant_configure', { settings: { ...settings, provider: 'anthropic', model: 'claude-opus-5-6', url: '' } })
    await invokeCmd(page, 'assistant_save_key', { provider: 'anthropic', key: 'not-a-real-key' })
    await invokeCmd(page, 'assistant_consent', { host: 'api.anthropic.com' })
    await page.reload()
    const panel = page.locator('.assistant')
    const card = panel.getByRole('region', { name: 'Let the assistant see your shots?' })
    await expect(card.getByText(/to api\.anthropic\.com, at most 12/)).toBeVisible()
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 })
    await shoot(page, 'assistant-pictures-consent')

    await panel.getByRole('button', { name: 'Assistant settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Assistant settings' })
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Other compatible service' }).click()
    await dialog.getByRole('textbox', { name: 'Address' }).fill(model.url)
    await dialog.getByRole('textbox', { name: 'Model' }).fill('stand-in')
    await dialog.getByRole('button', { name: 'Save' }).click()
    const input = panel.getByRole('textbox')
    await input.fill('Make a reel')
    await input.press('Enter')
    await panel.getByRole('button', { name: 'Add to timeline' }).click()
    await expect.poll(async () => (await everyLayer(page)).length).toBeGreaterThan(2)

    await input.fill('Look at my shots')
    await input.press('Enter')
    await expect(panel.getByText(/I could not do that.*did not allow pictures/)).toBeVisible()
    expect(model.seen.flatMap(s => jpegs(s.raw)), 'no permission, no picture').toEqual([])

    await card.getByRole('button', { name: 'Allow pictures' }).click()
    await expect(card).toHaveCount(0)
    await input.fill('Look at my shots again')
    await input.press('Enter')
    await expect(panel.getByText('I looked at your shots and at the video.')).toBeVisible({ timeout: 60_000 })
    await expect(panel.getByText(/^3 pictures for 127/)).toHaveCount(2)
    await shoot(page, 'assistant-pictures')
    const seen = jpegs(model.seen.at(-1)!.raw)
    expect(seen).toHaveLength(6)
    const sizes = seen.map((jpeg, i) => {
      const file = path.join(tmpDir('roughcut-pictures-out-'), `${i}.jpg`)
      writeFileSync(file, jpeg)
      if (process.env.ROUGHCUT_SHOTS_DIR) writeFileSync(path.join(process.env.ROUGHCUT_SHOTS_DIR, `sent-${i}.jpg`), jpeg)
      expect(jpeg.includes('SECRET-POSITION'), 'no metadata of the photo').toBe(false)
      expect(jpeg.includes('Exif')).toBe(false)
      return execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()
    })
    for (const size of sizes) expect(Math.max(...size.split(',').map(Number)), size).toBeLessThanOrEqual(768)
    expect(sizes.slice(0, 3).sort(), 'the photo is not on its side').toEqual(['640,360', '640,360', '768,576'])
    expect(sizes.slice(3), 'the video has the shape of the canvas').toEqual(['432,768', '432,768', '432,768'])

    await panel.getByRole('button', { name: 'Assistant settings' }).click()
    await dialog.getByRole('switch', { name: 'Let the assistant see pictures' }).click()
    await expect(dialog.getByRole('switch', { name: 'Let the assistant see pictures' })).not.toBeChecked()
    await shoot(page, 'assistant-pictures-settings')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await input.fill('Hello')
    await input.press('Enter')
    await expect(panel.getByText('Hello.', { exact: true })).toBeVisible()
    expect(jpegs(model.seen.at(-1)!.raw), 'old pictures are gone from the chat').toEqual([])
  } finally {
    await app.close()
    await model.close()
  }
})
