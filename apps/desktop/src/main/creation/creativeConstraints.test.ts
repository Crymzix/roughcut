import { describe, expect, it } from 'vitest'
import { checked, hybridPlanOf, type CreativeConstraint } from './creativeConstraints'
import { footage, planOf, S, shotOf } from './hybridFixture'

const rule = (type: CreativeConstraint['type'], moments: string[], strength: CreativeConstraint['strength'] = 'required'): CreativeConstraint => ({ type, moments, strength, reason: '' })
const known = new Set(['a', 'b', 'c'])

describe('what the director wants', () => {
  it('puts neighbours of one scene together, and knows the start and the end', () => {
    const plan = hybridPlanOf(planOf([1], [2], [3], [4]), footage([shotOf(1)], [shotOf(2), shotOf(3)], [shotOf(4)]), 20 * S)!
    expect(plan.scenes.map(s => [s.purpose, s.moments])).toEqual([['opening', ['m1:0']], ['development', ['m2:0', 'm3:0']], ['ending', ['m4:0']]])
    expect(plan).toMatchObject({ opening: 'm1:0', ending: 'm4:0', narrative: 'One day.' })
  })
  it('needs the ends and the words, and only prefers the other shots', () => {
    const talks = shotOf(2, { speech: [{ start_us: 0, end_us: 1.5 * S }] })
    const acts = shotOf(3, { actions: [{ start_us: 0.5 * S, peak_us: S, end_us: 1.5 * S }] })
    const { constraints } = hybridPlanOf(planOf([1], [2], [3], [4]), footage([shotOf(1), talks, acts, shotOf(4)]), 20 * S)!
    expect(constraints.filter(c => c.strength === 'required').map(c => [c.type, ...c.moments])).toEqual([['must_include', 'm1:0'], ['must_include', 'm4:0'], ['preserve_dialogue', 'm2:0']])
    expect(constraints.find(c => c.type === 'preserve_action')).toMatchObject({ moments: ['m3:0'], strength: 'preferred' })
  })
  it('ignores footage that the director invented', () => { expect(hybridPlanOf(planOf([99], [1]), footage([shotOf(1)]), S)!.scenes).toHaveLength(1) })
})

describe('the check of the needs', () => {
  it('refuses an unknown moment', () => { expect(checked([rule('must_include', ['zzz'])], known)).toMatchObject({ kept: [], refused: [{ why: 'unknown_moment' }] }) })
  it('takes the required one of two needs that exclude each other', () => {
    const r = checked([rule('must_include', ['a'], 'preferred'), rule('must_exclude', ['a'])], known)
    expect(r.kept.map(c => c.type)).toEqual(['must_exclude'])
    expect(r.refused[0]!.why).toBe('conflict')
  })
  it('finds two orders that cannot both be true', () => {
    expect(checked([rule('before', ['a', 'b']), rule('before', ['b', 'a'])], known).refused).toHaveLength(1)
    expect(checked([rule('before', ['a', 'b']), rule('after', ['a', 'b'])], known).refused).toHaveLength(1)
    expect(checked([rule('before', ['a', 'b']), rule('after', ['b', 'a'])], known).refused).toHaveLength(0)
  })
})
