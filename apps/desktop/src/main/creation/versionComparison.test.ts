import { describe, expect, it } from 'vitest'
import type { EditorialFinding } from '../../shared/creation'
import type { ReviewIssue } from '../../shared/assistant'
import { assess, compare, type VersionFacts } from './versionComparison'

const covers = (required: string[], missing: string[] = [], over: Partial<VersionFacts['coverage']> = {}): VersionFacts['coverage'] => {
  const none = { required: [], represented: [], missing: [], unavailable: [], preferred_missing: [], ratio: 1 }
  return { shared: none, narrative: { ...none, required, missing, represented: required.filter(r => !missing.includes(r)) }, absentImportantEvents: [], intentionallyExcludedEvents: [], ...over }
}
const facts = (over: Partial<VersionFacts> = {}): VersionFacts => ({
  versionId: 'first', source: 'baseline', shots: 10, score: 60, issues: [], findings: [], coverage: covers(['a', 'b']), lostEdits: 0,
  openingScore: 0.5, endingScore: 0.5, subjectRetention: 0.95, frames: 900, askedFrames: null, sound: null, rendered: { lufs: -14, peak_db: -1.6 }, ...over,
})
const next = (over: Partial<VersionFacts> = {}) => facts({ versionId: 'next', source: 'local', ...over })
const verdict = (over: Partial<VersionFacts>, first: Partial<VersionFacts> = {}) => compare(assess(facts(first)), assess(next(over)))
const issue = (code: ReviewIssue['code']): ReviewIssue => ({ code, at_us: 0, layer_id: null, value: 0 })
const finding = (code: EditorialFinding['code'], severity: EditorialFinding['severity'] = 'high'): EditorialFinding => ({ code, severity, start_us: 0, end_us: 1, layer_ids: [], value: 0 })

describe('versionComparison', () => {
  it('recommends a version that is clearly better, and says why', () => {
    expect(verdict({ score: 75, openingScore: 0.9 })).toEqual({ recommended: 'next', confidence: 'high', reasons: ['stronger_opening'] })
  })

  it.each([
    ['has no picture', { shots: 0 }, 'empty'],
    ['has black frames', { issues: [issue('black')] }, 'black'],
    ['has a hole', { issues: [issue('gap')] }, 'black'],
    ['lost an edit of the user', { lostEdits: 1 }, 'lost_edits'],
    ['misses the length that the user asked for', { askedFrames: 900, frames: 600 }, 'wrong_length'],
    ['clips the sound', { rendered: { lufs: -9, peak_db: 2 } }, 'clipped'],
    ['lost its sound', { rendered: { lufs: null, peak_db: null } }, 'silent'],
  ] as const)('never recommends a version that %s, for each source and each value', (_name, fault, reason) => {
    for (const source of ['local', 'gemini', 'manual'] as const) expect(verdict({ ...fault, source, score: 100, openingScore: 1 } as Partial<VersionFacts>)).toMatchObject({ recommended: 'first', reasons: [reason] })
  })

  const SOURCES = ['baseline', 'local', 'gemini', 'hybrid', 'manual'] as const
  it.each([
    ['clearly better', { score: 75, openingScore: 0.9 }],
    ['clearly worse', { score: 40, openingScore: 0.2 }],
    ['a little lower, without a fault', { score: 57 }],
    ['much lower, without a fault', { score: 45 }],
    ['equal', {}],
    ['mixed', { score: 80, openingScore: 0.9, endingScore: 0.1 }],
    ['less story', { score: 80, coverage: covers(['a', 'b'], ['b']) }],
    ['invalid', { shots: 0 }],
    ['not rendered', { rendered: null }],
  ] satisfies Array<[string, Partial<VersionFacts>]>)('gives the same result for each source: %s', (_name, over) => {
    const usual = verdict({ ...over, source: 'local' })
    for (const source of SOURCES) for (const other of SOURCES) expect(verdict({ ...over, source }, { source: other })).toEqual(usual)
  })

  it('calls a somewhat lower value without a fault an honest tie', () => {
    expect(verdict({ score: 57 })).toEqual({ recommended: null, confidence: 'low', reasons: ['too_close'] })
  })

  it('does not give the full value to a version that lost a part of its story', () => {
    expect(verdict({ score: 80, coverage: covers(['a', 'b'], ['b']) })).toMatchObject({ recommended: null, reasons: ['less_story'] })
  })

  it('counts the needs of the project and of the own story together', () => {
    const shared = { ...covers(['yours:0'], ['yours:0']).narrative }
    expect(assess(next({ coverage: covers(['a', 'b'], [], { shared, intentionallyExcludedEvents: ['c'] }) })).coverage).toEqual({ required: 3, represented: 2, missing: ['yours:0'], absentImportant: [], excluded: ['c'] })
  })

  it.each([[1, true], [2, false], [15, false]])('a length that is %i frames wrong: valid is %s', (off, valid) => {
    expect(assess(next({ askedFrames: 900, frames: 900 + off })).technicalValidity).toBe(valid)
    expect(assess(next({ askedFrames: 900, frames: 900 - off })).technicalValidity).toBe(valid)
  })

  it('names a length that is not possible, and does not call the video broken', () => {
    expect(assess(next({ askedFrames: 1800, frames: 900, mostFrames: 900 }))).toMatchObject({ technicalValidity: true, durationPolicy: 'infeasible', reasons: ['length_impossible'] })
  })

  it('leaves the choice to the user when one part is better and one is worse', () => {
    expect(verdict({ score: 80, openingScore: 0.9, endingScore: 0.1 })).toEqual({ recommended: null, confidence: 'low', reasons: ['stronger_opening', 'weaker_ending'] })
  })

  it('keeps the first when a local version is only worse', () => {
    expect(verdict({ score: 50, findings: [finding('lost_subject'), finding('cut_action')] })).toMatchObject({ recommended: 'first', confidence: 'high', reasons: ['rougher_cuts'] })
  })

  it('has no opinion about a video that nobody rendered', () => {
    expect(verdict({ score: 95, openingScore: 1, rendered: null })).toMatchObject({ recommended: null, confidence: 'low' })
  })

  it('does not blame the new version for a fault that both have', () => {
    expect(verdict({ issues: [issue('black')], score: 70 }, { issues: [issue('black')] }).recommended).toBeNull()
  })

  it('recommends the version without the fault of the first one', () => {
    expect(verdict({ score: 55 }, { issues: [issue('gap')] })).toMatchObject({ recommended: 'next', reasons: ['repairs_first'] })
  })

  it('counts the sound level only when it is far from the target', () => {
    expect(verdict({ score: 62, rendered: { lufs: -15.5, peak_db: -2 } }).recommended).toBe('next')
    expect(verdict({ score: 62, rendered: { lufs: -24, peak_db: -2 } })).toMatchObject({ recommended: null, reasons: ['worse_level'] })
  })
})
