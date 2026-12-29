import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { normalRange } from '../media/normalRange'

const LONGEST_SIDE = 640
const SOUND_KBPS = 64
const MOST_PICTURE_KBPS = 700
/** With this many kilobits, a long video still fits in one request. */
const MOST_KBIT = 108_000

/** A small copy of one part of a video, with its sound and without the metadata of the file, such as a GPS position. */
export async function smallVideo(scratch: string, file: string, start_us: number, end_us: number, signal: AbortSignal): Promise<Buffer> {
  await fs.mkdir(scratch, { recursive: true })
  const out = path.join(scratch, `${randomUUID()}.mp4`)
  const kbps = Math.max(100, Math.min(MOST_PICTURE_KBPS, Math.floor(MOST_KBIT / ((end_us - start_us) / 1e6)) - SOUND_KBPS))
  const args = ['-v', 'error', '-nostdin', '-ss', String(start_us / 1e6), '-i', file, '-t', String((end_us - start_us) / 1e6),
    '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
    '-vf', `fps=10,scale='min(${LONGEST_SIDE},iw)':'min(${LONGEST_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2${await normalRange(file)},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-maxrate', `${kbps}k`, '-bufsize', `${2 * kbps}k`,
    '-c:a', 'aac', '-ac', '1', '-b:a', `${SOUND_KBPS}k`, '-movflags', '+faststart', out]
  try {
    await new Promise<void>((resolve, reject) => {
      execFile('ffmpeg', args, { signal, timeout: 300_000 }, (error, _out, err) => {
        if (!error) resolve()
        else reject(signal.aborted ? error : new Error(`The app could not read this video: ${err.trim().split('\n').at(-1) || error.message}`))
      })
    })
    return await fs.readFile(out)
  } finally { await fs.rm(out, { force: true }) }
}
