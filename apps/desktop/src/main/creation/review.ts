import { execFile } from 'node:child_process'
import type { ReviewIssue } from '../../shared/assistant'
import type { SoundKinds } from '../library/vision'
import type { Sequence } from './sequence'

export const TARGET_LUFS = -14
export const PEAK_LIMIT_DB = -1.5
/** The export has a limiter. More than this on the loudest peaks makes the sound flat. */
export const MOST_LIMITING_DB = 6
const LEVEL_TOLERANCE_DB = 1
const MOST_CHANGE_DB = 14

export interface PreviewFacts { length_us: number; black: Array<{ start_us: number; end_us: number }>; lufs: number | null; peak_db: number | null
  /** The level of each tenth of a second in dBFS. Null for a video without a sound track. */
  levels?: number[] | null
  /** What kind of sound each second holds. Null when the app cannot tell. */
  kinds?: SoundKinds | null }

const LEVELS = 'aresample=48000,asetnsamples=n=4800,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level'

/** Measures the rendered video itself, not the plan for it. */
export function measurePreview(file: string, signal: AbortSignal): Promise<PreviewFacts> {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-nostdin', '-nostats', '-i', file, '-map', '0:v:0', '-vf', 'blackdetect=d=0.2:pix_th=0.06:pic_th=0.99', '-f', 'null', '-', '-map', '0:a:0?', '-af', `ebur128=peak=true:framelog=quiet,${LEVELS}`, '-f', 'null', '-']
    execFile('ffmpeg', args, { signal, timeout: 300_000, maxBuffer: 64 * 1024 * 1024 }, (error, _out, log) => {
      if (error) { reject(signal.aborted ? error : new Error(`The app could not check the finished video: ${log.trim().split('\n').at(-1) ?? error.message}`)); return }
      const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(log)
      const number = (pattern: RegExp) => { const all = [...log.matchAll(pattern)]; const v = Number(all.at(-1)?.[1]); return Number.isFinite(v) ? v : null }
      const levels = [...log.matchAll(/RMS_level=(-?[\d.]+|-?inf|nan)/g)].map(m => { const v = Number(m[1]); return Number.isFinite(v) ? Math.round(v * 10) / 10 : -120 })
      const lufs = number(/I:\s+(-?[\d.]+) LUFS/g)
      resolve({
        length_us: time ? Math.round((Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3])) * 1e6) : 0,
        black: [...log.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map(m => ({ start_us: Math.round(Number(m[1]) * 1e6), end_us: Math.round(Number(m[2]) * 1e6) })),
        lufs: lufs !== null && lufs > -69 ? lufs : null,
        peak_db: number(/Peak:\s+(-?[\d.]+) dBFS/g),
        levels: levels.length ? levels : null,
      })
    })
  })
}

/** The change that brings the sound to the target, or 0 when it is near enough. `limited` is how far earlier changes already went into the limiter. */
export function levelChange(facts: Pick<PreviewFacts, 'lufs' | 'peak_db'>, limited = 0, most = MOST_CHANGE_DB): number {
  if (facts.lufs === null) return 0
  const wanted = Math.max(-most, Math.min(most, TARGET_LUFS - facts.lufs))
  const change = Math.min(wanted, Math.max(0, roomOf(facts) + MOST_LIMITING_DB - limited))
  return Math.abs(change) < LEVEL_TOLERANCE_DB ? 0 : Math.round(change * 10) / 10
}
export const roomOf = ({ peak_db }: Pick<PreviewFacts, 'peak_db'>): number => Math.max(0, PEAK_LIMIT_DB - (peak_db ?? -90))

const SEVERITY: Partial<Record<ReviewIssue['code'], number>> = { empty: 100, gap: 15, black: 12, poor: 6, repeat: 10, similar: 5, too_short: 5, long_shot: 2, slow_opening: 5, soft: 1, text_fast: 2, music_short: 2 }

/** `available` is the number of usable files. 0 to 100 from measurements only. It compares versions of one project and is not a grade of the art. */
export function scoreOf(sequence: Sequence, available: number, issues: readonly ReviewIssue[]): number {
  const { shots } = sequence
  if (!shots.length) return 0
  const known = (v: Array<number | null>) => v.filter((x): x is number => x !== null)
  const mean = (v: number[], other: number) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : other
  const opening = shots[0]!.moment.scores.hook ?? 0.5
  const picture = mean(known(shots.flatMap(s => [s.moment.scores.composition, s.moment.scores.technical])), 0.5)
  const files = new Set(shots.map(s => s.moment.media_id)).size
  const variety = Math.min(1, files / Math.max(1, Math.min(shots.length, available)))
  const coverage = sequence.missing_events.length ? 1 / (1 + sequence.missing_events.length) : 1
  const length = 1 - Math.min(1, Math.abs(sequence.frames - sequence.target) / Math.max(1, sequence.target))
  const lengths = shots.map(s => s.frames)
  const usual = mean(lengths, 1)
  const change = Math.sqrt(mean(lengths.map(l => (l - usual) ** 2), 0)) / usual
  const rhythm = 1 - Math.min(1, Math.abs(change - 0.25) / 0.75)
  const base = 25 * opening + 25 * picture + 15 * variety + 15 * coverage + 10 * length + 10 * rhythm
  const penalty = issues.reduce((n, i) => n + (SEVERITY[i.code] ?? 3), 0) / Math.max(1, shots.length / 6)
  return Math.round(Math.max(0, base - penalty))
}
