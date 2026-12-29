import type { Span } from '../library/library'
import type { Grouping } from './events'
import { overlapUs, type EditorialMoment } from './moments'
import type { Plan } from './plan'

export type ConstraintType = 'must_include' | 'must_exclude' | 'preserve_range' | 'preserve_dialogue' | 'preserve_action' | 'before' | 'after' | 'maximum_repetition'
export interface CreativeConstraint {
  type: ConstraintType
  /** For `before` and `after`, the first moment has this place next to the second one. For `maximum_repetition`, the moments of one scene. */
  moments: string[]
  strength: 'required' | 'preferred'
  reason: string
  /** For `maximum_repetition`. */
  most?: number
  /** For `preserve_range`: the exact part of the file. */
  range?: Span
}
/** Neighbouring shots of one event or scene, with one purpose in the story. */
export interface CreativeScene { id: string; purpose: 'opening' | 'development' | 'ending'; events: string[]; moments: string[]; length_us: number }
export interface HybridCreativePlan { title: string; narrative: string; opening: string; ending: string; target_us: number; scenes: CreativeScene[]; constraints: CreativeConstraint[] }
export interface Refused { constraint: CreativeConstraint; why: 'unknown_moment' | 'conflict' }

const WORDS_US = 700_000

export type Known = Pick<Grouping, 'events' | 'scenes'> & { moments: readonly EditorialMoment[] }

export function sceneKey(m: EditorialMoment, { events, scenes }: Pick<Known, 'events' | 'scenes'>): string {
  const scene = scenes.get(m.media_id)
  if (scene !== undefined) return `scene ${scene}`
  const event = events.find(e => e.firm && e.moments.some(x => x.id === m.id))
  return event ? `event ${event.id}` : `file ${m.media_id}`
}

/** What the cut of the director means, in terms that the app can check. A choice is required only when the story does not work without it. */
export function hybridPlanOf(plan: Plan, known: Known, target_us: number): HybridCreativePlan | null {
  const at = new Map(known.moments.map(m => [m.id, m]))
  const shots = plan.shots.flatMap(s => { const moment = at.get(s.moment); return moment ? [{ ...s, moment }] : [] })
  if (!shots.length) return null
  const [first, last] = [shots[0]!, shots.at(-1)!]
  const constraints: CreativeConstraint[] = [
    { type: 'must_include', moments: [first.moment.id], strength: 'required', reason: 'The director chose this opening.' },
    ...(last === first ? [] : [{ type: 'must_include' as const, moments: [last.moment.id], strength: 'required' as const, reason: 'The director chose this ending.' }]),
  ]
  const scenes: CreativeScene[] = []
  let before = ''
  shots.forEach((s, i) => {
    const span = { start_us: s.from_us, end_us: s.from_us + s.length_us }
    const id = s.moment.id
    if (s.moment.speech.some(p => overlapUs(p, span) >= Math.min(WORDS_US, p.end_us - p.start_us))) constraints.push({ type: 'preserve_dialogue', moments: [id], strength: 'required', reason: 'A person speaks in this shot.' })
    else if (s.moment.actions.some(a => a.peak_us >= span.start_us && a.peak_us <= span.end_us)) constraints.push({ type: 'preserve_action', moments: [id], strength: 'preferred', reason: 'The shot shows an action.' })
    if (i && i < shots.length - 1) constraints.push({ type: 'must_include', moments: [id], strength: 'preferred', reason: 'The director chose this shot.' })
    const key = sceneKey(s.moment, known)
    const event = known.events.find(e => e.moments.some(m => m.id === id))?.id
    const now = scenes.at(-1)
    if (now && key === before) { now.moments.push(id); now.length_us += s.length_us; if (event && !now.events.includes(event)) now.events.push(event) } else {
      scenes.push({ id: `${scenes.length + 1}`, purpose: scenes.length ? 'development' : 'opening', events: event ? [event] : [], moments: [id], length_us: s.length_us })
    }
    before = key
  })
  if (scenes.length > 1) scenes.at(-1)!.purpose = 'ending'
  return { title: plan.title, narrative: plan.story, opening: first.moment.id, ending: last.moment.id, target_us, scenes, constraints }
}

/** Removes what names no real moment, and what two constraints cannot have at the same time. A required one wins; of two equal ones, the first. */
export function checked(constraints: readonly CreativeConstraint[], known: ReadonlySet<string>): { kept: CreativeConstraint[]; refused: Refused[] } {
  const kept: CreativeConstraint[] = []
  const refused: Refused[] = []
  const conflicts = (a: CreativeConstraint, b: CreativeConstraint) => {
    if (a.type === 'must_include' && b.type === 'must_exclude' || a.type === 'must_exclude' && b.type === 'must_include') return a.moments.some(m => b.moments.includes(m))
    const order = (c: CreativeConstraint) => c.type === 'before' ? c.moments : c.type === 'after' ? [c.moments[1], c.moments[0]] : null
    const [x, y] = [order(a), order(b)]
    return !!x && !!y && x[0] === y[1] && x[1] === y[0]
  }
  for (const c of [...constraints].sort((a, b) => Number(a.strength !== 'required') - Number(b.strength !== 'required'))) {
    if (!c.moments.length || c.moments.some(m => !known.has(m)) || ((c.type === 'before' || c.type === 'after') && c.moments.length !== 2)) refused.push({ constraint: c, why: 'unknown_moment' })
    else if (kept.some(k => conflicts(k, c))) refused.push({ constraint: c, why: 'conflict' })
    else kept.push(c)
  }
  return { kept, refused }
}
