import { DIRECTIONS, type DirectionId } from '../../shared/creation'
import type { Grouping } from './events'
import type { EditorialMoment } from './moments'
import type { ProjectProfile } from './profile'
import { closingOf, openingOf, SECTIONS, type Section, type StoryBlueprint } from './story'

/** One way to tell the same footage. `null` keeps the usual shape of the project type. */
export interface Direction {
  id: DirectionId
  sections: Section[] | null
  chronological: boolean | null
  /** How the kinds of scene follow each other. */
  scenes: 'free' | 'mix' | 'chapters'
  weights: Partial<Record<'people' | 'composition' | 'motion' | 'story', number>>
}

const LEAST_SHOTS = 6
const share = (list: readonly EditorialMoment[], is: (m: EditorialMoment) => boolean) => list.filter(is).length / Math.max(1, list.length)
const s = (role: Section['role'], part: number, tempo: number, wants: Section['wants'], energy: number): Section => ({ role, share: part, tempo, wants, energy })

const TELLING: Record<DirectionId, Omit<Direction, 'id'>> = {
  journey: { sections: null, chronological: null, scenes: 'free', weights: {} },
  rise: { chronological: false, scenes: 'free', weights: { motion: 20, story: 15 }, sections: [
    openingOf(0.8, { hook: 1, motion: 0.4 }, 0.8), s('setting', 0.2, 1.2, { composition: 0.6 }, 0.15), s('build', 0.4, 1, {}, 0.5), s('highlight', 0.4, 0.7, { motion: 0.7, hook: 0.4 }, 0.95), closingOf(1.6, { closing: 1 }, 0.2),
  ] },
  people: { chronological: null, scenes: 'free', weights: { people: 55 }, sections: [
    openingOf(0.95, { hook: 0.7, people: 1 }, 0.5), s('setting', 0.15, 1.1, { composition: 0.4 }, 0.3), s('build', 0.6, 1.1, { people: 0.6, sound: 0.3 }, 0.5), s('highlight', 0.25, 0.95, { people: 0.8, hook: 0.3 }, 0.7), closingOf(1.5, { closing: 0.6, people: 0.8 }, 0.3),
  ] },
  scenery: { chronological: null, scenes: 'free', weights: { composition: 35, motion: 0, people: 4 }, sections: [
    openingOf(1.15, { composition: 1, hook: 0.4 }, 0.3), s('setting', 0.35, 1.3, { composition: 0.8 }, 0.2), s('build', 0.45, 1.2, { composition: 0.6 }, 0.35), s('highlight', 0.2, 1.05, { composition: 0.6, motion: 0.2 }, 0.5), closingOf(1.7, { closing: 1, composition: 0.6 }, 0.1),
  ] },
  contrast: { chronological: false, scenes: 'mix', weights: { story: 35 }, sections: [
    openingOf(0.8, { hook: 1 }, 0.7), s('build', 0.55, 0.85, { hook: 0.2 }, 0.5), s('highlight', 0.45, 0.75, { motion: 0.4, hook: 0.4 }, 0.8), closingOf(1.4, { closing: 0.8 }, 0.3),
  ] },
  chapters: { chronological: false, scenes: 'chapters', weights: { story: 35 }, sections: [
    openingOf(0.85, { hook: 1 }, 0.6), s('setting', 0.3, 1.1, { composition: 0.5 }, 0.3), s('build', 0.4, 1, {}, 0.5), s('highlight', 0.3, 0.9, { hook: 0.4 }, 0.7), closingOf(1.4, { closing: 0.8 }, 0.2),
  ] },
}

/** The ways that this footage supports. A small collection has only the usual one, so the app does not offer an empty choice. */
export function directionsFor(profile: ProjectProfile, { events, scenes }: Pick<Grouping, 'events' | 'scenes'>): Direction[] {
  const usable = events.flatMap(e => e.moments).filter(m => m.usable)
  const kinds = [...new Set(scenes.values())].filter(n => usable.some(m => scenes.get(m.media_id) === n)).length
  const rich = profile.distinct >= LEAST_SHOTS
  const moving = usable.filter(m => (m.scores.motion ?? 0) >= 0.5).length
  const supports: Record<DirectionId, boolean> = {
    journey: true,
    rise: rich && profile.type !== 'vlog' && moving >= 3 && usable.length - moving >= 2,
    people: rich && usable.filter(m => m.faces > 0).length >= 4 && share(usable, m => m.faces > 0) < 0.9,
    scenery: rich && usable.filter(m => m.faces === 0 && (m.scores.composition ?? 0) >= 0.5).length >= 5 && share(usable, m => m.faces === 0) < 1,
    contrast: rich && profile.type !== 'vlog' && kinds >= 3,
    chapters: rich && profile.type !== 'vlog' && kinds >= 2 && kinds <= 6,
  }
  return DIRECTIONS.filter(id => supports[id]).map(id => ({ id, ...TELLING[id] }))
}

export const directed = (blueprint: StoryBlueprint, d: Direction): StoryBlueprint =>
  ({ ...blueprint, sections: d.sections ?? SECTIONS[blueprint.type], chronological: d.chronological ?? blueprint.chronological, ...(d.chronological === false ? { chapters: undefined } : {}) })

/** The best first, then the best of those that show mostly other footage, then the others. */
export function diverse<T extends { sequence: { shots: ReadonlyArray<{ moment: { id: string } }> }; score: number }>(list: readonly T[], shared = 0.7, rank = (c: T) => c.score): T[] {
  const left = [...list].sort((a, b) => rank(b) - rank(a))
  const out: T[] = []
  const alike = (a: T, b: T) => {
    const ids = new Set(a.sequence.shots.map(x => x.moment.id))
    return b.sequence.shots.filter(x => ids.has(x.moment.id)).length / Math.max(1, Math.min(ids.size, b.sequence.shots.length))
  }
  while (left.length) {
    const next = left.findIndex(c => out.every(o => alike(o, c) <= shared))
    out.push(...left.splice(Math.max(0, next), 1))
  }
  return out
}
