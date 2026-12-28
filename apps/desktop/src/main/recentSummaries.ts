import path from 'node:path'
import type { RecentEntry, RecentSummary } from '../shared/recents'
import { PROJECT_FILE } from '../shared/projectFile'

export interface SummaryFs {
  readText(file: string): Promise<string>
  /** File names in a folder; rejects when the folder is absent. */
  list(dir: string): Promise<string[]>
}

const HASH = /^[0-9a-f]{16,128}$/

function dimension(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

async function posterOf(fs: SummaryFs, dir: string, hashes: readonly string[]): Promise<string | null> {
  for (const hash of hashes) {
    const folder = path.join(dir, 'Cache', 'thumbnails', hash)
    const frames = (await fs.list(folder).catch(() => [] as string[])).filter(name => /^\d+\.jpg$/.test(name)).sort()
    const middle = frames[Math.floor(frames.length / 2)]
    if (middle !== undefined) return path.join(folder, middle)
  }
  return null
}

async function summarize(fs: SummaryFs, dir: string): Promise<RecentSummary> {
  const text = await fs.readText(path.join(dir, PROJECT_FILE)).catch(() => null)
  if (text === null) return { path: dir, available: false, width: null, height: null, clips: 0, poster: null }
  let project: Record<string, unknown>
  try { project = record(JSON.parse(text)) } catch { project = {} }
  const root = record(record(project.compositions)[String(project.root_id)])
  const media = Object.values(record(project.media_pool)).map(record)
  const hashes = media
    .filter(item => item.kind === 'Video' || item.kind === 'Image')
    .map(item => item.file_hash_blake3)
    .filter((hash): hash is string => typeof hash === 'string' && HASH.test(hash))
  return {
    path: dir, available: true,
    width: dimension(root.width), height: dimension(root.height),
    clips: media.length, poster: await posterOf(fs, dir, hashes),
  }
}

/** What the dashboard shows for each recent project, read from its folder without opening it. */
export function summarizeRecents(fs: SummaryFs, entries: readonly RecentEntry[]): Promise<RecentSummary[]> {
  return Promise.all(entries.map(entry => summarize(fs, entry.path)))
}
