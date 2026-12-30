import { describe, expect, it } from 'vitest'
import type { CreationReview, SoundFinding } from '../../shared/creation'
import { readinessOf, type ReadinessFacts, type ShownClip } from './shareReadiness'

const S = 1_000_000
const clip = (n: number, over: Partial<ShownClip> = {}): ShownClip => ({ media: `${n}`, length_us: 3 * S, content: 'genuine_motion', living: 0.9, still: false, talks: false, ...over })
const clips = (count: number, over: Partial<ShownClip> = {}) => Array.from({ length: count }, (_, i) => clip(i, over))
const sound = (findings: SoundFinding[] = [], missing_us = 0): NonNullable<CreationReview['sound']> => ({ total_us: 30 * S, audible_us: 30 * S - missing_us, silent_us: missing_us, missing_us, longest_silence_us: missing_us, dialogue_us: 0, music_us: 0, ambience_us: 30 * S, abrupt: 0, intervals: [], measured: true, confidence: 0.9, findings })
const review = (over: Partial<CreationReview> = {}): CreationReview => ({ score: 80, issues: [], lufs: -14, peak_db: -1.5, repairs: 0, editorial: [], sound: sound(), ...over })
const facts = (over: Partial<ReadinessFacts> = {}): ReadinessFacts => ({ review: review(), shown: clips(10), story: { needed: 3, missing: 0 }, available: 12, opening: 0.7, ending: 0.7, ...over })
const heard = (code: SoundFinding['code'], severity: SoundFinding['severity'], value: number): SoundFinding => ({ code, severity, start_us: 0, end_us: 5 * S, value })
const status = (over: Partial<ReadinessFacts>) => readinessOf(facts(over)).status
const reasons = (over: Partial<ReadinessFacts>) => readinessOf(facts(over)).parts.flatMap(p => p.reasons.map(r => r.code))

describe('if a video is ready to share', () => {
  it('finds no problem in a full measurement without a fault', () => {
    expect(readinessOf(facts())).toMatchObject({ status: 'ready', basis: 'measured' })
  })
  it('does not know a video that nobody measured', () => {
    expect(status({ review: null })).toBe('unknown')
  })
  it('gives no credit for a missing measurement', () => {
    expect(status({ shown: clips(10, { living: null, content: 'unknown' }) })).toBe('needs_review')
    expect(status({ shown: clips(10, { living: null, content: 'unknown' }), opening: null, ending: null })).toBe('unknown')
  })
  it('never calls a video of moved photos ready', () => {
    const over = { shown: clips(10, { content: 'animated_photo', living: 0 }) }
    expect(status(over)).toBe('needs_review')
    expect(reasons(over)).toContain('mostly_photos')
  })
  it('accepts some photos between recordings', () => {
    expect(status({ shown: [...clips(7), clip(8, { still: true, content: 'still_photo', living: 0 })] })).toBe('ready')
  })
  it('finds long silence, black parts and a broken song', () => {
    expect(status({ review: review({ sound: sound([], 15 * S) }) })).toBe('needs_work')
    expect(status({ review: review({ issues: [{ code: 'black', at_us: 0, layer_id: null, value: 0 }] }) })).toBe('needs_work')
    expect(status({ review: review({ sound: sound([heard('broken_music', 'medium', 4)]) }) })).toBe('needs_work')
    expect(status({ review: review({ sound: sound([heard('broken_music', 'low', 1)]) }) })).toBe('needs_review')
  })
  it('sees one file that takes over the video, but not when there is no other file', () => {
    const one = [...clips(3), ...Array.from({ length: 6 }, () => clip(9))]
    expect(reasons({ shown: one })).toEqual(expect.arrayContaining(['long_run', 'one_file']))
    expect(reasons({ shown: one, available: 2 })).toEqual([])
  })
  it('judges the speech only where somebody speaks', () => {
    const bad = review({ sound: sound([heard('inaudible_dialogue', 'high', -45)]) })
    expect(status({ review: bad, shown: [clip(0, { talks: true }), ...clips(6)] })).toBe('needs_work')
    expect(readinessOf(facts()).parts.some(p => p.id === 'speech')).toBe(false)
  })
  it('says that the footage is too small, not that the edit is bad', () => {
    expect(status({ shown: clips(2), available: 2 })).toBe('insufficient_material')
  })
  it('needs work when the opening is weak or most of the story is missing', () => {
    expect(status({ opening: 0.1 })).toBe('needs_work')
    expect(status({ story: { needed: 3, missing: 2 } })).toBe('needs_work')
    expect(status({ story: { needed: 3, missing: 1 } })).toBe('needs_review')
  })
  it('does not depend on the score that compares versions', () => {
    expect(status({ review: review({ score: 3 }) })).toBe('ready')
    expect(status({ review: review({ score: 99, sound: sound([], 15 * S) }) })).toBe('needs_work')
  })
})
