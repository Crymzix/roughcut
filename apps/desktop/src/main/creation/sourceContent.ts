import { MOVES_STEP_US, type Moves, type Signals } from './signals'
import type { Span } from '../library/library'

/**
 * What a file really holds. A move of the camera over a photo looks like video to each measurement of change, but nothing in it moves.
 * `unknown` is an answer: the app does not guess, and an unknown file has no disadvantage.
 */
export const CONTENT_KINDS = ['genuine_motion', 'static_live_video', 'talking_head', 'screen_recording', 'animated_photo', 'frozen_video', 'still_photo', 'unknown'] as const
export type ContentKind = (typeof CONTENT_KINDS)[number]
export type ContentEvidence = 'own_movement' | 'no_own_movement' | 'even_camera' | 'uneven_camera' | 'camera_at_rest' | 'no_change' | 'faces_and_voice' | 'long_exact_rest' | 'too_dark_or_plain' | 'too_short' | 'not_measured'

export interface SourceContent {
  kind: ContentKind
  confidence: number
  /** The share of the measured time in which something moves without the camera. Null without a measurement. */
  living: number | null
  evidence: ContentEvidence[]
}

/** The limits come from clips with a known origin. See docs/source-understanding.md. */
const OWN = 0.1
const LEFT = 0.05
const STRONG_OWN = 0.25
const REST = 0.0012
const EXACT = 0.004
const EVEN = 0.12
const LEAST_KNOWN = 0.3
const LEAST_STEPS = 4
const ALIVE = 0.4
const LIFELESS = 0.1

const middle = (v: readonly number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0
const share = <T,>(v: readonly T[], test: (x: T) => boolean) => v.length ? v.filter(test).length / v.length : 0

interface Step { own: number; left: number; camera: number | null }
const stepsOf = (m: Moves, from = 0, to = m.own.length): Array<Step | null> =>
  Array.from({ length: Math.max(0, to - from) }, (_, i) => m.own[from + i] == null ? null : { own: m.own[from + i]!, left: m.left[from + i]!, camera: m.camera[from + i]! })
/** Compression and a sharp border can give one of the two values. Movement gives both. */
const moves = (s: Step) => s.left >= LEFT && s.own >= OWN

/** How much of this part of the file lives, 0 to 1, or null when the app cannot say. */
export function livingIn(signals: Signals | null, part: Span): number | null {
  if (!signals?.moves) return null
  const known = stepsOf(signals.moves, Math.floor(part.start_us / MOVES_STEP_US), Math.max(Math.floor(part.start_us / MOVES_STEP_US) + 1, Math.ceil(part.end_us / MOVES_STEP_US))).filter(s => s !== null)
  return known.length ? share(known, moves) : null
}

/** A program moves a picture at an even speed. A hand does not, and also a stand has small shocks. */
function isEven(camera: readonly (number | null)[]): boolean {
  const pairs = camera.slice(1).flatMap((c, i) => c === null || camera[i] == null ? [] : [Math.abs(c - camera[i]!)])
  const usual = middle(camera.filter(c => c !== null))
  return pairs.length >= 2 && usual > REST && middle(pairs) / usual < EVEN
}

export function contentOf({ still, signals, faces, spoken }: { still: boolean; signals: Signals | null; /** The share of the shots with a face. */ faces: number; /** The share of the time with a voice, or null when unknown. */ spoken: number | null }): SourceContent {
  if (still) return { kind: 'still_photo', confidence: 1, living: 0, evidence: [] }
  const answer = (kind: ContentKind, confidence: number, living: number | null, ...evidence: ContentEvidence[]): SourceContent => ({ kind, confidence, living: living === null ? null : Math.round(living * 100) / 100, evidence })
  if (!signals?.moves) return answer('unknown', 0, null, 'not_measured')
  const all = stepsOf(signals.moves)
  const known = all.filter(s => s !== null)
  const changes = signals.change.slice(1)
  if (changes.length >= 8 && changes.every(c => c < EXACT) && share(known, s => s.own < OWN && (s.camera ?? 1) < REST) === (known.length ? 1 : 0) && !signals.light.every(l => l < 8)) return answer('frozen_video', 0.9, 0, 'no_change')
  const measured = signals.moves.own.length > 24 ? known.length / (24 + (signals.moves.own.length - 24) / 2) : known.length / Math.max(1, all.length)
  if (!known.length || measured < LEAST_KNOWN) return answer('unknown', 0, null, 'too_dark_or_plain')
  const living = share(known, moves)
  const few = known.length < LEAST_STEPS
  const rest = share(known, s => s.camera !== null && s.camera < REST)
  if (rest > 0.9 && share(known, s => s.left < EXACT) >= 0.4 && living > 0) return answer('screen_recording', few ? 0.4 : 0.6, living, 'long_exact_rest', 'camera_at_rest')
  if (living >= ALIVE || share(known, s => moves(s) && s.own >= STRONG_OWN) >= 0.2) {
    const sure = few ? 0.6 : 0.9
    if (faces >= 0.7 && (spoken ?? 0) >= 0.5) return answer('talking_head', 0.7, living, 'own_movement', 'faces_and_voice')
    return rest > 0.7 ? answer('static_live_video', sure, living, 'own_movement', 'camera_at_rest') : answer('genuine_motion', sure, living, 'own_movement')
  }
  if (living <= LIFELESS && isEven(signals.moves.camera)) return answer('animated_photo', few ? 0.5 : 0.9, living, 'no_own_movement', 'even_camera')
  if (living > LIFELESS || (rest <= 0.7 && !few)) return answer(living > LIFELESS ? 'genuine_motion' : 'unknown', living > LIFELESS ? 0.5 : 0.3, living, living > LIFELESS ? 'own_movement' : 'no_own_movement', 'uneven_camera')
  return answer('unknown', 0.2, living, 'no_own_movement', ...(few ? ['too_short' as const] : ['camera_at_rest' as const]))
}

/** The app plans a photo as a photo, whatever file holds it. */
export const isPhoto = (c: SourceContent): boolean => ['animated_photo', 'still_photo', 'frozen_video'].includes(c.kind) && c.confidence >= 0.5
