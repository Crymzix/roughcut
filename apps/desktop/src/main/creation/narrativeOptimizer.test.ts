import { describe, expect, it } from 'vitest'
import { frameToUs } from './frames'
import { footage, planOf, profile, S, shotOf } from './hybridFixture'
import { optimize } from './narrativeOptimizer'
import type { Plan } from './plan'

type About = Partial<Parameters<typeof optimize>[3]>
const run = (plan: Plan, known: ReturnType<typeof footage>, length_s = 20, about: About = {}) => optimize(plan, known, profile(length_s, known.moments, known.events), { exact: false, music: true, ...about })!
const ids = (r: ReturnType<typeof run>) => r.sequence.shots.map(s => s.moment.media_id)
const at = (r: ReturnType<typeof run>, media: string) => { const s = r.sequence.shots.find(x => x.moment.media_id === media)!; return { from: s.src_in_us, to: s.src_in_us + frameToUs(s.frames, { num: 30, den: 1 }) } }

describe('the exact cut from the story of the director', () => {
  it('keeps each good choice, the order, the opening and the ending', () => {
    const known = footage([shotOf(1), shotOf(2)], [shotOf(3), shotOf(4)], [shotOf(5)])
    const r = run(planOf([5], [3], [1]), known)
    expect(ids(r)).toEqual(['m5', 'm3', 'm1'])
    expect(r).toMatchObject({ changes: [], refused: [], unmet: [] })
  })
  it('replaces a shot that it cannot use with another one of the same scene, and says why', () => {
    const known = footage([shotOf(1), shotOf(2, { usable: false }), shotOf(3, { good: 0.6 }), shotOf(4, { good: 0.9 })], [shotOf(5, { good: 1 })], [shotOf(6)])
    const r = run(planOf([5], [2], [6]), known)
    expect(ids(r)).toEqual(['m5', 'm4', 'm6'])
    expect(r.changes).toEqual([{ code: 'unusable', moment: 'm2:0', by: 'm4:0' }])
  })
  it('removes a shot that it cannot use when the scene has nothing else', () => {
    const r = run(planOf([1], [2], [3]), footage([shotOf(1)], [shotOf(2, { usable: false })], [shotOf(3)], [shotOf(4)]))
    expect(ids(r)).toEqual(['m1', 'm3'])
    expect(r.changes).toEqual([{ code: 'unusable', moment: 'm2:0', by: null }])
  })
  it('does not show nearly the same picture again', () => {
    const { print } = shotOf(1)
    expect(ids(run(planOf([1], [2], [3], [4]), footage([shotOf(1), shotOf(2, { print })], [shotOf(3), shotOf(4)])))).toEqual(['m1', 'm3', 'm4'])
  })
  it('makes a scene without end shorter, by its weakest shots', () => {
    const boats = [1, 2, 3, 4, 5, 6].map(n => shotOf(n, { good: n / 10 }))
    const r = run(planOf([7], [1], [2], [3], [4], [5], [6], [8]), footage(boats, [shotOf(7)], [shotOf(8)]))
    expect(ids(r)).toEqual(['m7', 'm4', 'm5', 'm6', 'm8'])
    expect(r.changes.filter(c => c.code === 'saturated')).toHaveLength(3)
  })
  it('keeps a long scene whose shots each show their own action', () => {
    const steps = [1, 2, 3, 4].map(n => shotOf(n, { actions: [{ start_us: 0.2 * S, peak_us: S, end_us: 1.8 * S }] }))
    expect(ids(run(planOf([7], [1], [2], [3], [4], [8]), footage(steps, [shotOf(7)], [shotOf(8)])))).toEqual(['m7', 'm1', 'm2', 'm3', 'm4', 'm8'])
  })
  it('keeps words in a long scene', () => {
    const talks = shotOf(1, { good: 0.05, speech: [{ start_us: 0.2 * S, end_us: 1.8 * S }] })
    expect(ids(run(planOf([7], [1], [2], [3], [4], [8]), footage([talks, shotOf(2), shotOf(3), shotOf(4)], [shotOf(7)], [shotOf(8)])))).toContain('m1')
  })
  it('gives a sentence that the director cut its start and its end', () => {
    const talks = shotOf(2, { speech: [{ start_us: 1 * S, end_us: 5 * S }] })
    const r = run(planOf([1], [2, 2, 2], [3]), footage([shotOf(1)], [talks], [shotOf(3)]))
    expect(at(r, 'm2').from).toBeLessThanOrEqual(1 * S)
    expect(at(r, 'm2').to).toBeGreaterThanOrEqual(5 * S)
    expect(r.changes).toContainEqual({ code: 'whole_words', moment: 'm2:0', by: null })
  })
  it('replaces a shot that the shape cannot show', () => {
    const r = run(planOf([1], [2], [4]), footage([shotOf(1)], [shotOf(2), shotOf(3)], [shotOf(4)]), 20, { kept: new Map([['m2', 0.3]]) })
    expect(ids(r)).toEqual(['m1', 'm3', 'm4'])
    expect(r.changes[0]).toMatchObject({ code: 'crop', by: 'm3:0' })
  })
  it('adds an important event that the director left out, and not at the ends', () => {
    const r = run(planOf([1], [2]), footage([shotOf(1)], [shotOf(2)], [shotOf(3, { good: 0.9 })]), 20, { important: ['e2'] })
    expect(ids(r)).toEqual(['m1', 'm3', 'm2'])
    expect(r.changes).toEqual([{ code: 'added', moment: 'm3:0', by: null }])
  })
  it('does not put an added event between two shots of one scene, or between two views that belong together', () => {
    const pictures = (n: number, x: number, good?: number) => shotOf(n, { view: Float32Array.of(Math.cos(x), Math.sin(x)), ...(good ? { good } : {}) })
    const temple = footage([shotOf(1), shotOf(2), shotOf(3)], [shotOf(4), shotOf(5)], [shotOf(6, { good: 0.9 })])
    expect(ids(run(planOf([1], [2], [3], [4], [5]), temple, 20, { important: ['e2'] }))).toEqual(['m1', 'm2', 'm3', 'm6', 'm4', 'm5'])
    const views = footage([pictures(1, 0)], [pictures(2, 0.1)], [pictures(3, 1.4)], [pictures(4, 1.5)], [pictures(5, 0.75, 0.9)])
    expect(ids(run(planOf([1], [2], [3], [4]), views, 20, { important: ['e4'] }))).toEqual(['m1', 'm2', 'm5', 'm3', 'm4'])
  })
  it('has exactly the length that the user asked for', () => {
    const known = footage(...[1, 2, 3, 4, 5].map(n => [shotOf(n)]))
    for (const length of [10, 15, 18]) expect(run(planOf([1], [2], [3], [4], [5]), known, length, { exact: true }).sequence.frames).toBe(length * 30)
  })
  it('says which need it cannot meet when the time is too short for all words', () => {
    const talk = (n: number) => shotOf(n, { speech: [{ start_us: 0, end_us: 6 * S }] })
    const r = run(planOf([1, 0, 6], [2, 0, 6]), footage([talk(1)], [talk(2)]), 5, { exact: true, extra: [{ type: 'must_include', moments: ['m3:0'], strength: 'required', reason: '' }] })
    expect(r.sequence.frames).toBeGreaterThan(5 * 30)
    expect(r.refused).toHaveLength(1)
  })
  it('gives no still scene the time of an action', () => {
    const r = run(planOf([1], [2, 0, 7], [3]), footage([shotOf(1)], [shotOf(2)], [shotOf(3)]))
    expect(at(r, 'm2').to - at(r, 'm2').from).toBeLessThanOrEqual(4 * S)
    expect(r.changes).toContainEqual({ code: 'shorter', moment: 'm2:0', by: null })
  })
  it('changes the rhythm only where the director gave many neighbours the same length', () => {
    const acts = (n: number, end: number) => shotOf(n, { actions: [{ start_us: 0, peak_us: end / 2, end_us: end }] })
    const known = footage([acts(1, 1 * S)], [acts(2, 3 * S)], [acts(3, 1.2 * S)], [shotOf(4)])
    const spans = (r: ReturnType<typeof run>) => r.sequence.shots.map(s => s.frames)
    expect(new Set(spans(run(planOf([1], [2], [3], [4]), known))).size).toBeGreaterThan(2)
    expect(spans(run(planOf([1, 0, 2], [2, 0, 1], [3, 0, 3], [4, 0, 2]), known))).toEqual([60, 30, 90, 60])
  })
  it('makes the same cut each time', () => {
    const known = footage([shotOf(1), shotOf(2)], [shotOf(3), shotOf(4)])
    expect(run(planOf([1], [3], [2]), known).sequence).toEqual(run(planOf([1], [3], [2]), known).sequence)
  })
  it('gives nothing for a plan without a known shot', () => { expect(optimize(planOf([90], [91]), footage([shotOf(1)]), profile(10, [shotOf(1)], []), { exact: false, music: true })).toBeNull() })
  it('prefers a replacement that has sound when there is no music', () => {
    const known = footage([shotOf(1, { usable: false }), shotOf(2, { loud_db: null }), shotOf(3)], [shotOf(4)], [shotOf(5)])
    expect(ids(run(planOf([4], [1], [5]), known, 20, { music: false }))).toEqual(['m4', 'm3', 'm5'])
  })
})
