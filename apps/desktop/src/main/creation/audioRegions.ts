import type { Span } from '../library/library'
import type { SoundKinds } from '../library/vision'

const SECOND_US = 1_000_000
export const VOICE = 0.3
export const SONG = 0.5
const NEXT_TO_WORDS_US = 150_000

export type NoAmbience = 'words' | 'voice' | 'voice_unknown' | 'too_short'
/** One part of a file, and whether it can play as background under other pictures. */
export interface AudioRegion extends Span { eligible: boolean; why?: NoAmbience }

const spansOf = (values: readonly number[], test: (v: number, i: number) => boolean, gap = 0): Span[] => values.reduce<Span[]>((out, v, i) => {
  if (!test(v, i)) return out
  const last = out.at(-1)
  if (last && i * SECOND_US - last.end_us <= gap) last.end_us = (i + 1) * SECOND_US
  else out.push({ start_us: i * SECOND_US, end_us: (i + 1) * SECOND_US })
  return out
}, [])

/**
 * Where a voice can be heard, with or without words that the app understood. Null: the app does not know.
 * A transcript misses the people nearby and fails for some languages, so an empty transcript is not a proof of silence.
 */
export function voicesIn({ kinds, transcribed, phrases }: { kinds: SoundKinds | null; /** The transcript is complete. It can be empty. */ transcribed: boolean; phrases: readonly Span[] }): Span[] | null {
  if (!kinds && !transcribed) return null
  return [...phrases, ...(kinds ? spansOf(kinds.speech, (v, i) => v >= VOICE || kinds.singing[i]! >= VOICE) : [])].map(({ start_us, end_us }) => ({ start_us, end_us })).sort((a, b) => a.start_us - b.start_us)
}

const SHORT_GAP_US = 2 * SECOND_US
/** The parts of a file with music of the place. A quiet moment of two seconds does not end a song. */
export const songsIn = (kinds: SoundKinds | null): Span[] => kinds ? spansOf(kinds.music, (v, i) => Math.max(v, kinds.singing[i]!) >= SONG, SHORT_GAP_US) : []

export function without(from: Span, taken: readonly Span[], shortest_us = 1): Span[] {
  return taken.reduce<Span[]>((free, t) => free.flatMap(f => t.end_us <= f.start_us || t.start_us >= f.end_us ? [f] : [{ start_us: f.start_us, end_us: t.start_us }, { start_us: t.end_us, end_us: f.end_us }]), [from])
    .filter(f => f.end_us - f.start_us >= shortest_us)
}

/** What each part of a shot can give as background. The reasons stay with the parts, so a report can say why a shot is silent. */
export function regionsOf({ room, speech, voices }: { room: Span; speech: readonly Span[]; voices: readonly Span[] | null }, shortest_us: number): AudioRegion[] {
  if (!voices) return [{ ...room, eligible: false, why: 'voice_unknown' }]
  const near = (list: readonly Span[]) => list.map(p => ({ start_us: p.start_us - NEXT_TO_WORDS_US, end_us: p.end_us + NEXT_TO_WORDS_US }))
  const inRoom = (list: readonly Span[]) => list.map(p => ({ start_us: Math.max(room.start_us, p.start_us), end_us: Math.min(room.end_us, p.end_us) })).filter(p => p.end_us > p.start_us)
  const words = inRoom(near(speech))
  const free = without(room, [...words, ...near(voices)])
  return [
    ...words.map((p): AudioRegion => ({ ...p, eligible: false, why: 'words' })),
    ...inRoom(near(voices)).flatMap(p => without(p, words)).map((p): AudioRegion => ({ ...p, eligible: false, why: 'voice' })),
    ...free.map((p): AudioRegion => p.end_us - p.start_us >= shortest_us ? { ...p, eligible: true } : { ...p, eligible: false, why: 'too_short' }),
  ].sort((a, b) => a.start_us - b.start_us)
}

/** The share of the time with a singer, or null when the app cannot tell. */
export const sungIn = (kinds: SoundKinds | null): number | null => kinds?.singing.length ? kinds.singing.filter(v => v >= VOICE).length / kinds.singing.length : null
