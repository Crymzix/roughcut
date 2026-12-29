import { describe, expect, it } from 'vitest'
import { footage, profile, S, shotOf } from './hybridFixture'
import { pacingOf, wantedFor } from './pacing'
import { planFromReplay, ReplayedPlan } from './replay'
import { makeSequence, rarityOf, STYLES } from './sequence'
import { blueprintOf, sectionsFor } from './story'

const replay = (shots: ReplayedPlan['shots']): ReplayedPlan => ({ kind: 'replayed-plan', version: 1, from_run: 'run', models: { watches: 'w', directs: 'd' }, missing: ['notes'], title: 't', story: 's', look: 'natural', shots })
const [a, b] = [shotOf(1), shotOf(2, { room: { start_us: 0, end_us: 3 * S } })]

describe('an old answer of the video service', () => {
  it('finds each shot by the content of its file, with a new id', () => {
    const moved = { ...a, id: 'new:0', media_id: 'new' }
    expect(planFromReplay(replay([{ hash: a.hash, from_us: S, length_us: 2 * S }, { hash: b.hash, from_us: 0, length_us: S }]), [moved, b]).shots.map(s => s.moment)).toEqual(['new:0', 'm2:0'])
  })
  it('stops when a file or a range is not here, and guesses nothing', () => {
    expect(() => planFromReplay(replay([{ hash: 'f'.repeat(64), from_us: 0, length_us: S }, { hash: b.hash, from_us: 0, length_us: S }]), [a, b])).toThrow('shot 1')
    expect(() => planFromReplay(replay([{ hash: a.hash, from_us: 0, length_us: S }, { hash: b.hash, from_us: 2 * S, length_us: 4 * S }]), [a, b])).toThrow('shot 2')
  })
  it('refuses a file that does not say what it is', () => { expect(ReplayedPlan.safeParse({ ...replay([]), kind: 'plan' }).success).toBe(false) })
})

describe('what is worth a place', () => {
  /** A direction in a small space: views with the same first number look alike. */
  const seen = (n: number, axis: number, more: Parameters<typeof shotOf>[1] = {}) => {
    const view = new Float32Array(12)
    view[axis] = 1
    view[11] = n * 0.01
    const size = Math.hypot(...view)
    return shotOf(n, { view: view.map(v => v / size), ...more })
  }
  const sunsets = Array.from({ length: 8 }, (_, i) => seen(i, 0, { good: 0.8 }))
  const others = [1, 2, 3].map(a => seen(20 + a, a, { good: 0.55 }))

  it('is more for a moment that no other file shows', () => {
    const rare = rarityOf([...sunsets, ...others])
    expect(rare.get('m21:0')).toBeGreaterThan(0.5)
    expect(rare.get('m1:0')).toBe(0)
    expect(rarityOf([shotOf(1), shotOf(2)]).size).toBe(0)
  })
  it('is less for the fourth picture of the same sunset, also when it looks better', () => {
    const known = footage([...sunsets, ...others])
    const p = { ...profile(12, known.moments, known.events), shot_us: 2 * S }
    const used = (variety: boolean) => makeSequence({ ...known, profile: p, variety, style: STYLES[0]!, seed: 0, blueprint: n => blueprintOf(p, known.events, n) }).shots.filter(s => others.some(o => o.id === s.moment.id)).length
    expect(used(true)).toBe(3)
    expect(used(false)).toBeLessThan(3)
  })
})

describe('a long video', () => {
  const days = Array.from({ length: 5 }, (_, d) => Array.from({ length: 30 }, (_, i) => shotOf(100 * d + i, { room: { start_us: 0, end_us: 6 * S } })))
  const known = footage(...days)
  const long = (length_s: number, chronological = true) => ({ ...profile(length_s, known.moments, known.events), chronological, shot_us: 3 * S })

  it('has one arc for each chapter, and the story goes on in the order of the events', () => {
    const p = long(200)
    const blueprint = blueprintOf(p, known.events, 60)
    expect(blueprint.chapters).toEqual(known.events.map(e => [e.index]))
    const roles = sectionsFor(blueprint, 60).map(s => s.role)
    expect(roles.filter(r => r === 'opening')).toHaveLength(1)
    expect(roles.filter((r, i) => r === 'setting' && roles[i - 1] !== 'setting')).toHaveLength(5)
    const { shots, frames } = makeSequence({ ...known, profile: p, style: STYLES[0]!, seed: 0, motivated: true, blueprint: n => blueprintOf(p, known.events, n) })
    expect(frames / 30).toBeGreaterThan(190)
    expect(new Set(shots.map(s => s.moment.id)).size, 'no shot comes two times').toBe(shots.length)
    const order = shots.slice(1, -1).map(s => known.events.findIndex(e => e.moments.some(m => m.id === s.moment.id)))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(order).size).toBe(5)
  })
  it('stays one arc when it is short, or when nobody knows the order', () => {
    expect(blueprintOf(long(60), known.events, 20).chapters).toBeUndefined()
    expect(blueprintOf(long(200, false), known.events, 60).chapters).toBeUndefined()
  })
})

describe('the length of a shot', () => {
  const usual = 2 * S
  const wants = (more: Parameters<typeof shotOf>[1], about: Partial<Parameters<typeof wantedFor>[2]> = {}) => wantedFor(shotOf(1, more), usual, { role: 'build', ...about })
  it('comes from the content', () => {
    expect(wants({ speech: [{ start_us: 0, end_us: 3 * S }] })).toMatchObject({ motive: 'speech', length_us: 3.2 * S })
    expect(wants({ actions: [{ start_us: 0, peak_us: S, end_us: 2.5 * S }] })).toMatchObject({ motive: 'action', length_us: 2.75 * S })
    expect(wants({}, { sameScene: true }).length_us).toBeLessThan(usual)
    expect(wants({}, { role: 'closing' }).length_us).toBeGreaterThan(usual)
    expect(wants({}).length_us).toBe(usual)
  })
  it('is not by chance', () => { expect(wants({ good: 0.9 })).toEqual(wants({ good: 0.9 })) })
  it('shows how even a video is', () => {
    const even = [1, 2, 3, 4].map(n => ({ moment: shotOf(n), src_in_us: 0, length_us: 1.77 * S }))
    expect(pacingOf(even)).toMatchObject({ equal_in_a_row: 4, spread: 0, cuts: 3 })
    expect(pacingOf([...even, { ...even[0]!, length_us: 4 * S }])).toMatchObject({ equal_in_a_row: 4, longest_us: 4 * S })
  })
  it('makes a local video less even, with the same total length', () => {
    const shots = Array.from({ length: 12 }, (_, i) => shotOf(i, i % 3 === 0 ? { actions: [{ start_us: 0, peak_us: S, end_us: 3 * S }] } : i % 3 === 1 ? { scores: { technical: 0.7, composition: 0.6, motion: 0.9, people: null, sound: null, hook: 0.5, closing: 0.5 } } : {}))
    const known = footage(...shots.map(s => [s]))
    const p = { ...profile(24, known.moments, known.events), shot_us: usual }
    const make = (motivated: boolean) => makeSequence({ ...known, profile: p, motivated, style: STYLES[0]!, seed: 0, blueprint: n => blueprintOf(p, known.events, n) })
    const spread = (s: ReturnType<typeof make>) => pacingOf(s.shots.map(x => ({ moment: x.moment, src_in_us: x.src_in_us, length_us: x.frames }))).spread
    expect(make(true).frames).toBe(make(false).frames)
    expect(spread(make(true))).toBeGreaterThan(spread(make(false)))
  })
})
