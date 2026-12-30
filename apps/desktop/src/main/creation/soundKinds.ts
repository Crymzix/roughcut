import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { SoundKinds } from '../library/vision'
import { pipe } from './signals'

const RATE = 16_000

/** Null when the app cannot tell. A caller must not read that as a file without a voice. */
export async function soundKinds(file: string, hear: (wav: string) => Promise<SoundKinds>, signal: AbortSignal): Promise<SoundKinds | null> {
  const dir = await mkdtemp(path.join(tmpdir(), 'roughcut-sound-'))
  try {
    const wav = path.join(dir, 'sound.wav')
    await pipe(['-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(RATE), wav], signal, () => {})
    return await hear(wav)
  } catch (e) {
    if (signal.aborted) throw e
    console.warn('[creation] the app cannot tell the kinds of sound in a file', e)
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
