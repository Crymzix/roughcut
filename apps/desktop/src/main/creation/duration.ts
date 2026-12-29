export type DurationPolicy = 'exact' | 'flexible' | 'automatic' | 'infeasible'

/** One frame, because the grid of the timeline can move the last cut by that much. */
export const EXACT_FRAMES = 1

export interface DurationFacts {
  frames: number
  /** The length that the user asked for. Null when the app chose it. */
  askedFrames: number | null
  /** The clips that must stay need this much. */
  leastFrames?: number
  /** All footage that the video can use gives this much. */
  mostFrames?: number
  /** The user said that the length can change with the music or the story. */
  flexible?: boolean
}
export interface DurationCheck { policy: DurationPolicy; errorFrames: number; keeps: boolean }

const FLEXIBLE_SHARE = 0.1

/** `keeps` is true when the video has the length that is possible for this request. */
export function durationOf({ frames, askedFrames, leastFrames = 0, mostFrames = Infinity, flexible = false }: DurationFacts): DurationCheck {
  if (askedFrames === null) return { policy: 'automatic', errorFrames: 0, keeps: true }
  const errorFrames = frames - askedFrames
  if (flexible) return { policy: 'flexible', errorFrames, keeps: Math.abs(errorFrames) <= askedFrames * FLEXIBLE_SHARE }
  const nearest = Math.min(Math.max(askedFrames, leastFrames), Math.max(mostFrames, leastFrames))
  if (nearest === askedFrames || Math.abs(errorFrames) <= EXACT_FRAMES) return { policy: 'exact', errorFrames, keeps: Math.abs(errorFrames) <= EXACT_FRAMES }
  return { policy: 'infeasible', errorFrames, keeps: Math.abs(frames - nearest) <= EXACT_FRAMES }
}
