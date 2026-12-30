import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const QUIET = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08'

/** A recording without the quiet at its ends and without rumble, at the usual level of speech. */
export async function cleanVoice(sound: Uint8Array, folder: string, signal: AbortSignal): Promise<string> {
  await fs.mkdir(folder, { recursive: true })
  const name = createHash('sha256').update(sound).digest('hex').slice(0, 12)
  const raw = path.join(folder, `${name}.part`)
  const out = path.join(folder, `Voice ${name}.wav`)
  await fs.writeFile(raw, sound)
  try {
    await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', raw, '-vn', '-af', `highpass=f=70,${QUIET},areverse,${QUIET},areverse,loudnorm=I=-17:TP=-2:LRA=11`, '-ar', '48000', '-ac', '1', '-map_metadata', '-1', '-c:a', 'pcm_s16le', out], { signal, timeout: 120_000 })
  } finally { await fs.rm(raw, { force: true }) }
  return out
}
