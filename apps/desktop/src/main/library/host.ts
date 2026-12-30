import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, promises as fs, rmSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { MediaItem } from '../state/model'
import type { LibraryAi } from '../ai/local-models'
import { decodeMono } from './beats'
import { FootageLibrary, type LibraryDeps, type Span } from './library'
import { withSmallCopy } from './small-copy'
import { LibraryStore } from './store'
import type { Vision } from './vision'
import { normalRange } from '../media/normalRange'

export interface ShotScanner {
  analyzeShotsFloor(mediaJson: string): Promise<string>
  shotDefaultOpts(): string
  reduceShotReport(report: string, sensitivity: number, minShotUs: number, inUs: number, outUs: number): string
}

interface Native extends ShotScanner {
  attachShotStats(mediaJson: string, spansJson: string): Promise<string>
  mcpReadResource(uri: string, injection?: string): Promise<string>
}

interface LibraryHost extends Pick<LibraryDeps, 'pool' | 'busy' | 'send'> {
  dir: string
  scratch: string
  vision: Vision
  ai: LibraryAi
  backend: Native
}

const FRAMES_AT_ONCE = 3
const STRIP_RATE = 5
const STRIP_SIDE = 640
const STRIP_LONGEST = 60

/** One decoder call for all pictures. Each picture is the last frame at or before its time. */
export async function cutStrip(file: string, folder: string, startUs: number, lengthUs: number): Promise<{ files: string[]; timesUs: number[] }> {
  const rate = Math.min(STRIP_RATE, STRIP_LONGEST / (lengthUs / 1e6))
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-nostdin', '-ss', String(startUs / 1e6), '-t', String(lengthUs / 1e6), '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', `fps=${rate}:round=up,scale=${STRIP_SIDE}:${STRIP_SIDE}:force_original_aspect_ratio=decrease${await normalRange(file)}`, '-q:v', '4', path.join(folder, '%04d.jpg')], { timeout: 120_000 })
  const names = (await fs.readdir(folder)).filter(f => f.endsWith('.jpg')).sort()
  const files = names.map((_, i) => ({ file: path.join(folder, names[i]!), t: startUs + Math.round(i * 1e6 / rate) })).filter(f => f.t < startUs + lengthUs)
  return { files: files.map(f => f.file), timesUs: files.map(f => f.t) }
}

function smallOf(item: MediaItem): string | null {
  const small = item.kind === 'Video' && item.decode_route.route !== 'bypass' ? item.decode_route.quick_proxy : null
  return small && existsSync(small) ? small : null
}

export async function cutFrame(file: string, timeUs: number, to: string): Promise<void> {
  await promisify(execFile)('ffmpeg', ['-v', 'error', '-nostdin', '-ss', String(timeUs / 1e6), '-i', file, '-map', '0:v:0', '-frames:v', '1', '-q:v', '3', to], { timeout: 60_000 })
  if (!existsSync(to)) throw new Error(`No picture at ${timeUs / 1e6} s`)
}

export async function findShots(backend: ShotScanner, item: MediaItem, shortest_us?: number): Promise<Span[]> {
  const { sensitivity, min_shot_us } = JSON.parse(backend.shotDefaultOpts()) as { sensitivity: number; min_shot_us: number }
  const scan = await backend.analyzeShotsFloor(JSON.stringify(item))
  const { shots } = JSON.parse(backend.reduceShotReport(scan, sensitivity, shortest_us ?? min_shot_us, 0, item.metadata.duration_us ?? 0)) as { shots: Array<{ t_start_us: number; t_end_us: number }> }
  return shots.map(s => ({ start_us: s.t_start_us, end_us: s.t_end_us }))
}

export function openLibrary({ dir, scratch, backend, ...rest }: LibraryHost): FootageLibrary {
  mkdirSync(dir, { recursive: true })
  rmSync(scratch, { recursive: true, force: true })

  const frame = async (item: MediaItem, timeUs: number, file: string) => {
    const uri = `media://${item.id}/frame/${timeUs}`
    const answer = JSON.parse(await backend.mcpReadResource(uri, JSON.stringify({ media: item }))) as { result?: { contents?: Array<{ blob?: string }> }; error?: { message?: string } }
    const blob = answer.result?.contents?.[0]?.blob
    if (typeof blob !== 'string') throw new Error(answer.error?.message ?? `No picture at ${timeUs / 1e6} s`)
    await fs.writeFile(file, Buffer.from(blob, 'base64'))
  }

  return new FootageLibrary({
    ...rest,
    store: new LibraryStore(path.join(dir, 'library.db')),
    shots: async item => findShots(backend, await withSmallCopy(item, rest.pool)),
    sound: item => decodeMono(item.path_abs),
    stats: async (item, spans) => JSON.parse(await backend.attachShotStats(JSON.stringify(item),
      JSON.stringify(spans.map(s => ({ t_start_us: s.start_us, t_end_us: s.end_us }))))) as Awaited<ReturnType<LibraryDeps['stats']>>,
    strip: async (item, startUs, lengthUs) => {
      const now = await withSmallCopy(item, rest.pool)
      const small = smallOf(now)
      const folder = path.join(scratch, randomUUID())
      await fs.mkdir(folder, { recursive: true })
      const dispose = () => fs.rm(folder, { recursive: true, force: true })
      try { return { ...await cutStrip(small ?? now.path_abs, folder, startUs, lengthUs), dispose } } catch (e) { await dispose(); throw e }
    },
    frames: async (item, timesUs) => {
      if (item.kind === 'Image') return { files: [item.path_abs], dispose: async () => {} }
      const folder = path.join(scratch, randomUUID())
      await fs.mkdir(folder, { recursive: true })
      const dispose = () => fs.rm(folder, { recursive: true, force: true })
      const files = timesUs.map((_, i) => path.join(folder, `${i}.jpg`))
      const small = smallOf(await withSmallCopy(item, rest.pool))
      try {
        for (let i = 0; i < files.length; i += FRAMES_AT_ONCE) {
          await Promise.all(files.slice(i, i + FRAMES_AT_ONCE).map((file, j) => small ? cutFrame(small, timesUs[i + j]!, file) : frame(item, timesUs[i + j]!, file)))
        }
      } catch (e) { await dispose(); throw e }
      return { files, dispose }
    },
  })
}
