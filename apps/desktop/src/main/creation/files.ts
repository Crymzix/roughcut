import { promises as fs } from 'node:fs'
import path from 'node:path'
import { PHOTO_EXTENSIONS, SOUND_EXTENSIONS, VIDEO_EXTENSIONS } from '../../shared/mediaExtensions'
import { validateProjectName } from '../../shared/newProject'

const PICTURES = new Set([...VIDEO_EXTENSIONS, ...PHOTO_EXTENSIONS])
const SOUNDS = new Set(SOUND_EXTENSIONS)
/** Media that the preview cannot draw. The app names these files instead of a silent loss. */
const UNSUPPORTED = new Set(['avif', 'tif', 'tiff', 'dng', 'cr2', 'cr3', 'arw', 'nef', 'raf', 'braw', 'r3d'])
const MOST_FILES = 2000
const DEEPEST = 8
/** Folder names that say nothing about the footage. */
const PLAIN = /^(downloads?|desktop|documents?|movies|videos?|pictures|photos?|dcim|media|temp|tmp|untitled|footage|\d+\w{0,6}|)$/i
const names = new Intl.Collator('en', { numeric: true })

const kindOf = (file: string): 'picture' | 'sound' | 'unsupported' | null => {
  const ext = path.extname(file).slice(1).toLowerCase()
  return PICTURES.has(ext) ? 'picture' : SOUNDS.has(ext) ? 'sound' : UNSUPPORTED.has(ext) ? 'unsupported' : null
}

export const isSound = (file: string): boolean => kindOf(file) === 'sound'

/** The media in the given files and folders. It reads the folders only. Hidden files and links to folders do not count. */
export async function mediaIn(paths: readonly string[]): Promise<{ files: string[]; pictures: number; unsupported: string[] }> {
  const out = new Set<string>()
  const read = async (folder: string, depth: number): Promise<void> => {
    if (depth > DEEPEST || out.size >= MOST_FILES) return
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const e of entries.sort((a, b) => names.compare(a.name, b.name))) {
      if (e.name.startsWith('.') || out.size >= MOST_FILES) continue
      const full = path.join(folder, e.name)
      if (e.isDirectory()) await read(full, depth + 1)
      else if (e.isFile() && kindOf(e.name)) out.add(full)
    }
  }
  for (const p of paths) {
    if (!path.isAbsolute(p)) continue
    const stat = await fs.stat(p).catch(() => null)
    if (stat?.isDirectory()) await read(p, 0)
    else if (stat?.isFile() && kindOf(p)) out.add(p)
  }
  const all = [...out]
  const files = all.filter(f => kindOf(f) !== 'unsupported')
  return { files, pictures: files.filter(f => kindOf(f) === 'picture').length, unsupported: all.filter(f => kindOf(f) === 'unsupported') }
}

/** A name from the folder of the footage, or from the date. It never guesses a place or a person. */
export function nameFor(paths: readonly string[], files: readonly string[], now = new Date()): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const folders = new Set(paths.length === 1 && !kindOf(paths[0]!) ? [paths[0]!] : files.map(f => path.dirname(f)))
  const name = folders.size === 1 ? path.basename([...folders][0]!).trim().slice(0, 60) : ''
  return name && !PLAIN.test(name) && validateProjectName(name) === null ? name : `Video ${day}`
}

export async function freeName(parent: string, name: string): Promise<string> {
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? name : `${name} ${i}`
    if (!await fs.stat(path.join(parent, candidate)).catch(() => null)) return candidate
  }
}
