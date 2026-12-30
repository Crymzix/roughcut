import type { Span } from '../library/library'
import type { EditorialMoment } from './moments'
import { overlapUs } from './moments'
import type { SoundBed } from './soundBeds'

export interface PlacedSound { moment: EditorialMoment; src_in_us: number; length_us: number; fixed: boolean }

const MOSTLY = 0.5
const LEAST_SHOTS = 2
/** Room for the last sound to fade. */
const HANDLE_US = 100_000

const coveredBy = (span: Span, songs: readonly Span[]) => songs.reduce((n, s) => n + overlapUs(span, s), 0) / Math.max(1, span.end_us - span.start_us)
const partOf = (s: PlacedSound): Span => ({ start_us: s.src_in_us, end_us: s.src_in_us + s.length_us })
const playsMusic = (s: Pick<PlacedSound, 'moment' | 'src_in_us' | 'length_us'>): boolean => coveredBy({ start_us: s.src_in_us, end_us: s.src_in_us + s.length_us }, s.moment.songs) >= MOSTLY
const hasWords = (s: PlacedSound) => s.moment.speech.some(p => overlapUs(p, partOf(s)) > 300_000)

/**
 * Music of the place breaks at each cut, because each clip holds another part of it. So the sound of the first such shot goes on under the next ones.
 * A shot with words, a shot without music and a different scene end it.
 */
export function songsThatGoOn(shots: readonly PlacedSound[], related: (a: EditorialMoment, b: EditorialMoment) => boolean): Map<number, Omit<SoundBed, 'gain_db'> & { from: number }> {
  const out = new Map<number, Omit<SoundBed, 'gain_db'> & { from: number }>()
  for (let i = 0; i < shots.length;) {
    const first = shots[i]!
    const song = playsMusic(first) && !hasWords(first) ? first.moment.songs.find(s => overlapUs(s, partOf(first)) >= first.length_us * MOSTLY) : undefined
    let at = first.src_in_us + first.length_us
    let j = i + 1
    if (song) for (; j < shots.length; j++) {
      const next = shots[j]!
      const span = { start_us: at, end_us: at + next.length_us }
      if (next.fixed || hasWords(next) || !playsMusic(next) || !related(first.moment, next.moment) || span.end_us + HANDLE_US > Math.max(song.end_us, first.moment.room.end_us)) break
      if (coveredBy(span, first.moment.songs) < MOSTLY || first.moment.speech.some(p => overlapUs(p, span) > 0)) break
      out.set(j, { media_id: first.moment.media_id, src_in_us: at, length_us: next.length_us, fade_in: false, fade_out: false, from: i })
      at = span.end_us
    }
    if (j - i >= LEAST_SHOTS) out.get(j - 1)!.fade_out = true
    i = j
  }
  return out
}
