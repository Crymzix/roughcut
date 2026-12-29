import type { ProjectType } from '../../shared/creation'
import type { FootageEvent } from './events'
import type { EditorialMoment, MomentScores } from './moments'
import type { ProjectProfile } from './profile'
import { inRhythm, type Rhythm } from './reference'

export type Role = 'opening' | 'setting' | 'build' | 'highlight' | 'closing'
export interface Section {
  role: Role
  /** The share of the shots. The opening and the closing have one shot. */
  share: number
  /** Below 1 makes the shots shorter. */
  tempo: number
  /** How much each score counts here, on top of the general weights. */
  wants: Partial<Record<keyof MomentScores, number>>
  /** The movement that fits here, 0 to 1. */
  energy: number
  /** The events of the chapter that this part belongs to. */
  events?: readonly number[]
}
/** `excluded`: this telling leaves the event out on purpose. */
export type Need = 'required' | 'preferred' | 'optional' | 'excluded' | 'unavailable'
export interface Coverage { event: number; need: Need }
export interface StoryBlueprint { type: ProjectType; sections: Section[]; coverage: Coverage[]; chronological: boolean; rhythm?: Rhythm; chapters?: number[][] }

export const openingOf = (tempo: number, wants: Section['wants'], energy: number): Section => ({ role: 'opening', share: 0, tempo, wants, energy })
export const closingOf = (tempo: number, wants: Section['wants'], energy: number): Section => ({ role: 'closing', share: 0, tempo, wants, energy })
const body = (setting: number, build: number, highlight: number, fast = 0.8): Section[] => [
  openingOf(0.85, { hook: 1 }, 0.6),
  { role: 'setting', share: setting, tempo: 1.15, wants: { composition: 0.5 }, energy: 0.3 },
  { role: 'build', share: build, tempo: 1, wants: {}, energy: 0.5 },
  { role: 'highlight', share: highlight, tempo: fast, wants: { motion: 0.4, hook: 0.3 }, energy: 0.8 },
  closingOf(1.35, { closing: 0.8 }, 0.2),
]
export const SECTIONS: Record<ProjectType, Section[]> = {
  travel: body(0.25, 0.45, 0.3), family: body(0.15, 0.6, 0.25, 0.95), everyday: body(0.2, 0.55, 0.25, 0.95), sports: body(0.1, 0.4, 0.5, 0.75),
  adventure: body(0.2, 0.4, 0.4, 0.75), vlog: body(0.1, 0.8, 0.1, 1), food: body(0.2, 0.5, 0.3, 0.9), product: body(0.25, 0.55, 0.2, 1),
  event: body(0.2, 0.4, 0.4), scenic: body(0.3, 0.5, 0.2, 1.05), mixed: body(0.2, 0.5, 0.3, 0.9),
}
export const WORTH_IT = 0.45
const LONG_FORM_US = 110_000_000
const CHAPTER_US = 40_000_000
const MOST_CHAPTERS = 7
const LEAST_CHAPTER_SHOTS = 5
/** The last shot of a chapter gives the viewer time before the next one. */
const REST: Section = { role: 'build', share: 0, tempo: 1.25, wants: { closing: 0.4 }, energy: 0.25 }

export const worthOf = (m: EditorialMoment): number => {
  const known = [m.scores.composition, m.scores.technical, m.scores.hook].filter((v): v is number => v !== null)
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0.5
}

/** A long video needs more than one arc. Without several events in their order it stays one arc, so a short montage never becomes a long one. */
function chaptersOf(profile: ProjectProfile, events: ReadonlyArray<{ event: number; usable: number }>): number[][] {
  const known = events.filter(e => e.usable)
  const most = Math.min(MOST_CHAPTERS, known.length, Math.round(profile.target_us / CHAPTER_US))
  if (!profile.chronological || profile.target_us < LONG_FORM_US || most < 2) return []
  const all = known.reduce((n, e) => n + e.usable, 0)
  const out: number[][] = Array.from({ length: most }, () => [])
  let before = 0
  known.forEach((e, i) => {
    const wanted = Math.floor(before / all * most)
    // Each chapter has an event, also when one event has most of the footage.
    out[Math.max(i ? out.findLastIndex(c => c.length) : 0, Math.min(wanted, i), most - (known.length - i))]!.push(e.event)
    before += e.usable
  })
  return out.filter(c => c.length)
}

/** `shots` is the planned number of shots: with fewer shots than events, only the best events are required. */
export function blueprintOf(profile: ProjectProfile, events: readonly FootageEvent[], shots: number): StoryBlueprint {
  const rated = events.map(e => {
    const usable = e.moments.filter(m => m.usable)
    return { event: e.index, usable: usable.length, worth: Math.max(0, ...usable.map(worthOf)) }
  })
  const chapters = chaptersOf(profile, rated)
  const required = new Set([...rated].filter(r => r.usable && r.worth >= WORTH_IT).sort((a, b) => b.worth - a.worth || b.usable - a.usable).slice(0, Math.max(1, Math.floor(shots * 0.75))).map(r => r.event))
  return {
    type: profile.type, sections: SECTIONS[profile.type].map(s => s.role === 'opening' ? { ...s, wants: { ...s.wants, ...profile.opening } } : s),
    ...(profile.rhythm ? { rhythm: profile.rhythm } : {}), ...(chapters.length > 1 ? { chapters } : {}), chronological: profile.chronological,
    coverage: rated.map(r => ({ event: r.event, need: !r.usable ? 'unavailable' : required.has(r.event) ? 'required' : r.worth >= WORTH_IT ? 'preferred' : 'optional' })),
  }
}

function arc(parts: readonly Section[], shots: number): Section[] {
  const total = parts.reduce((n, s) => n + s.share, 0)
  let done = 0
  let share = 0
  return parts.flatMap((s, i) => {
    share += s.share / total
    const upTo = i === parts.length - 1 ? shots : Math.round(share * shots)
    const part = Array.from({ length: Math.max(0, upTo - done) }, () => s)
    done = Math.max(done, upTo)
    return part
  })
}

export function sectionsFor(blueprint: StoryBlueprint, shots: number): Section[] {
  const [opening, ...rest] = blueprint.sections as [Section, ...Section[]]
  const closing = rest.pop()!
  if (shots <= 1) return shots ? inRhythm([opening], blueprint.rhythm) : []
  const inner = shots - 2
  const chapters = blueprint.chapters && inner >= LEAST_CHAPTER_SHOTS * blueprint.chapters.length ? blueprint.chapters : []
  const middle = !chapters.length ? arc(rest, inner) : chapters.flatMap((events, c) => {
    const size = Math.round((c + 1) * inner / chapters.length) - Math.round(c * inner / chapters.length)
    return (c < chapters.length - 1 ? [...arc(rest, size - 1), REST] : arc(rest, size)).map(s => ({ ...s, events }))
  })
  return inRhythm([opening, ...middle, closing], blueprint.rhythm)
}
