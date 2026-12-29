import { describe, expect, it } from 'vitest'
import { coverageOf, versionCoverage, type Requirement } from './coverage'

const S = 1_000_000
const source = (hash: string, from = 0, to = 6) => ({ hash, start_us: from * S, end_us: to * S })
const story: Requirement[] = [
  { event: 'arrival', need: 'required', sources: [source('a1'), source('a2')] },
  { event: 'dinner', need: 'required', sources: [source('b1', 10, 20)] },
  { event: 'street', need: 'preferred', sources: [source('c1')] },
  { event: 'night', need: 'unavailable', sources: [] },
]

describe('the coverage of a story', () => {
  it('counts what the timeline shows', () => {
    expect(coverageOf(story, [source('a1', 1, 3), source('b1', 12, 14)])).toMatchObject({ missing: [], preferred_missing: ['street'], unavailable: ['night'], ratio: 1 })
    expect(coverageOf(story, [source('a1', 1, 3)])).toMatchObject({ missing: ['dinner'], ratio: 0.5 })
  })
  it('accepts another shot of the same event, but not other footage', () => {
    expect(coverageOf(story, [source('a2', 1, 3), source('b1', 12, 14)]).missing).toEqual([])
    expect(coverageOf(story, [source('c1', 1, 3), source('b1', 12, 14)]).missing).toEqual(['arrival'])
  })
  it('needs the right part of a long file', () => {
    expect(coverageOf(story, [source('a1', 1, 3), source('b1', 0, 5)]).missing).toEqual(['dinner'])
  })
  it('calls an event unavailable when the project has none of its files', () => {
    expect(coverageOf(story, [source('a1', 1, 3)], new Set(['a1', 'c1']))).toMatchObject({ missing: [], unavailable: ['dinner', 'night'], ratio: 1 })
  })
  it('is complete for a story without requirements', () => {
    expect(coverageOf([], [])).toMatchObject({ missing: [], ratio: 1 })
  })
})

describe('the coverage of each version', () => {
  const of = (own: Requirement[], parts: ReturnType<typeof source>[], shared: Requirement[] = [], media?: Set<string>) => versionCoverage({ shared, story: own, parts, ...(media ? { media } : {}) })
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((e): Requirement => ({ event: e, need: 'required', sources: [source(e)] }))

  it('uses the own story of each version, so a first draft without a story does not empty the others', () => {
    const all = six.map(r => source(r.sources[0]!.hash, 1, 3))
    expect(of([], all).narrative.required).toHaveLength(0)
    expect(of(six, all).narrative).toMatchObject({ required: ['a', 'b', 'c', 'd', 'e', 'f'], missing: [] })
    expect(of(six.slice(0, 5), all).narrative.required).toHaveLength(5)
  })
  it('finds a required event that a repair took away', () => {
    expect(of(six, six.slice(1).map(r => source(r.sources[0]!.hash, 1, 3))).narrative.missing).toEqual(['a'])
  })
  it('tells a decision from a loss', () => {
    const shared: Requirement[] = [{ event: 'dive', need: 'preferred', sources: [source('d')] }, { event: 'food', need: 'preferred', sources: [source('b')] }]
    const own: Requirement[] = [{ event: 'dive', need: 'excluded', sources: [source('d')] }, { event: 'food', need: 'required', sources: [source('b')] }]
    expect(of(own, [source('x')], shared)).toMatchObject({ intentionallyExcludedEvents: ['dive'], absentImportantEvents: ['food'], narrative: { missing: ['food'] } })
  })
  it('needs the clips of the user in each version', () => {
    const shared: Requirement[] = [{ event: 'yours:0', need: 'required', sources: [source('y', 2, 4)] }]
    expect(of([], [source('y', 10, 12)], shared).shared.missing).toEqual(['yours:0'])
    expect(of([], [source('y', 2, 4)], shared).shared.missing).toEqual([])
  })
  it('does not blame a version for a file that is offline', () => {
    expect(of(six.slice(0, 2), [source('b', 1, 3)], [], new Set(['b'])).narrative).toMatchObject({ missing: [], unavailable: ['a'] })
  })
  it('stays the same after it is saved and read again', () => {
    const parts = [source('a', 1, 3)]
    expect(of(JSON.parse(JSON.stringify(six)) as Requirement[], parts)).toEqual(of(six, parts))
  })
  it('says how long each event is on the screen', () => {
    expect(of(six.slice(0, 1), [source('a', 1, 3), source('a', 4, 5)]).evidence).toEqual([{ event: 'a', need: 'required', shown_us: 3 * S }])
  })
})
