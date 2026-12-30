import type { CreationReview, Readiness, ReadinessPart, ReadinessReason, PartState } from '../../shared/creation'
import { LONG_SILENCE_US } from './audioContinuity'
import { TARGET_LUFS } from './review'
import type { ContentKind } from './sourceContent'

/** One clip of the finished timeline. */
export interface ShownClip { media: string; length_us: number; content: ContentKind; /** Null: not measured. */ living: number | null; still: boolean; talks: boolean }
export interface ReadinessFacts {
  /** Null: no finished video exists to measure. */
  review: Pick<CreationReview, 'issues' | 'lufs' | 'peak_db' | 'editorial' | 'sound'> | null
  shown: readonly ShownClip[]
  /** What the story needs, and what of it the video does not show. */
  story: { needed: number; missing: number }
  /** The files with a part that the app can use. */
  available: number
  opening: number | null
  ending: number | null
}

const SMALL_MATERIAL = 3
const MOSTLY = 0.6
const LONG_RUN = 5
const MUCH_OF_ONE = 0.45
const QUIET_LUFS = TARGET_LUFS - 8
const PART_WEAK = 0.35
const PART_GOOD = 0.5

const RANK: Record<PartState, number> = { good: 0, unknown: 1, fair: 2, poor: 3 }

/**
 * If one video is good enough to show to other people. It never looks at another version, so the better one of two weak videos stays weak.
 * The limits are engineering rules and not the opinion of a person. A part without a measurement is `unknown` and gives no credit.
 */
export function readinessOf({ review, shown, story, available, opening, ending }: ReadinessFacts): Readiness {
  const parts: ReadinessPart[] = []
  const part = (id: ReadinessPart['id'], confidence: number, reasons: Array<[PartState, ReadinessReason, number?] | false | null | undefined>, known = true) => {
    const found = reasons.flatMap(r => r ? [r] : [])
    const state = found.reduce<PartState>((a, [s]) => RANK[s] > RANK[a] ? s : a, known ? 'good' : 'unknown')
    parts.push({ id, state, confidence: known ? confidence : 0, reasons: found.map(([, code, value]) => ({ code, value: Math.round((value ?? 0) * 10) / 10 })) })
  }
  const all = shown.reduce((n, s) => n + s.length_us, 0)
  const share = (test: (s: ShownClip) => boolean) => all ? shown.reduce((n, s) => n + (test(s) ? s.length_us : 0), 0) / all : 0
  const edit = (...codes: string[]) => review?.editorial?.filter(f => codes.includes(f.code)).length ?? 0
  const has = (...codes: string[]) => review?.issues.filter(i => codes.includes(i.code)).length ?? 0
  const heard = (...codes: string[]) => review?.sound?.findings.filter(f => codes.includes(f.code)) ?? []

  part('picture', 0.8, [
    !shown.length && ['poor', 'empty'], has('black', 'gap') > 0 && ['poor', 'black', has('black', 'gap')],
    has('poor') > 0 && [has('poor') > shown.length / 4 ? 'poor' : 'fair', 'poor_pictures', has('poor')], edit('lost_subject') > 0 && ['fair', 'lost_subject', edit('lost_subject')],
  ], !!review)

  const measured = share(s => s.still || s.living !== null)
  const photos = share(s => ['animated_photo', 'still_photo', 'frozen_video'].includes(s.content))
  const lifeless = share(s => s.living !== null && s.living < 0.1)
  part('motion', 0.8, [
    photos > MOSTLY && ['fair', 'mostly_photos', 100 * photos], photos <= MOSTLY && lifeless > MOSTLY && ['fair', 'little_movement', 100 * lifeless],
  ], measured >= MOSTLY)

  part('opening', 0.5, [(opening ?? 1) < PART_WEAK && ['poor', 'weak_opening'], (opening ?? 0) >= PART_WEAK && opening! < PART_GOOD && ['fair', 'plain_opening']], opening !== null)
  part('ending', 0.5, [(ending ?? 1) < PART_WEAK && ['fair', 'weak_ending']], ending !== null)
  part('story', 0.6, [story.missing > 0 && [story.missing > story.needed / 2 ? 'poor' : 'fair', 'missing_events', story.missing]], story.needed > 0)

  let run = 0
  let longest = 0
  shown.forEach((s, i) => { run = shown[i - 1]?.media === s.media ? run + 1 : 1; longest = Math.max(longest, run) })
  const most = Math.max(0, ...[...new Set(shown.map(s => s.media))].map(m => share(s => s.media === m)))
  part('variety', 0.7, [
    has('repeat') > 0 && ['poor', 'repeated', has('repeat')], available >= SMALL_MATERIAL && longest >= LONG_RUN && ['fair', 'long_run', longest],
    available >= SMALL_MATERIAL && shown.length >= 6 && most > MUCH_OF_ONE && ['fair', 'one_file', 100 * most],
  ])
  const cuts = edit('cut_speech', 'cut_action', 'jump_cut')
  part('cuts', 0.6, [cuts > 0 && [cuts > shown.length / 3 ? 'poor' : 'fair', 'rough_cuts', cuts]], !!review?.editorial)

  const talks = shown.some(s => s.talks)
  const unclear = heard('inaudible_dialogue', 'dialogue_interrupted', 'inconsistent_dialogue_level', 'audio_video_desync')
  if (talks) part('speech', 0.6, [unclear.length > 0 && [unclear.some(f => f.severity === 'high') ? 'poor' : 'fair', 'unclear_speech', unclear.length]], !!review?.sound?.measured)

  const sound = review?.sound
  const missing = sound ? sound.missing_us / Math.max(1, sound.total_us) : 0
  const songs = heard('broken_music')[0]
  const voices = heard('stray_voice')[0]
  part('sound', 0.7, [
    missing > 0.25 ? ['poor', 'silent_parts', 100 * missing] : heard('unexpected_silence').some(f => f.end_us - f.start_us >= LONG_SILENCE_US) && ['fair', 'silent_parts', 100 * missing],
    songs && [songs.severity === 'low' ? 'fair' : 'poor', 'broken_music', songs.value], voices && voices.severity !== 'low' && ['fair', 'stray_voice', voices.value],
    review?.lufs === null && !sound?.silent_us && ['poor', 'no_sound'], review?.lufs != null && review.lufs < QUIET_LUFS && ['fair', 'too_quiet', review.lufs], (review?.peak_db ?? -90) > 0.5 && ['poor', 'clipped'],
    heard('source_audio_missing').length > 0 && ['poor', 'source_missing'],
  ], !!sound?.measured)

  const poor = parts.filter(p => p.state === 'poor')
  const open = parts.filter(p => p.state === 'unknown')
  const small = available < SMALL_MATERIAL && shown.length < SMALL_MATERIAL
  const status: Readiness['status'] = !review ? 'unknown' : small ? 'insufficient_material' : poor.length ? 'needs_work' : open.length >= 3 ? 'unknown' : open.length || parts.some(p => p.state === 'fair') ? 'needs_review' : 'ready'
  return { status, parts, basis: 'measured' }
}
