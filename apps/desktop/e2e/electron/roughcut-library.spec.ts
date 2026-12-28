import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { LibrarySearchResult, LibraryStatus } from '../../src/shared/library'
import type { McpInfoView } from '../../src/renderer/ipc'
import { invokeCmd, launchApp, rootSummary, tmpDir } from './helpers/driver'

const FFMPEG = process.env.FFMPEG || 'ffmpeg'
const COAST = '/System/Library/Desktop Pictures/.thumbnails/Catalina Coast.heic'
const FONT = '/System/Library/Fonts/Helvetica.ttc'
test.skip(process.platform !== 'darwin' || !existsSync(COAST), 'needs the picture labels and a sample photo of macOS')

const run = (args: string[]) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { timeout: 60_000 })
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

interface Layer { t_start_us: number; t_end_us: number; params: { kind: string; media_id?: string; src_in_us?: number; src_out_us?: number } }
interface Root { tracks: Array<{ layers: Layer[] }> }

function makeFootage(dir: string): string[] {
  const photo = path.join(dir, 'photo.jpg')
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '1280', COAST, '--out', photo], { stdio: 'ignore' })
  const h264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']
  const coast = path.join(dir, 'IMG_0001.mp4')
  run(['-loop', '1', '-i', photo, '-f', 'lavfi', '-i', 'sine=duration=20', '-t', '20', '-r', '30', '-vf', "crop=406:720:x='t*10':y=0", ...h264, '-c:a', 'aac', coast])
  const sign = path.join(dir, 'IMG_0002.mp4')
  run(['-f', 'lavfi', '-i', 'color=c=0x204060:size=1280x720:rate=30:duration=3', '-vf', `drawtext=fontfile=${FONT}:text='NIGHT MARKET':fontsize=120:fontcolor=white:x=(w-tw)/2:y=(h-th)/2`, ...h264, sign])
  const black = path.join(dir, 'IMG_0003.mp4')
  run(['-f', 'lavfi', '-i', 'color=c=black:size=1280x720:rate=30:duration=2', ...h264, black])
  return [coast, sign, black]
}

async function agent(page: Page) {
  const info = await page.evaluate(() => window.api.mcp.getInfo()) as McpInfoView
  const client = new Client({ name: 'roughcut-library', version: '1' }, { capabilities: {} })
  await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
  return {
    client,
    call: async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy()
      return result.structuredContent as T
    },
  }
}

const status = (page: Page) => invokeCmd<LibraryStatus>(page, 'library_status')

test('footage analysis survives a crash, answers searches, places a moment, and serves a second project', async () => {
  test.setTimeout(180_000)
  const sources = makeFootage(tmpDir('roughcut-library-src-'))
  const before = sources.map(digest)
  const userDataDir = tmpDir('roughcut-library-profile-')
  const projects = tmpDir('roughcut-library-projects-')
  let app: ElectronApplication, page: Page
  ;({ app, page } = await launchApp({ userDataDir }))
  try {
    let { client, call } = await agent(page)
    const create = (name: string) => call('create_project', { parent_folder: projects, name, width: 1080, height: 1920, fps: { num: 30, den: 1 } })
    await create('Reel')
    await call('import_media', { paths: sources })
    await expect.poll(async () => (await status(page)).total).toBe(3)
    await invokeCmd(page, 'project_save')

    await page.getByRole('button', { name: 'Find moments in your footage' }).click()
    await page.getByRole('button', { name: 'Analyze 3 files' }).click()
    await expect.poll(async () => (await status(page)).running, { intervals: [20] }).not.toBeNull()
    await client.close()
    const exited = new Promise(done => app.process().once('exit', done))
    app.process().kill('SIGKILL')
    await exited

    ;({ app, page } = await launchApp({ userDataDir }))
    ;({ client, call } = await agent(page))
    await call('open_project', { path: path.join(projects, 'Reel') })
    await expect.poll(async () => (await status(page)).queued, { timeout: 60_000, message: 'the queue continues with no press' }).toBe(0)
    expect(await status(page)).toMatchObject({ total: 3, analyzed: 3, failed: [] })

    const find = (query: string, more = {}) => call<LibrarySearchResult>('search_footage', { query, ...more })
    const names = (r: LibrarySearchResult) => [...new Set(r.moments.map(m => m.label))]
    expect(names(await find('sky'))).toEqual(['IMG_0001.mp4'])
    expect(names(await find('market')), 'text in the picture').toEqual(['IMG_0002.mp4'])
    expect(names(await find('sky', { orientation: 'landscape' }))).toEqual([])
    expect(names(await find('')), 'a black clip is not usable').not.toContain('IMG_0003.mp4')
    expect(names(await find('', { usable_only: false }))).toContain('IMG_0003.mp4')

    const search = page.getByRole('searchbox', { name: /^Search: / })
    await page.getByRole('button', { name: 'Not Now' }).click()
    await page.getByRole('button', { name: 'Find moments in your footage' }).click()
    await search.fill('sky')
    const moments = page.getByTestId('library-moment')
    await expect(moments).toHaveCount(3)
    await expect(moments.locator('img')).toHaveCount(3)
    if (process.env.ROUGHCUT_SHOTS_DIR) {
      mkdirSync(process.env.ROUGHCUT_SHOTS_DIR, { recursive: true })
      await page.screenshot({ path: path.join(process.env.ROUGHCUT_SHOTS_DIR, 'library.png') })
    }
    const similar = page.getByRole('checkbox', { name: 'Hide similar shots' })
    await similar.check()
    await expect(moments, 'one slow pan is one view').toHaveCount(1)
    await expect(page.getByText('2 similar hidden')).toBeVisible()
    await similar.uncheck()
    await expect(moments).toHaveCount(3)
    const second = (await find('sky')).moments[1]!
    await moments.nth(1).getByRole('button').click()
    await expect.poll(async () => (await rootSummary<Root>(page)).tracks.flatMap(t => t.layers).filter(l => l.params.kind === 'VideoClip')).toHaveLength(1)
    const clip = (await rootSummary<Root>(page)).tracks.flatMap(t => t.layers).find(l => l.params.kind === 'VideoClip')!
    expect(clip.params).toMatchObject({ media_id: second.media_id, src_in_us: second.src_start_us, src_out_us: second.src_end_us })
    expect(second.src_end_us - second.src_start_us, 'one moment, not the full 20 s take').toBeLessThan(10_000_000)

    await create('Vlog')
    await call('import_media', { paths: sources })
    await expect.poll(() => status(page), { message: 'the second project uses the stored analysis' })
      .toMatchObject({ total: 3, analyzed: 3, queued: 0 })
    expect(names(await find('market'))).toEqual(['IMG_0002.mp4'])
    expect(sources.map(digest)).toEqual(before)
    await client.close()
  } finally {
    await app.close()
  }
})
