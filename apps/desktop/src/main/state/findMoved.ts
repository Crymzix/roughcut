import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { MediaItem } from './model'

const MOST_FILES = 100_000

export interface FindMovedDeps {
  exists: (file: string) => boolean
  hashFile: (file: string) => Promise<string>
}

/** The new place of each lost file in a folder that the user chose. Size and content must agree, so a file with only the same name never counts. */
export async function findMoved(pool: Record<string, MediaItem>, folder: string, deps: FindMovedDeps): Promise<{ found: Array<{ media: string; path: string }>; missing: number }> {
  const lost = Object.values(pool).filter(m => !deps.exists(m.path_abs))
  const known = lost.filter(m => m.file_hash_blake3 && !m.file_hash_blake3.startsWith('pending-'))
  const sizes = new Set(known.map(m => m.file_size))
  const names = new Set(known.map(m => path.basename(m.path_abs)))
  const files = known.length ? await filesOf(folder, sizes) : []
  files.sort((a, b) => Number(names.has(path.basename(b.path))) - Number(names.has(path.basename(a.path))))
  const open = new Map(known.map(m => [m.id, m]))
  const found: Array<{ media: string; path: string }> = []
  for (const file of files) {
    const same = [...open.values()].filter(m => m.file_size === file.size)
    if (!same.length) continue
    const hash = await deps.hashFile(file.path).catch(() => null)
    for (const m of same) if (m.file_hash_blake3 === hash) { found.push({ media: m.id, path: file.path }); open.delete(m.id) }
  }
  return { found, missing: lost.length - found.length }
}

async function filesOf(root: string, sizes: ReadonlySet<number>): Promise<Array<{ path: string; size: number }>> {
  const out: Array<{ path: string; size: number }> = []
  const folders = [root]
  let seen = 0
  for (let dir = folders.pop(); dir !== undefined && seen < MOST_FILES; dir = folders.pop()) {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.name.startsWith('.')) continue
      const at = path.join(dir, e.name)
      if (e.isDirectory()) folders.push(at)
      else if (e.isFile() && ++seen <= MOST_FILES) {
        const size = await fs.stat(at).then(s => s.size, () => -1)
        if (sizes.has(size)) out.push({ path: at, size })
      }
    }
  }
  return out
}
