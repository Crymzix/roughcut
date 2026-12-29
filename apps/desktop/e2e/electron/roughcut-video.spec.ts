import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { AssistantState } from '../../src/shared/assistant'
import type { LibraryStatus } from '../../src/shared/library'
import type { VideoState } from '../../src/shared/video'
import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const COAST = '/System/Library/Desktop Pictures/.thumbnails/Catalina Coast.heic'
test.skip(process.platform !== 'darwin' || !existsSync(COAST), 'needs the footage analysis and a sample photo of macOS')

const KEY = 'stand-in-google-key'
const PLACE = '+07.8804+098.3923/'

function footage(): string[] {
  const dir = tmpDir('roughcut-video-src-')
  const photo = path.join(dir, 'photo.jpg')
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '1280', COAST, '--out', photo], { stdio: 'ignore' })
  return [0, 400].map((x, i) => {
    const file = path.join(dir, `IMG_000${i + 1}.mov`)
    execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', photo, '-f', 'lavfi', '-i', `sine=f=${300 + i * 60}:d=10`, '-t', '10', '-r', '30',
      '-vf', `crop=404:720:x='${x}+t*10':y=0,scale=1080:1924,crop=1080:1920`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      '-movflags', 'use_metadata_tags', '-metadata', `com.apple.quicktime.location.ISO6709=${PLACE}`, file], { timeout: 60_000 })
    return file
  })
}

async function shoot(page: Page, name: string) {
  const dir = process.env.ROUGHCUT_SHOTS_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`) })
}

interface Sent { path: string; key: unknown; raw: string; mp4: Buffer; prompt: string }

/** The video service, and a chat model that asks for one look at the finished video. */
async function standIn() {
  const videos: Sent[] = []
  const chats: string[] = []
  let hold: Promise<void> | null = null
  const server = createServer((q, s) => {
    const chunks: Buffer[] = []
    q.on('data', (d: Buffer) => chunks.push(d)).on('end', async () => {
      const raw = Buffer.concat(chunks).toString()
      if (q.method === 'GET') { s.writeHead(200).end('{}'); return }
      if (q.url!.includes(':generateContent')) {
        const { contents } = JSON.parse(raw) as { contents: [{ parts: [{ inlineData: { data: string } }, { text: string }] }] }
        const [video, { text }] = contents[0].parts
        videos.push({ path: q.url!, key: q.headers['x-goog-api-key'], raw, mp4: Buffer.from(video.inlineData.data, 'base64'), prompt: text })
        await hold
        const parts = [...text.matchAll(/^Part (\d+): ([\d.]+) to ([\d.]+)$/gm)]
        const answer = parts.length
          ? { parts: parts.map(([, part, from]) => ({ part: Number(part), shows: 'A longtail boat turns to the beach and throws up spray.', sound: 'A loud engine', problem: '', best_s: Number(from) + 1, opening: 9, ending: 3 })) }
          : { summary: 'Two calm shots.', opening: 'It starts slowly.', pace: 'Even.', sound: 'Only tones.', faults: [{ at_s: 1, fault: 'The first shot is slow.', advice: 'Cut 1 s earlier.' }] }
        s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer) }] } }], usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 200, thoughtsTokenCount: 100 } }))
        return
      }
      chats.push(raw)
      const { messages } = JSON.parse(raw) as { messages: Array<{ role: string; content: string }> }
      const answers = messages.slice(messages.findLastIndex(m => m.role === 'user')).filter(m => m.role === 'tool')
      const send = (v: unknown) => s.write(`data: ${JSON.stringify(v)}\n\n`)
      s.writeHead(200, { 'content-type': 'text/event-stream' })
      if (answers.length) send({ choices: [{ delta: { content: `Report: ${answers[0]!.content}` } }] })
      else send({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${chats.length}`, type: 'function', function: { name: 'watch_video', arguments: '{}' } }] } }] })
      send({ choices: [{ delta: {}, finish_reason: answers.length ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20 } })
      s.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return {
    videos, chats, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    holdVideos: () => { let go!: () => void; hold = new Promise(r => { go = () => { hold = null; r() } }); return go },
    close: () => new Promise(r => { server.closeAllConnections(); server.close(r) }),
  }
}

function probe(mp4: Buffer, name: string) {
  const file = path.join(tmpDir('roughcut-video-sent-'), 'sent.mp4')
  writeFileSync(file, mp4)
  if (process.env.ROUGHCUT_SHOTS_DIR) writeFileSync(path.join(process.env.ROUGHCUT_SHOTS_DIR, `${name}.mp4`), mp4)
  return JSON.parse(execFileSync(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' })) as
    { streams: Array<{ codec_type: string; width?: number; height?: number }>; format: { duration: string; tags?: Record<string, string> } }
}

test('the video service watches small private copies only while the user allows it, and the assistant uses its notes', async () => {
  test.setTimeout(180_000)
  const service = await standIn()
  const sources = footage()
  const originals = sources.map(f => readFileSync(f))
  expect(originals[0]!.includes(PLACE), 'the source holds a position').toBe(true)
  const userDataDir = tmpDir('roughcut-video-profile-')
  const { app, page } = await launchApp({ userDataDir, env: { ROUGHCUT_E2E_VIDEO_URL: service.url } })
  const state = () => invokeCmd<VideoState>(page, 'video_watch_state')
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 860))
    await newProject(page, { parentFolder: tmpDir('roughcut-video-projects-'), name: 'Boats', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
    for (const file of sources) await invokeCmd(page, 'import_media', { path: file })
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).total).toBe(2)
    await invokeCmd(page, 'library_analyze')
    await expect.poll(async () => (await invokeCmd<LibraryStatus>(page, 'library_status')).steps_left, { timeout: 60_000 }).toBe(0)
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 })

    await page.getByRole('button', { name: 'Find moments in your footage' }).click()
    const row = page.getByRole('region', { name: 'Watch with Gemini' })
    await shoot(page, 'video-offer')
    await row.getByRole('button', { name: 'Set up' }).click()
    const dialog = page.getByRole('dialog', { name: 'Watch with Gemini' })
    await expect(dialog.getByText(/generativelanguage\.googleapis\.com/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Allow videos' })).toBeDisabled()
    await dialog.getByLabel('Google Gemini key').fill(KEY)
    await shoot(page, 'video-consent')
    await dialog.getByRole('button', { name: 'Allow videos' }).click()
    await expect(row.getByText(/has not watched 2 clips.*at most \$/)).toBeVisible()
    await shoot(page, 'video-ready')
    expect(service.videos, 'the permission alone sends nothing').toEqual([])

    const go = service.holdVideos()
    await row.getByRole('button', { name: 'Send and watch' }).click()
    await expect(row.getByText(/Gemini watches IMG_000/)).toBeVisible()
    await expect.poll(() => service.videos.length).toBe(1)
    await shoot(page, 'video-running')
    go()
    await expect(row.getByText('Gemini watched all usable clips.')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('library-moment').first().getByText(/longtail boat turns/)).toBeVisible()
    await page.getByRole('searchbox').fill('spray')
    await expect(page.getByTestId('library-moment').first().getByText(/longtail boat turns/)).toBeVisible()
    await shoot(page, 'video-notes')

    expect(service.videos).toHaveLength(2)
    for (const [i, sent] of service.videos.entries()) {
      expect(sent).toMatchObject({ key: KEY, path: '/v1beta/models/gemini-helium:generateContent' })
      expect(sent.raw).not.toContain(KEY)
      expect(sent.raw).not.toMatch(/IMG_000|\/Users\/|roughcut-video/)
      expect(sent.mp4.includes('+07.8804'), 'no position').toBe(false)
      const { streams, format } = probe(sent.mp4, `sent-clip-${i}`)
      expect(streams.map(s => s.codec_type).sort()).toEqual(['audio', 'video'])
      const picture = streams.find(s => s.codec_type === 'video')!
      expect(picture.height, 'the copy is small').toBeLessThanOrEqual(640)
      expect(picture.width! / picture.height!, 'the copy keeps its shape').toBeCloseTo(1080 / 1920, 1)
      expect(Number(format.duration)).toBeCloseTo(10, 0)
      expect(JSON.stringify(format.tags)).not.toMatch(/location/i)
    }
    sources.forEach((f, i) => expect(readFileSync(f).equals(originals[i]!), 'the original stays as it is').toBe(true))

    const settings = { provider: 'custom', model: 'stand-in', url: `${service.url}/v1`, input_price: null, output_price: null, message_limit_usd: 1, month_limit_usd: 10 }
    await invokeCmd(page, 'assistant_configure', { settings })
    const found = await invokeCmd<{ moments: Array<{ media_id: string }> }>(page, 'library_search', { query: { text: '', orientation: 'any', usable_only: true, hide_similar: false } })
    expect(found.moments.length).toBeGreaterThan(1)
    await page.getByRole('searchbox').fill('')
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: /^Add to end of timeline/ }).nth(i).click()
      await expect.poll(async () => (await rootSummary<{ tracks: Array<{ layers: Array<{ params: { kind: string } }> }> }>(page)).tracks.flatMap(t => t.layers).filter(l => l.params.kind === 'VideoClip').length).toBe(i + 1)
    }
    const panel = page.locator('.assistant')
    await page.reload()
    const input = panel.getByRole('textbox')
    await input.fill('Is my video good?')
    await input.press('Enter')
    await expect(panel.getByText(/Report:.*The first shot is slow/)).toBeVisible({ timeout: 90_000 })
    await expect(panel.getByText(/generativelanguage\.googleapis\.com watched/)).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(panel.getByText(/this month \$/)).toBeVisible()
    await shoot(page, 'video-report')
    const reel = probe(service.videos.at(-1)!.mp4, 'sent-reel')
    expect(reel.streams.map(s => s.codec_type).sort(), 'the finished video has its sound').toEqual(['audio', 'video'])
    expect(service.chats[0]).toContain('videos: allowed')
    expect((await invokeCmd<AssistantState>(page, 'assistant_state')).spent_month_usd).toBeGreaterThan(0)

    await row.getByRole('button', { name: 'Settings for Gemini videos' }).click()
    await dialog.getByRole('button', { name: 'Turn off' }).click()
    await expect(row.getByRole('button', { name: 'Set up' })).toBeVisible()
    expect((await state()).permission).toBe('declined')
    const before = service.videos.length
    await input.fill('And now?')
    await input.press('Enter')
    await expect(panel.getByText(/did not allow videos/)).toBeVisible({ timeout: 30_000 })
    expect(service.videos).toHaveLength(before)
    expect(readFileSync(path.join(userDataDir, 'cloud_keys.json'), 'utf8')).not.toContain(KEY)
  } finally {
    await app.close()
    await service.close()
  }
})
