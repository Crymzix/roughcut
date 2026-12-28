import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { portableFileName } from '../shared/projectPath'

export const isHeic = (file: string): boolean => /\.hei[cf]$/i.test(file)

/** The `sips` edits that make the pixels upright, by EXIF orientation. */
const UPRIGHT: Record<number, string[]> = {
  2: ['-f', 'horizontal'],
  3: ['-r', '180'],
  4: ['-f', 'vertical'],
  5: ['-r', '270', '-f', 'horizontal'],
  6: ['-r', '90'],
  7: ['-r', '90', '-f', 'horizontal'],
  8: ['-r', '270'],
}

export async function heicToJpeg(source: string, out: string, edits: readonly string[] = []): Promise<void> {
  if (process.platform !== 'darwin') throw new Error('only a Mac can read HEIC photos here. Save the photo as a JPEG and import that')
  await new Promise<void>((resolve, reject) => {
    execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', 'best', ...edits, source, '--out', out], { timeout: 60_000 },
      error => error ? reject(new Error('macOS cannot decode this photo')) : resolve())
  })
  if (!await fs.stat(out).catch(() => null)) throw new Error('macOS cannot decode this photo')
}

/** Where a JPEG holds its EXIF orientation. */
function orientationIn(jpeg: Buffer): { value: number; set: (value: number) => void } | null {
  for (let at = 2; at + 4 <= jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] !== 0xda; at += 2 + jpeg.readUInt16BE(at + 2)) {
    if (jpeg[at + 1] !== 0xe1 || jpeg.toString('latin1', at + 4, at + 10) !== 'Exif\0\0') continue
    const tiff = at + 10
    const little = jpeg.toString('latin1', tiff, tiff + 2) === 'II'
    const u16 = (o: number) => little ? jpeg.readUInt16LE(o) : jpeg.readUInt16BE(o)
    const ifd = tiff + (little ? jpeg.readUInt32LE(tiff + 4) : jpeg.readUInt32BE(tiff + 4))
    for (let i = 0, entry = ifd + 2; i < u16(ifd); i++, entry += 12) {
      if (u16(entry) !== 0x0112) continue
      return { value: u16(entry + 8), set: v => { if (little) jpeg.writeUInt16LE(v, entry + 8); else jpeg.writeUInt16BE(v, entry + 8) } }
    }
  }
  return null
}

const running = new Map<string, Promise<string>>()

/** An upright JPEG of the photo in `folder`, with its color profile and EXIF
 *  data. The same photo gets the same file, whatever its name is. */
export async function convertHeic(source: string, folder: string): Promise<string> {
  const key = createHash('sha256').update(await fs.readFile(source)).digest('hex').slice(0, 16)
  const id = path.join(folder, key)
  const now = running.get(id) ?? convert(source, folder, key).finally(() => running.delete(id))
  running.set(id, now)
  return now
}

async function convert(source: string, folder: string, key: string): Promise<string> {
  await fs.mkdir(folder, { recursive: true })
  const made = (await fs.readdir(folder)).find(name => !name.startsWith('.') && name.endsWith(`-${key}.jpg`))
  if (made) return path.join(folder, made)
  const stem = [...path.parse(source).name].slice(0, 60).join('')
  const temp = path.join(folder, `.${key}.tmp`)
  try {
    await heicToJpeg(source, temp)
    let jpeg = await fs.readFile(temp)
    const edits = UPRIGHT[orientationIn(jpeg)?.value ?? 1]
    if (edits) {
      await heicToJpeg(source, temp, edits)
      jpeg = await fs.readFile(temp)
      orientationIn(jpeg)?.set(1)
      await fs.writeFile(temp, jpeg)
    }
    const out = path.join(folder, portableFileName(`${stem}-${key}.jpg`, () => false))
    await fs.rename(temp, out)
    return out
  } finally { await fs.rm(temp, { force: true }) }
}
