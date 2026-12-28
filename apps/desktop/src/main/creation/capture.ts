import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { heicToJpeg, isHeic } from '../heicPhoto'

const EARLIEST = Date.UTC(1995, 0, 1)

export function plausible(ms: number, now = Date.now()): number | null {
  return Number.isFinite(ms) && ms >= EARLIEST && ms <= now + 86_400_000 ? ms : null
}

/** A date in the name, as phones, drones and cameras write it: `IMG_20240315_104500`, `2024-03-15 10.45.00`. */
export function dateInName(name: string, now?: number): number | null {
  const m = /(?<!\d)(19|20)(\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?:[-_. T]*(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2}))?/.exec(name)
  if (!m) return null
  const [year, month, day, h, min, s] = [Number(m[1]! + m[2]!), Number(m[3]), Number(m[4]), Number(m[5] ?? 0), Number(m[6] ?? 0), Number(m[7] ?? 0)]
  if (month < 1 || month > 12 || day < 1 || day > 31 || h > 23 || min > 59 || s > 59) return null
  return plausible(Date.UTC(year, month - 1, day, h, min, s), now)
}

const probe = (args: string[], file: string): Promise<string> => new Promise(resolve => {
  execFile('ffprobe', ['-v', 'error', ...args, '-of', 'json', file], { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (error, out) => resolve(error ? '{}' : out))
})

/** ffprobe reads no date from the tiles of a phone HEIC, so it reads a small JPEG of the photo. */
async function readable<T>(file: string, read: (file: string) => Promise<T>): Promise<T> {
  if (!isHeic(file)) return read(file)
  const folder = await fs.mkdtemp(path.join(tmpdir(), 'photo-date-'))
  const small = path.join(folder, 'small.jpg')
  try {
    return await heicToJpeg(file, small, ['-Z', '64']).then(() => read(small), () => read(file))
  } finally { await fs.rm(folder, { recursive: true, force: true }) }
}

/** When the camera recorded this file, or null. The date of the file on disk changes with each copy, so it does not count. */
export async function capturedAt(file: string, image: boolean): Promise<number | null> {
  const name = dateInName(file.split(/[\\/]/).at(-1) ?? '')
  const answer = JSON.parse(await (image
    ? readable(file, f => probe(['-select_streams', 'v:0', '-show_frames', '-read_intervals', '%+#1', '-show_entries', 'frame_tags'], f))
    : probe(['-show_entries', 'format_tags=creation_time,com.apple.quicktime.creationdate'], file))) as {
    format?: { tags?: Record<string, string> }; frames?: Array<{ tags?: Record<string, string> }>
  }
  const tags = { ...answer.format?.tags, ...answer.frames?.[0]?.tags }
  const exif = (tags['ExifIFD/DateTimeOriginal'] ?? tags.DateTimeOriginal)?.trim().replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T')
  for (const text of [tags['com.apple.quicktime.creationdate'], exif && `${exif}Z`, tags.creation_time]) {
    const found = text ? plausible(Date.parse(text)) : null
    if (found !== null) return found
  }
  return name
}
