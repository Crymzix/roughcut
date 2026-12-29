import type { Beats } from '../library/beats'
import { fitOf, loudnessOf, type Sound } from './music'

const MOST_SONGS = 60
const SHORTEST_SONG_US = 3_000_000

export interface SongFacts extends Sound { version: 1 }
export interface SongDeps {
  /** The sound files of a folder, in the order of their names. */
  files: (folder: string) => Promise<string[]>
  hash: (file: string) => Promise<string>
  samples: (file: string) => Promise<Float32Array>
  beats: (samples: Float32Array) => Promise<Beats>
  known: (hash: string) => SongFacts | null
  remember: (hash: string, facts: SongFacts) => void
  rate: number
}

/** The best music for this video from the folder that the user chose. The measurement of a file stays for the next video. */
export async function songFrom(folder: string, wish: Parameters<typeof fitOf>[1], deps: SongDeps, signal?: AbortSignal): Promise<string | null> {
  let best: { file: string; fit: number } | null = null
  for (const file of (await deps.files(folder)).slice(0, MOST_SONGS)) {
    signal?.throwIfAborted()
    try {
      const hash = await deps.hash(file)
      let facts = deps.known(hash)
      if (!facts) {
        const samples = await deps.samples(file)
        facts = { version: 1, length_us: Math.round(samples.length / deps.rate * 1e6), bpm: (await deps.beats(samples)).bpm, loud: loudnessOf(samples) }
        deps.remember(hash, facts)
      }
      const fit = facts.length_us > SHORTEST_SONG_US ? fitOf(facts, wish) : 0
      if (fit > (best?.fit ?? 0)) best = { file, fit }
    } catch (e) { console.warn('[creation] a music file of the folder cannot be read', e) }
  }
  return best?.file ?? null
}
