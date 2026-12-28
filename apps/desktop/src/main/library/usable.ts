import type { StoredSegment } from './store'

const LOWEST_USABLE_SCORE = -0.3
const FEWEST_TO_COMPARE = 4

/** The picture score of dark footage is low as a whole, so the limit follows the usual score of the footage. */
export function scoreLimit(segments: ReadonlyArray<Pick<StoredSegment, 'quality'>>): number {
  const known = segments.flatMap(s => s.quality === null ? [] : [s.quality]).sort((a, b) => a - b)
  return known.length >= FEWEST_TO_COMPARE ? Math.min(LOWEST_USABLE_SCORE, known[Math.floor((known.length - 1) / 2)]!) : LOWEST_USABLE_SCORE
}

export function isUsable(s: Pick<StoredSegment, 'flags' | 'quality' | 'utility'>, limit = LOWEST_USABLE_SCORE): boolean {
  return !s.utility && !s.flags.includes('black') && (s.quality === null || s.quality >= limit)
}
