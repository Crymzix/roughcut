import type { StoredSegment } from './store'

const LOWEST_USABLE_SCORE = -0.3

export function isUsable(s: Pick<StoredSegment, 'flags' | 'quality' | 'utility'>): boolean {
  return !s.utility && !s.flags.includes('black') && (s.quality === null || s.quality >= LOWEST_USABLE_SCORE)
}
