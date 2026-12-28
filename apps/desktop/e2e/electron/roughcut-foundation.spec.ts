import { test, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { invokeCmd, launchApp, rootSummary, tmpDir } from './helpers/driver'
import type { McpInfoView } from '../../src/renderer/ipc'

const FFMPEG = process.env.FFMPEG || 'ffmpeg'
const FFPROBE = process.env.FFPROBE || 'ffprobe'

interface Layer { id: string; t_start_us: number; t_end_us: number }
interface Root { tracks: Array<{ id: string; layers: Layer[] }> }
interface Placed { layer_id: string; track_id: string; t_start_us: number; t_end_us: number }

const run = (args: string[]) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { timeout: 60_000 })
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

function makeFootage(dir: string): string[] {
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3:sample_rate=48000']
  const landscape = path.join(dir, 'beach-4k-hevc.mov')
  run(['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=30:duration=3', ...tone,
    '-c:v', 'hevc_videotoolbox', '-b:v', '20M', '-tag:v', 'hvc1', '-c:a', 'aac', '-shortest', landscape])
  const flat = path.join(dir, 'flat.mov')
  run(['-f', 'lavfi', '-i', 'smptebars=size=1920x1080:rate=30:duration=3', ...tone,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', flat])
  const portrait = path.join(dir, 'market-rotated.mov')
  run(['-display_rotation', '90', '-i', flat, '-c', 'copy', portrait])
  const vfr = path.join(dir, 'boat-vfr.mp4')
  run(['-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=60:duration=3', ...tone,
    '-vf', "select='not(mod(n,2))+lt(mod(n,20),7)'", '-fps_mode', 'vfr',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', vfr])
  return [landscape, portrait, vfr]
}

test('phone footage survives import, manual edits, agent edits, reopen and vertical export', async () => {
  test.setTimeout(180_000)
  const sources = makeFootage(tmpDir('roughcut-foundation-src-'))
  const before = sources.map(digest)
  const { app, page } = await launchApp()
  let client: Client | undefined
  try {
    const info = await page.evaluate(() => window.api.mcp.getInfo()) as McpInfoView
    client = new Client({ name: 'roughcut-foundation', version: '1' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), {
      requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } },
    }))
    const call = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      const result = await client!.callTool({ name, arguments: args })
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy()
      return result.structuredContent as T
    }

    await call('create_project', {
      parent_folder: tmpDir('roughcut-foundation-project-'), name: 'Foundation',
      width: 1080, height: 1920, fps: { num: 30, den: 1 },
    })
    const { media } = await call<{ media: Array<{ media_id: string }> }>('import_media', { paths: sources })
    expect(media).toHaveLength(3)

    const { track_id } = await call<{ track_id: string }>('add_track', { label: 'Story' })
    const { layers } = await call<{ layers: Placed[] }>('add_layers', {
      layers: media.map((item, i) => ({
        track_id, t_start_us: i * 1_000_000, t_end_us: (i + 1) * 1_000_000,
        content: { kind: 'video', media_id: item.media_id, src_in_us: 500_000 },
      })),
    })
    expect(layers).toHaveLength(3)
    const [first, second, third] = layers as [Placed, Placed, Placed]
    const layerOf = async (id: string) => (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers).find((l) => l.id === id)

    await invokeCmd(page, 'trim_layer', { layerId: third.layer_id, edge: 'out', newTUs: 2_600_000 })
    const manual = await layerOf(third.layer_id)
    expect(manual?.t_end_us).toBe(2_600_000)

    await call('set_layer_flags', { layer_ids: [second.layer_id], locked: true })
    const refused = await client.callTool({ name: 'trim_layer', arguments: { layer_id: second.layer_id, edge: 'out', t_edge_us: 1_500_000 } })
    expect(refused.isError, 'an agent must not edit a locked clip').toBe(true)

    const checkpoint = await call<Record<string, unknown>>('create_checkpoint', { label: 'Before opening edit' })
    await call('trim_layer', { layer_id: first.layer_id, edge: 'out', t_edge_us: 700_000 })
    expect((await layerOf(first.layer_id))?.t_end_us).toBe(700_000)
    expect(await layerOf(third.layer_id), 'an unrelated agent edit keeps the manual trim').toEqual(manual)
    await call('restore_checkpoint', { checkpoint_id: checkpoint.checkpoint_id ?? checkpoint.id })
    expect((await layerOf(first.layer_id))?.t_end_us).toBe(1_000_000)
    expect(await layerOf(third.layer_id)).toEqual(manual)

    const output = path.join(tmpDir('roughcut-foundation-out-'), 'reel.mp4')
    const { job_id } = await call<{ job_id: string }>('start_export', {
      request_id: 'foundation', output_path: output, preset_id: 'builtin:match', settings: { fps: 30 },
    })
    await expect.poll(async () => (await call<{ job: { state: string } }>('get_export_status', { job_id })).job.state,
      { timeout: 90_000 }).toBe('completed')
    const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries',
      'stream=codec_type,width,height,duration', '-of', 'json', output], { encoding: 'utf8' })) as {
      streams: Array<{ codec_type: string; width?: number; height?: number; duration: string }>
    }
    const video = probe.streams.find((s) => s.codec_type === 'video')
    expect(video).toMatchObject({ width: 1080, height: 1920 })
    expect(Number(video!.duration)).toBeCloseTo(2.6, 1)
    expect(probe.streams.some((s) => s.codec_type === 'audio')).toBe(true)
    execFileSync(FFMPEG, ['-v', 'error', '-xerror', '-i', output, '-f', 'null', '-'], { timeout: 60_000 })

    await invokeCmd(page, 'project_save')
    const workspace = await invokeCmd<string>(page, 'workspace_dir')
    expect(workspace).toBeTruthy()
    const saved = (await rootSummary<Root>(page)).tracks
    await invokeCmd(page, 'project_open', { path: workspace })
    expect((await rootSummary<Root>(page)).tracks).toEqual(saved)
    expect(sources.map(digest), 'original media stays untouched').toEqual(before)
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
