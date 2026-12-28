import { describe, expect, it } from 'vitest'
import { coverageOf, type Requirement } from './coverage'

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
