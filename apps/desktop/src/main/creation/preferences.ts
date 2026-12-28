import { SHAPES, type LearnedFact, type LearnedTopic, type ProjectType, type RefineInput, type Shape } from '../../shared/creation'
import type { VersionInfo } from './store'
import type { Section } from './story'

/** One thing that the user changed. The value is -2 to 2: for the pace and the length, 1 is one press of "Faster" or "Longer". */
export interface Observation { topic: LearnedTopic; value: number }
export interface Evidence extends Observation {
  project: string
  /** The user action or the app version that the change belongs to. The same change counts one time. */
  about: string
  version: string
  /** Null for the value that an older app learned. */
  type: ProjectType | null
  source: 'export' | 'favourite' | 'save' | 'earlier'
  weight: number
  /** For how many repeats it counts. */
  times: number
  at_ms: number
}
/** The changes that the user asked for in this video, each with the id of the request. */
export type Asked = Partial<Record<'pace' | 'length' | 'captions' | 'shape', string>>
/** The changes that the user made by hand, compared with the app version `about`. */
export interface Edits { about: string; changes: Observation[] }

export interface Preferences { pace: number; length: number; music_db: number; captions: boolean; shape: Shape | null; opening: Section['wants'] }

export const MOST = 2
export const DB_PER_STEP = 6
export const STEP = Math.log(1.25)
export const SOURCE_WEIGHT = { export: 1, favourite: 0.8, save: 0.6 } as const
const HALF_LIFE_MS = 180 * 86_400_000
const FEWEST_TIMES = 3
/** The most that one project can weigh. */
const PROJECT_WEIGHT = 1.5
const DOUBT = 1.5
const LEAST_CONFIDENCE = 0.4
const LEAST_AGREEMENT = 0.6
const LEAST_VALUE = 0.1
const SAME_LENGTH = 0.05
/** The opposite of these is what the app does without a preference. */
const ONLY_MORE: readonly LearnedTopic[] = ['captions', 'opening_people', 'opening_motion', ...SHAPES.map(s => `shape:${s}` as const)]

export const limited = (v: number) => Math.round(Math.min(MOST, Math.max(-MOST, v)) * 100) / 100

const TOPIC_OF: Partial<Record<RefineInput['kind'], keyof Asked>> = { faster: 'pace', calmer: 'pace', shorter: 'length', longer: 'length', length: 'length', captions: 'captions', shape: 'shape' }
/** A request of the assistant takes the topic away, because the value is no longer a choice of the user. */
export function askedAfter(asked: Asked, change: RefineInput, by_user: boolean, id: string): Asked {
  const topic = TOPIC_OF[change.kind]
  if (!topic) return asked
  const { [topic]: _, ...rest } = asked
  return by_user ? { ...rest, [topic]: id } : rest
}

const shapeOf = (v: Pick<VersionInfo, 'width' | 'height'>): Shape => v.width === v.height ? '1:1' : v.width > v.height ? '16:9' : '9:16'

/** What the user chose with the buttons, compared with the first video that the app made. */
function choices(info: VersionInfo, draft: VersionInfo): Array<Observation & { about: string }> {
  const { asked = {} } = info
  const out: Array<Observation & { about: string }> = []
  const pace = info.options.pace - draft.options.pace
  if (asked.pace && pace) out.push({ topic: 'pace', value: limited(pace), about: asked.pace })
  const ratio = info.length_us / Math.max(1, draft.length_us)
  if (asked.length && Math.abs(ratio - 1) > SAME_LENGTH) out.push({ topic: 'length', value: limited(Math.log(ratio) / STEP), about: asked.length })
  if (asked.captions && info.options.captions !== draft.options.captions) out.push({ topic: 'captions', value: info.options.captions ? 1 : -1, about: asked.captions })
  if (asked.shape && shapeOf(info) !== shapeOf(draft)) out.push({ topic: `shape:${shapeOf(info)}`, value: 1, about: asked.shape }, { topic: `shape:${shapeOf(draft)}`, value: -1, about: asked.shape })
  return out
}

interface Version { id: string; project_id: string; number: number; kind: string; info: VersionInfo }

export function evidenceOf(version: Version, versions: readonly Version[], source: keyof typeof SOURCE_WEIGHT, at_ms: number): Evidence[] {
  const before = versions.filter(v => v.number <= version.number).sort((a, b) => b.number - a.number)
  const draft = before.find(v => v.kind === 'draft')
  const type = version.info.type ?? before.find(v => v.info.type)?.info.type ?? 'mixed'
  const { edits } = version.info
  const found = [...(draft ? choices(version.info, draft.info) : []), ...(edits?.changes ?? []).map(c => ({ ...c, about: edits!.about }))]
  return found.map(f => ({ ...f, project: version.project_id, version: version.id, type, source, weight: SOURCE_WEIGHT[source], times: 1, at_ms }))
}

interface Estimate { value: number; times: number; earlier: boolean }

/** Undefined: not enough evidence. Null: the evidence does not agree. */
function estimate(rows: readonly Evidence[], now: number): Estimate | null | undefined {
  if (rows.reduce((n, r) => n + r.times, 0) < FEWEST_TIMES) return undefined
  const aged = rows.map(r => ({ ...r, w: r.weight * 0.5 ** (Math.max(0, now - r.at_ms) / HALF_LIFE_MS) }))
  const whole = new Map<string, number>()
  for (const r of aged) whole.set(r.project, (whole.get(r.project) ?? 0) + r.w)
  const weighed = aged.map(r => ({ ...r, w: r.source === 'earlier' ? r.w : r.w * Math.min(1, PROJECT_WEIGHT / whole.get(r.project)!) }))
  const total = weighed.reduce((n, r) => n + r.w, 0)
  const confidence = total / (total + DOUBT)
  if (confidence < LEAST_CONFIDENCE) return undefined
  const sum = weighed.reduce((n, r) => n + r.w * r.value, 0)
  if (Math.abs(sum) < LEAST_AGREEMENT * weighed.reduce((n, r) => n + r.w * Math.abs(r.value), 0)) return null
  const value = Math.round((sum / total) * confidence * 100) / 100
  if (Math.abs(value) < LEAST_VALUE) return null
  const same = rows.filter(r => Math.sign(r.value) === Math.sign(value))
  return { value, times: same.filter(r => r.source !== 'earlier').length, earlier: same.some(r => r.source === 'earlier') }
}

/** Evidence from one type alone says nothing about the other types. */
const general = (rows: readonly Evidence[], now: number) => rows.some(r => r.type === null) || new Set(rows.map(r => r.type)).size > 1 ? estimate(rows, now) : undefined

export function preferencesFor(evidence: readonly Evidence[], type: ProjectType, now: number): Preferences {
  const of = (topic: LearnedTopic) => {
    const rows = evidence.filter(e => e.topic === topic)
    const own = estimate(rows.filter(r => r.type === type), now)
    return (own === undefined ? general(rows, now) : own)?.value ?? 0
  }
  const [shape] = SHAPES.map(s => ({ s, value: of(`shape:${s}`) })).filter(s => s.value > 0).sort((a, b) => b.value - a.value)
  const people = of('opening_people')
  const motion = of('opening_motion')
  return {
    pace: of('pace'), length: of('length'), music_db: Math.round(of('music') * DB_PER_STEP * 10) / 10, captions: of('captions') > 0, shape: shape?.s ?? null,
    opening: { ...(people > 0 ? { people } : {}), ...(motion > 0 ? { motion } : {}) },
  }
}

/** Everything that the app uses, with the number of times that the user did it. */
export function learnedFrom(evidence: readonly Evidence[], now: number): LearnedFact[] {
  const types = [...new Set(evidence.flatMap(e => e.type ?? []))].sort()
  const topics = [...new Set(evidence.map(e => e.topic))].sort()
  return [...types, null].flatMap(type => topics.flatMap((topic): LearnedFact[] => {
    const rows = evidence.filter(e => e.topic === topic)
    const found = type ? estimate(rows.filter(r => r.type === type), now) : general(rows, now)
    return found && (found.value > 0 || !ONLY_MORE.includes(topic)) ? [{ type, topic, more: found.value > 0, times: found.times, earlier: found.earlier }] : []
  }))
}
