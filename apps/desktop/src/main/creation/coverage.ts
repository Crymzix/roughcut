import { overlapUs } from './moments'
import type { FootageEvent } from './events'
import type { Coverage, Need } from './story'

const SHOWN_US = 200_000

/** One part of the story. `sources` names the footage by content, so it stays true after a restart and in each version. */
export interface Requirement { event: string; need: Need; sources: Array<{ hash: string; start_us: number; end_us: number }> }
export interface CoverageResult { required: string[]; represented: string[]; missing: string[]; unavailable: string[]; preferred_missing: string[]; ratio: number }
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
