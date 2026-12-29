import type { Comparison, ComparisonReason, EditorialFinding, SoundReview } from '../../shared/creation'
import type { ReviewIssue } from '../../shared/assistant'
import type { VersionCoverage } from './coverage'
import { soundCost } from './audioContinuity'
import { durationOf, type DurationPolicy } from './duration'
import { burdenOf } from './editorial'
import { TARGET_LUFS } from './review'

export type VersionSource = 'baseline' | 'local' | 'gemini' | 'hybrid' | 'manual'

/** What the app knows about one version. `rendered` is null when no finished video exists to measure. */
export interface VersionFacts {
  versionId: string
  source: VersionSource
  shots: number
  score: number
  issues: readonly ReviewIssue[]
  findings: readonly EditorialFinding[]
  coverage: Pick<VersionCoverage, 'shared' | 'narrative' | 'absentImportantEvents' | 'intentionallyExcludedEvents'>
  /** Clips, words and sounds of the user that this version changed or lost. */
  lostEdits: number
  openingScore: number | null
  endingScore: number | null
  subjectRetention: number | null
  frames: number
  /** The length that the user asked for. Null when the app chose it. */
  askedFrames: number | null
  /** What the clips of the user need, and what all footage gives. */
  leastFrames?: number
  mostFrames?: number
  rendered: { lufs: number | null; peak_db: number | null } | null
  sound: SoundReview | null
}

export interface CandidateAssessment {
  versionId: string
  source: VersionSource
  technicalValidity: boolean
  technicalScore: number
  editorialScore: number
  /** `missing` holds what the own story and the shared needs lack. */
  coverage: { required: number; represented: number; missing: string[]; absentImportant: string[]; excluded: string[] }
  protectedEditsPreserved: boolean
  openingScore: number | null
  endingScore: number | null
  subjectRetention: number | null
  durationPolicy: DurationPolicy
  durationErrorFrames: number
  audioMeasurements: { integratedLufs: number | null; truePeakDbtp: number | null } | null
  /** The share of the video that has no sound without a decision of the user. */
  missingSound: number | null
  confidence: Comparison['confidence']
  reasons: ComparisonReason[]
}

/** A smaller difference of the measurements says nothing about which video a person prefers. */
const CLEAR_GAIN = 8
const LEAST_GAIN = 1
/** The encoder can add some tenths to a limited peak. */
const CLIPPED_DB = 0.5
const LOUD_ENOUGH_DB = 3
const DIFFERENT = 0.12

export function assess(f: VersionFacts): CandidateAssessment {
  const reasons: ComparisonReason[] = []
  const duration = durationOf(f)
  const { shared, narrative } = f.coverage
  if (!f.shots || f.issues.some(i => i.code === 'empty')) reasons.push('empty')
  if (f.issues.some(i => i.code === 'black' || i.code === 'gap')) reasons.push('black')
  if (f.lostEdits) reasons.push('lost_edits')
  if (!duration.keeps) reasons.push('wrong_length')
  if ((f.rendered?.peak_db ?? -90) > CLIPPED_DB) reasons.push('clipped')
  const validity = !reasons.length
  if (duration.policy === 'infeasible') reasons.push('length_impossible')
  if (!f.rendered) reasons.push('not_measured')
  return {
    versionId: f.versionId, source: f.source, technicalValidity: validity, technicalScore: Math.max(0, Math.round(f.score - (f.sound ? soundCost(f.sound) : 0))),
    editorialScore: Math.round(100 / (1 + burdenOf(f.findings) / Math.max(1, f.shots))),
    coverage: { required: shared.required.length + narrative.required.length, represented: shared.represented.length + narrative.represented.length, missing: [...shared.missing, ...narrative.missing], absentImportant: [...f.coverage.absentImportantEvents], excluded: [...f.coverage.intentionallyExcludedEvents] },
    protectedEditsPreserved: !f.lostEdits, openingScore: f.openingScore, endingScore: f.endingScore, subjectRetention: f.subjectRetention, durationPolicy: duration.policy, durationErrorFrames: duration.errorFrames,
    audioMeasurements: f.rendered && { integratedLufs: f.rendered.lufs, truePeakDbtp: f.rendered.peak_db },
    missingSound: f.sound && f.sound.missing_us / Math.max(1, f.sound.total_us),
    confidence: f.rendered ? 'medium' : 'low', reasons,
  }
}

/**
 * Which version the app recommends. The source of a version never changes the result.
 * A somewhat lower value without a fault that the app can name is not evidence, so then the user chooses.
 */
export function compare(first: CandidateAssessment, next: CandidateAssessment): Comparison {
  const { versionId: a } = first
  const { versionId: b } = next
  if (!next.technicalValidity) {
    const own = next.reasons.filter(r => r !== 'not_measured' && r !== 'length_impossible' && !first.reasons.includes(r))
    return own.length || first.technicalValidity ? { recommended: a, confidence: 'high', reasons: own.length ? own : next.reasons } : { recommended: null, confidence: 'low', reasons: next.reasons }
  }
  if (next.audioMeasurements && first.audioMeasurements && next.audioMeasurements.integratedLufs === null && first.audioMeasurements.integratedLufs !== null) return { recommended: a, confidence: 'high', reasons: ['silent'] }
  if (!first.technicalValidity) return next.audioMeasurements ? { recommended: b, confidence: 'high', reasons: ['repairs_first'] } : { recommended: null, confidence: 'low', reasons: ['not_measured', 'repairs_first'] }

  const better: ComparisonReason[] = []
  const worse: ComparisonReason[] = []
  const side = (d: number, up: ComparisonReason, down: ComparisonReason) => { if (d > 0) better.push(up); else if (d < 0) worse.push(down) }
  const clear = (x: number | null, y: number | null, least = DIFFERENT) => x === null || y === null || Math.abs(y - x) < least ? 0 : y - x
  side(first.coverage.missing.length - next.coverage.missing.length, 'more_story', 'less_story')
  side(clear(first.editorialScore, next.editorialScore, 5), 'cleaner_cuts', 'rougher_cuts')
  side(clear(first.openingScore, next.openingScore), 'stronger_opening', 'weaker_opening')
  side(clear(first.endingScore, next.endingScore), 'stronger_ending', 'weaker_ending')
  side(clear(first.subjectRetention, next.subjectRetention, 0.05), 'keeps_subject', 'loses_subject')
  const off = (v: CandidateAssessment) => Math.max(LOUD_ENOUGH_DB, Math.abs((v.audioMeasurements?.integratedLufs ?? TARGET_LUFS) - TARGET_LUFS))
  side(off(first) - off(next), 'better_level', 'worse_level')

  if (first.missingSound !== null && next.missingSound !== null) side(clear(-first.missingSound, -next.missingSound), 'more_sound', 'less_sound')

  const gain = next.technicalScore - first.technicalScore
  const reasons = [...better, ...worse]
  if (!next.audioMeasurements) return { recommended: null, confidence: 'low', reasons: ['not_measured', ...reasons] }
  if (gain >= LEAST_GAIN && !worse.length) return { recommended: b, confidence: gain >= CLEAR_GAIN && better.length > 0 ? 'high' : 'medium', reasons }
  if (!better.length && (worse.length ? gain < 0 : gain <= -CLEAR_GAIN)) return { recommended: a, confidence: gain <= -CLEAR_GAIN ? 'high' : 'medium', reasons }
  return { recommended: null, confidence: 'low', reasons: reasons.length ? reasons : ['too_close'] }
}
