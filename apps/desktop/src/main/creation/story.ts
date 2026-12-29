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
}
/** `excluded`: this telling leaves the event out on purpose. */
export type Need = 'required' | 'preferred' | 'optional' | 'excluded' | 'unavailable'
export interface Coverage { event: number; need: Need }
export interface StoryBlueprint { type: ProjectType; sections: Section[]; coverage: Coverage[]; chronological: boolean; rhythm?: Rhythm }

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

export const worthOf = (m: EditorialMoment): number => {
  const known = [m.scores.composition, m.scores.technical, m.scores.hook].filter((v): v is number => v !== null)
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0.5
}

/** `shots` is the planned number of shots: with fewer shots than events, only the best events are required. */
export function blueprintOf(profile: ProjectProfile, events: readonly FootageEvent[], shots: number): StoryBlueprint {
  const rated = events.map(e => {
    const usable = e.moments.filter(m => m.usable)
    return { event: e.index, usable: usable.length, worth: Math.max(0, ...usable.map(worthOf)) }
  })
  const required = new Set([...rated].filter(r => r.usable && r.worth >= WORTH_IT).sort((a, b) => b.worth - a.worth || b.usable - a.usable).slice(0, Math.max(1, Math.floor(shots * 0.75))).map(r => r.event))
  return {
    type: profile.type, sections: SECTIONS[profile.type].map(s => s.role === 'opening' ? { ...s, wants: { ...s.wants, ...profile.opening } } : s),
    ...(profile.rhythm ? { rhythm: profile.rhythm } : {}), chronological: profile.chronological,
    coverage: rated.map(r => ({ event: r.event, need: !r.usable ? 'unavailable' : required.has(r.event) ? 'required' : r.worth >= WORTH_IT ? 'preferred' : 'optional' })),
  }
}

export function sectionsFor(blueprint: StoryBlueprint, shots: number): Section[] {
  const [opening, ...rest] = blueprint.sections as [Section, ...Section[]]
  const closing = rest.pop()!
  if (shots <= 1) return shots ? inRhythm([opening], blueprint.rhythm) : []
  const inner = shots - 2
  const total = rest.reduce((n, s) => n + s.share, 0)
  let done = 0
  let share = 0
  const middle = rest.flatMap((s, i) => {
    share += s.share / total
    const upTo = i === rest.length - 1 ? inner : Math.round(share * inner)
    const part = Array.from({ length: Math.max(0, upTo - done) }, () => s)
    done = Math.max(done, upTo)
    return part
  })
  return inRhythm([opening, ...middle, closing], blueprint.rhythm)
}
