import { overlapUs } from './moments'
import type { FootageEvent } from './events'
import { worthOf, WORTH_IT, type Coverage, type Need } from './story'

const SHOWN_US = 200_000

/** One part of the story. `sources` names the footage by content, so it stays true after a restart and in each version. */
export interface Requirement { event: string; need: Need; sources: Array<{ hash: string; start_us: number; end_us: number }> }
export interface CoverageResult { required: string[]; represented: string[]; missing: string[]; unavailable: string[]; preferred_missing: string[]; ratio: number }
/** Two questions about one version: does it show what every version of this project needs, and does it keep its own story? */
export interface VersionCoverage {
  shared: CoverageResult
  narrative: CoverageResult
  /** Events of this footage that matter and that this version does not show, without a decision behind it. */
  absentImportantEvents: string[]
  intentionallyExcludedEvents: string[]
  evidence: Array<{ event: string; need: Need; shown_us: number }>
}
export interface ShownPart { hash: string; start_us: number; end_us: number }

/** A file alone says nothing about an event, so the story prefers it but does not fail without it. */
export function requirementsOf(coverage: readonly Coverage[], events: readonly FootageEvent[]): Requirement[] {
  return coverage.map(({ event, need }) => {
    const { id, firm, moments } = events.find(e => e.index === event)!
    return { event: id, need: need === 'required' && !firm ? 'preferred' : need, sources: moments.filter(m => m.usable).map(m => ({ hash: m.hash, ...m.room })) }
  })
}

const shows = (r: Requirement, parts: readonly ShownPart[]) => r.sources.some(s => parts.some(p => p.hash === s.hash && (s.end_us === s.start_us || overlapUs(s, p) >= Math.min(SHOWN_US, p.end_us - p.start_us))))

/** What the timeline shows, from its real source ranges. `media` is the footage that the project still has. */
export function coverageOf(story: readonly Requirement[], parts: readonly ShownPart[], media?: ReadonlySet<string>): CoverageResult {
  const gone = (r: Requirement) => r.need === 'unavailable' || !r.sources.some(s => !media || media.has(s.hash))
  const required = story.filter(r => r.need === 'required')
  const possible = required.filter(r => !gone(r))
  const represented = possible.filter(r => shows(r, parts))
  return {
    required: required.map(r => r.event), represented: represented.map(r => r.event),
    missing: possible.filter(r => !represented.includes(r)).map(r => r.event),
    unavailable: story.filter(gone).map(r => r.event),
    preferred_missing: story.filter(r => r.need === 'preferred' && !gone(r) && !shows(r, parts)).map(r => r.event),
    ratio: possible.length ? represented.length / possible.length : 1,
  }
}

const TALK_US = 1_500_000

/** What each version of this project needs, whatever its telling. Only the clips of the user are required, because a short video cannot show each event. */
export function sharedRequirements(events: readonly FootageEvent[], yours: readonly ShownPart[]): Requirement[] {
  const talks = (e: FootageEvent) => e.moments.some(m => m.usable && m.speech.reduce((n, p) => n + overlapUs(p, m.room), 0) >= TALK_US)
  const important = events.filter(e => (e.firm && e.moments.some(m => m.usable && worthOf(m) >= WORTH_IT)) || talks(e))
  return [
    ...yours.map((p, i): Requirement => ({ event: `yours:${i}`, need: 'required', sources: [p] })),
    ...important.map((e): Requirement => ({ event: e.id, need: 'preferred', sources: e.moments.filter(m => m.usable).map(m => ({ hash: m.hash, ...m.room })) })),
  ]
}

/** `story` is the own story of the version. The story of another version says nothing about it. */
export function versionCoverage({ shared, story, parts, media }: { shared: readonly Requirement[]; story: readonly Requirement[]; parts: readonly ShownPart[]; media?: ReadonlySet<string> }): VersionCoverage {
  const common = coverageOf(shared, parts, media)
  const narrative = coverageOf(story, parts, media)
  const left = new Set(story.filter(r => r.need === 'excluded' || r.need === 'optional').map(r => r.event))
  const absent = [...common.missing, ...common.preferred_missing]
  const shown_us = (r: Requirement) => parts.reduce((n, p) => n + Math.max(0, ...r.sources.filter(s => s.hash === p.hash).map(s => s.end_us === s.start_us ? p.end_us - p.start_us : overlapUs(s, p))), 0)
  return {
    shared: common, narrative, absentImportantEvents: absent.filter(e => !left.has(e)), intentionallyExcludedEvents: absent.filter(e => left.has(e)),
    evidence: [...shared.filter(r => r.need === 'required'), ...story].map(r => ({ event: r.event, need: r.need, shown_us: shown_us(r) })),
  }
}
