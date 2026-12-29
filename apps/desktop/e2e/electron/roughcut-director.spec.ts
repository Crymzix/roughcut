import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import type { VideoState } from '../../src/shared/video'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { hashOf } from './helpers/footage'

const COAST = '/System/Library/Desktop Pictures/.thumbnails/Catalina Coast.heic'
test.skip(process.platform !== 'darwin' || !existsSync(COAST), 'needs the footage analysis and a sample photo of macOS')

const KEY = 'stand-in-google-key'
const NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo']

function footage(): string[] {
  const dir = tmpDir('roughcut-director-src-')
  const photo = path.join(dir, 'photo.jpg')
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '1280', COAST, '--out', photo], { stdio: 'ignore' })
  return NAMES.map((name, i) => {
    const file = path.join(dir, `${name}.mov`)
    execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', photo, '-f', 'lavfi', '-i', `sine=f=${300 + i * 60}:d=8`, '-t', '8', '-r', '30',
      '-vf', `crop=404:720:x='${i * 180}+t*10':y=0,hue=h=${i * 40},scale=1080:1924,crop=1080:1920`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file], { timeout: 60_000 })
    return file
  })
}

/** Gives notes for each clip, then plans a cut, then asks for one change of the draft. */
async function standIn() {
  const asked: Array<{ model: string; video: boolean; prompt: string; raw: string }> = []
  let drafts = 0
  let refuse = false
  const server = createServer((q, s) => {
    const chunks: Buffer[] = []
    q.on('data', (d: Buffer) => chunks.push(d)).on('end', () => {
      const raw = Buffer.concat(chunks).toString()
      if (q.method === 'GET') { s.writeHead(q.headers['x-goog-api-key'] === KEY ? 200 : 400).end('{}'); return }
      const { contents: [{ parts }] } = JSON.parse(raw) as { contents: [{ parts: Array<{ text?: string; inlineData?: { data: string } }> }] }
      const prompt = parts.at(-1)!.text!
      const video = parts.some(p => p.inlineData)
      asked.push({ model: /models\/([^:]+):/.exec(q.url!)![1]!, video, prompt, raw })
      if (refuse) { s.writeHead(403).end('The key has no permission.'); return }
      const wanted = [...prompt.matchAll(/^Part (\d+): ([\d.]+) to ([\d.]+)$/gm)]
      const shots = [...prompt.matchAll(/^(S\d+) \(file \d+, from ([\d.]+) to/gm)].map(m => ({ shot: m[1]!, from_s: Number(m[2]) + 1, length_s: 1.5 }))
      const answer = wanted.length ? { parts: wanted.map(([, part, from]) => ({ part: Number(part), shows: 'Waves roll to a long coast.', sound: 'Wind', problem: '', best_s: Number(from) + 1, opening: 7, ending: 5 })) }
        : !video ? { story: 'The coast gets closer with each shot.', title: 'Long coast', look: 'film', shots: [shots[2], shots[0], shots[1]] }
          : drafts++ ? { problems: '', ready: true, shots: [] } : { problems: 'The start is weak.', ready: false, shots: [shots[1], shots[0], shots[2]] }
      s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer) }] } }], usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 200, thoughtsTokenCount: 100 } }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  return { asked, refuse: () => { refuse = true }, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise(r => { server.closeAllConnections(); server.close(r) }) }
}

async function shoot(page: Page, name: string) {
  const dir = process.env.ROUGHCUT_SHOTS_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`) })
}

test('the user adds the key before the footage, then Gemini directs the video and watches its draft, and the first video stays', async () => {
  test.setTimeout(300_000)
  const service = await standIn()
  const files = footage()
  const before = files.map(hashOf)
  const userDataDir = tmpDir('roughcut-director-profile-')
  const { app, page } = await launchApp({ userDataDir, env: { ROUGHCUT_E2E_VIDEO_URL: service.url } })
  const state = () => invokeCmd<CreationState>(page, 'creation_state')
  const studied = () => expect.poll(async () => { const s = await state(); return s.job?.state === 'running' || s.study?.state === 'running' }, { timeout: 120_000, intervals: [500] }).toBe(false)
  try {
    await app.evaluate(({ app: a, BrowserWindow }, folder) => { a.setPath('documents', folder); BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900) }, tmpDir('roughcut-documents-'))
    const home = page.getByRole('region', { name: 'Let Gemini direct your videos' })
    await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 20_000 })
    await shoot(page, 'gemini-home')
    await home.getByRole('button', { name: 'Add Gemini key' }).click()
    const dialog = page.getByRole('dialog', { name: 'Let Gemini direct your videos' })
    await dialog.getByLabel('Google Gemini key').fill('wrong-key')
    await dialog.getByRole('button', { name: 'Let Gemini direct' }).click()
    await expect(dialog.getByRole('alert')).toHaveText('Google did not accept this key. Check that you copied all of it.')
    expect((await invokeCmd<VideoState>(page, 'video_watch_state')).has_key, 'the app does not keep a wrong key').toBe(false)
    await dialog.getByLabel('Google Gemini key').fill(KEY)
    await expect(dialog.getByText(/costs about \$\d/)).toBeVisible()
    await shoot(page, 'gemini-key')
    await dialog.getByRole('button', { name: 'Let Gemini direct' }).click()
    await expect(home.getByText(/It is on/)).toBeVisible()
    await shoot(page, 'gemini-on')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('#settings-tab-footage').click()
    await expect(page.locator('#settings-panel-footage').getByText(/It is on/)).toBeVisible()
    await shoot(page, 'gemini-settings')
    await page.keyboard.press('Escape')
    expect(service.asked, 'the setup sends no footage').toEqual([])
    await invokeCmd(page, 'creation_start', { paths: files })
    await expect.poll(async () => { const { job } = await state(); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 120_000 }).toBe('ready')
    const first = await state()
    const card = page.getByRole('region', { name: 'Gemini as the director.' })
    await studied()

    const done = await state()
    expect(done.study).toMatchObject({ state: 'ready', trouble: null })
    expect(done.current, 'the first video stays on the timeline').toBe(first.current)
    expect(done.shots).toEqual(first.shots)
    const version = done.versions.find(v => v.id === done.study!.version)!
    expect(version).toMatchObject({ directed: 'The coast gets closer with each shot.', name: 'Long coast', clips: 3 })
    expect(existsSync(version.preview!)).toBe(true)
    await page.getByRole('button', { name: 'Look at it' }).click()
    await expect(page.getByText(/The idea of Gemini: The coast gets closer/)).toBeVisible()
    await shoot(page, 'director-ready')

    const clips = service.asked.filter(a => /^Part 1:/m.test(a.prompt))
    const listed = [...service.asked.at(-1)!.prompt.matchAll(/^S\d+ \(file/gm)]
    expect(clips.length, 'only the clips that the video can use').toBe(listed.length)
    expect(clips.length).toBeGreaterThanOrEqual(3)
    const boss = service.asked.filter(a => !clips.includes(a))
    expect(boss.map(a => [a.model, a.video])).toEqual([['gemini-4-neon', false], ['gemini-4-neon', true], ['gemini-4-neon', true]])
    for (const a of service.asked) expect(a.raw).not.toMatch(new RegExp(`${KEY}|/Users/|roughcut-director|${NAMES.map(n => `${n}\\.mov`).join('|')}`))

    await invokeCmd(page, 'creation_restore', { id: version.id })
    expect((await state()).shots.map(s => Math.round(s.length_us / 1e5))).toEqual([15, 15, 15])
    const labels = (await state()).shots.map(s => s.label)
    expect(labels, 'the change after the draft counts: the second clip, the first, the third').toEqual([[...labels].sort()[1], [...labels].sort()[0], [...labels].sort()[2]])

    service.refuse()
    await page.getByRole('button', { name: 'Try a variation' }).click()
    await studied()
    const fallback = await state()
    expect(fallback.job, 'a refusal does not stop the change').toMatchObject({ state: 'ready', error: null })
    expect(fallback.notes.map(n => n.code)).toContain('not_directed')
    await shoot(page, 'director-refused')
    await card.getByRole('button', { name: 'Turn off' }).click()
    await expect(card.getByRole('button', { name: 'Let Gemini direct' })).toBeVisible()
    expect((await state()).director?.on).toBe(false)
    const sent = service.asked.length
    await page.getByRole('button', { name: 'Try a variation' }).click()
    await studied()
    expect((await state()).job, 'the app makes the change alone').toMatchObject({ state: 'ready', error: null })
    expect(service.asked.length, 'nothing goes to the service after the user turned it off').toBe(sent)
    expect(files.map(hashOf), 'the original files stay the same').toEqual(before)
    expect(readFileSync(path.join(userDataDir, 'cloud_keys.json'), 'utf8')).not.toContain(KEY)
  } finally {
    await app.close()
    await service.close()
  }
})
