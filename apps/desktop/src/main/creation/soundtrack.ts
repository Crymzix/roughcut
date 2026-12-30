import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { BEAT_RATE, spectra } from '../library/beats'
import { musicStart } from './music'

/** One piece of a song on the timeline. */
export interface SongPart { t_start_us: number; src_in_us: number; length_us: number }
export interface SongEdit {
  parts: SongPart[]
  /** The beats, in the time of the video. */
  beats_us: number[]
  /** `own`: the last notes of the song end the video. `faded`: the music goes out in the middle. `short`: the music stops before the video. */
  ending: 'own' | 'faded' | 'short'
}

const BAR = 4
const FEWEST_BEATS = 16
/** The music around both sides of a join must be this much alike, or a listener hears the jump. */
const SAME_MUSIC = 0.92
const SHORTEST_PART_BEATS = 8
const KEEP_THE_START = 0.02
const MOST_REPEATS = 4
const SILENT_BELOW_PEAK_DB = 45
/** Pitch classes hold the harmony, and bands hold the instruments. */
const PITCHES = 12
const BANDS = 8

/** The song stops here. A file can hold seconds of silence after it. */
export function lastSoundUs(samples: Float32Array): number {
  const step = Math.round(BEAT_RATE / 20)
  const levels: number[] = []
  for (let i = 0; i + step <= samples.length; i += step) {
    let sum = 0
    for (let j = i; j < i + step; j++) sum += samples[j]! ** 2
    levels.push(10 * Math.log10(sum / step + 1e-12))
  }
  const floor = levels.reduce((a, b) => Math.max(a, b), -120) - SILENT_BELOW_PEAK_DB
  return Math.round(((levels.findLastIndex(l => l > floor) + 1) * step / BEAT_RATE) * 1e6)
}

/** What each beat sounds like, as two parts of equal weight and length 1. */
function soundOfBeats(samples: Float32Array, beats_us: readonly number[]): Float64Array[] {
  const top = Math.log2(BEAT_RATE / 2)
  return beats_us.map((from, i) => {
    const to = beats_us[i + 1] ?? from + (from - (beats_us[i - 1] ?? 0))
    const pitch = new Float64Array(PITCHES), band = new Float64Array(BANDS)
    for (const { hz, energy } of spectra(samples, from, to)) for (let k = 1; k < energy.length; k++) {
      const f = k * hz
      // Only a peak is a note. A drum fills all pitches equally.
      if (f >= 110 && f <= 2_000 && energy[k]! > energy[k - 1]! && energy[k]! >= (energy[k + 1] ?? 0)) { const p = Math.round(PITCHES * Math.log2(f / 440)); pitch[((p % PITCHES) + PITCHES) % PITCHES]! += energy[k]! }
      if (f >= 40) band[Math.min(BANDS - 1, Math.floor(BANDS * (Math.log2(f) - 5) / (top - 5)))]! += Math.sqrt(energy[k]!)
    }
    const unit = (v: Float64Array) => { const n = Math.hypot(...v) || 1; return v.map(x => x / n / Math.SQRT2) }
    return Float64Array.from([...unit(pitch), ...unit(band)])
  })
}

const alike = (a: Float64Array, b: Float64Array) => a.reduce((n, v, i) => n + v * b[i]!, 0)

/** The best place to go from beat `i` to beat `i + jump`: the two beats before and the four beats after sound the same there. */
function bestJoin(sound: readonly Float64Array[], first: number, last: number, jump: number): { at: number; same: number } | null {
  let best: { at: number; same: number } | null = null
  for (let i = first; i <= last; i++) {
    let same = 0, n = 0
    for (let k = -2; k < BAR; k++) {
      const a = sound[i + k], b = sound[i + jump + k]
      if (a && b) { same += alike(a, b); n++ }
    }
    if (n < BAR) continue
    same /= n
    if (!best || same > best.same + 1e-9) best = { at: i, same }
  }
  return best
}

/**
 * Cuts a song to the length of the video, so that its own ending ends the video. A long song loses a part in the middle, and a short one plays a part again.
 * Each join is on a beat, moves by whole bars, and connects two places that sound the same. Without such a place, the song plays in one piece.
 */
export function fitSong(samples: Float32Array, beats_us: readonly number[], length_us: number, video_us: number): SongEdit {
  const end = Math.min(length_us, lastSoundUs(samples))
  const inVideo = (parts: readonly SongPart[]) => parts.flatMap(p => beats_us.filter(b => b >= p.src_in_us && b < p.src_in_us + p.length_us).map(b => b - p.src_in_us + p.t_start_us)).filter(b => b > 0)
  const whole = (): SongEdit => {
    const from = musicStart(samples, beats_us, end, video_us)
    const parts = [{ t_start_us: 0, src_in_us: from, length_us: Math.min(video_us, end - from) }]
    return { parts, beats_us: inVideo(parts), ending: end - from < video_us - 1_000_000 ? 'short' : end - from - video_us < 1_000_000 ? 'own' : 'faded' }
  }
  const beat = beats_us.length > 1 ? (beats_us.at(-1)! - beats_us[0]!) / (beats_us.length - 1) : 0
  if (beats_us.length < FEWEST_BEATS || Math.abs(end - video_us) < beat) return whole()

  const partsOf = (from: number, out: number, into: number, times: number): SongPart[] => {
    const parts: SongPart[] = [{ t_start_us: 0, src_in_us: from, length_us: out - from }]
    for (let i = 1; i <= times; i++) {
      const last = parts.at(-1)!
      const t_start_us = last.t_start_us + last.length_us
      parts.push({ t_start_us, src_in_us: into, length_us: i < times ? out - into : Math.min(end - into, video_us - t_start_us) })
    }
    return parts
  }
  const sound = soundOfBeats(samples, beats_us)
  let best: { parts: SongPart[]; same: number } | null = null
  const starts = [0, ...beats_us.filter((b, i) => i % BAR === 0 && b < (end > video_us ? Math.min(end - video_us, end / 2) : end / 4))]
  for (const from of starts) {
    const over = end - from - video_us
    const fewest = over > 0 ? 1 : Math.ceil(-over / (0.9 * (end - from)))
    const low = beats_us.findIndex(b => b >= from) + SHORTEST_PART_BEATS
    for (const times of over > 0 ? [1] : [fewest, fewest + 1].filter(n => n <= MOST_REPEATS)) {
      // The song can stop up to one bar before the picture, but never after it.
      const jump = over > 0 ? Math.ceil(over / beat / BAR - 1e-6) * BAR : -Math.floor(-over / times / beat / BAR + 1e-6) * BAR
      if (!jump) continue
      const found = bestJoin(sound, Math.max(low, SHORTEST_PART_BEATS - Math.min(0, jump)), beats_us.length - 1 - SHORTEST_PART_BEATS - Math.max(0, jump), jump)
      if (!found || (best && found.same <= best.same + (best.parts[0]!.src_in_us === 0 ? KEEP_THE_START : 0))) continue
      const parts = partsOf(from, beats_us[found.at]!, beats_us[found.at + jump]!, times)
      const last = parts.at(-1)!
      if (video_us - last.t_start_us - last.length_us <= BAR * beat * 1.1) best = { same: found.same, parts }
    }
  }
  return best && best.same >= SAME_MUSIC ? { parts: best.parts, beats_us: inVideo(best.parts), ending: 'own' } : whole()
}

const JOIN_S = 0.06
const run = promisify(execFile)

/** The parts in one new file, with a short crossfade at each join. Every join stays at its time. */
export async function joinSong(song: { file: string; label: string }, parts: readonly SongPart[], folder: string, signal: AbortSignal): Promise<string> {
  await fs.mkdir(folder, { recursive: true })
  const last = parts.at(-1)!
  const name = `${song.label.replace(/\.[^.]*$/, '').replace(/[/\\:]/g, ' ').slice(0, 80)} (${Math.round((last.t_start_us + last.length_us) / 1e6)} s, ${parts.map(p => (p.src_in_us / 1e6).toFixed(1)).join('-')}).wav`
  const out = path.join(folder, name)
  const s = (us: number) => (us / 1e6).toFixed(6)
  const cuts = parts.map((p, i) => `[0:a]atrim=start=${s(p.src_in_us)}:end=${s(p.src_in_us + p.length_us + (p === last ? 0 : JOIN_S * 1e6))},asetpts=PTS-STARTPTS[p${i}]`)
  const joins = parts.slice(1).map((_, i) => `[${i ? `j${i}` : 'p0'}][p${i + 1}]acrossfade=d=${JOIN_S}:c1=qsin:c2=qsin[j${i + 1}]`)
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', song.file, '-filter_complex', [...cuts, ...joins].join(';'), '-map', `[j${parts.length - 1}]`, '-map_metadata', '-1', '-c:a', 'pcm_s16le', out], { signal, timeout: 120_000 })
  return out
}
