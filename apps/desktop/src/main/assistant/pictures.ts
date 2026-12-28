import { execFile } from 'node:child_process'
import { nativeImage } from 'electron'
import type { Still } from './assistant'

const LONGEST_SIDE = 768

/** The width at which a canvas has its longest side at the limit. */
export function stillWidth(width: number, height: number): number {
  return Math.max(160, Math.round(width >= height ? LONGEST_SIDE : LONGEST_SIDE * width / height))
}

/** Electron ignores the rotation tag of a phone photo, and ffmpeg applies it. */
export function readPhoto(file: string): Promise<Buffer> {
  const args = ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', `scale=${LONGEST_SIDE}:${LONGEST_SIDE}:force_original_aspect_ratio=decrease`, '-map_metadata', '-1', '-q:v', '2', '-f', 'image2pipe', '-c:v', 'mjpeg', '-']
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 30_000 }, (error, out) => { if (error) reject(error); else resolve(out) })
  })
}

/** Encodes the pixels again, so no metadata such as a GPS position stays in the picture. */
export function cleanStill(file: Buffer): Still {
  const image = nativeImage.createFromBuffer(file)
  if (image.isEmpty()) throw new Error('This picture cannot be read.')
  const size = image.getSize()
  const small = Math.max(size.width, size.height) > LONGEST_SIDE ? image.resize({ width: Math.min(size.width, stillWidth(size.width, size.height)), quality: 'good' }) : image
  return { jpeg: small.toJPEG(82), ...small.getSize() }
}
