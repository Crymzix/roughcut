import { isMusic, storyTrack, visuals, type Cutting } from '../assistant/adapter'
import type { Layer } from '../state/model'
import { DB_PER_STEP, limited, STEP, type Observation } from './preferences'

export interface Look { people: boolean; motion: number | null }

const SAME = 0.05
const SAME_DB = 1
const OTHER_MOTION = 0.2

const rootOf = (c: Cutting) => c.compositions[c.root_id]!
const layersOf = (c: Cutting) => rootOf(c).tracks.flatMap(t => t.layers)
const clipsOf = (c: Cutting) => { const track = storyTrack(rootOf(c)); return track ? visuals(track) : [] }
const lengthOf = (l: Layer) => l.t_end_us - l.t_start_us
const captionsOf = (c: Cutting) => rootOf(c).tracks.filter(t => t.role === 'Caption').flatMap(t => t.layers)
/** The level outside the parts where the music is lower under speech. */
const levelOf = (l: Layer | undefined) => {
  if (l?.params.kind !== 'Audio') return null
  const { gain_db } = l.params
  return gain_db.mode === 'Static' ? gain_db.value : gain_db.value.length ? Math.max(...gain_db.value.map(k => k.value)) : null
}

/** The version that the user edited: the one that shares the most clips, and the newest of those. */
export function nearestTo<T extends { cutting: Cutting }>(after: Cutting, versions: readonly T[]): T | null {
  const now = new Set(clipsOf(after).map(l => l.id))
  const rated = versions.map(v => ({ v, shared: clipsOf(v.cutting).filter(l => now.has(l.id)).length })).filter(r => r.shared)
  return rated.reduce<(typeof rated)[number] | null>((a, b) => !a || b.shared > a.shared ? b : a, null)?.v ?? null
}

/** What the user changed by hand. `edited` holds the layers that the user made or changed, so a change of the assistant does not count. */
export function editsBetween(before: Cutting, after: Cutting, edited: ReadonlySet<string>, look: (media_id: string, at_us: number) => Look | null): Observation[] {
  const out: Observation[] = []
  const was = clipsOf(before)
  const now = clipsOf(after)
  const old = new Map(was.map(l => [l.id, l]))
  const shared = now.filter(l => old.has(l.id))
  const steps = shared.filter(l => edited.has(l.id)).map(l => Math.log(lengthOf(old.get(l.id)!) / lengthOf(l))).filter(v => Math.abs(v) > SAME)
  const pace = limited(steps.reduce((a, b) => a + b, 0) / STEP / Math.max(1, shared.length))
  if (pace) out.push({ topic: 'pace', value: pace })

  const [first] = was
  const [opening] = now
  if (first && opening && opening.id !== first.id && edited.has(opening.id)) {
    const at = (l: Layer) => { const p = l.params as { media: string; src_in_us?: number }; return look(p.media, (p.src_in_us ?? 0) + lengthOf(l) / 2) }
    const [a, b] = [at(first), at(opening)]
    if (a && b && a.people !== b.people) out.push({ topic: 'opening_people', value: b.people ? 1 : -1 })
    if (a && b && a.motion !== null && b.motion !== null && Math.abs(b.motion - a.motion) > OTHER_MOTION) out.push({ topic: 'opening_motion', value: b.motion > a.motion ? 1 : -1 })
  }

  const music = layersOf(after).find(l => isMusic(l) && edited.has(l.id))
  const level = levelOf(music)
  const level_before = levelOf(layersOf(before).find(l => l.id === music?.id))
  if (level !== null && level_before !== null && Math.abs(level - level_before) >= SAME_DB) out.push({ topic: 'music', value: limited((level - level_before) / DB_PER_STEP) })

  if (!captionsOf(before).length && captionsOf(after).some(l => edited.has(l.id))) out.push({ topic: 'captions', value: 1 })
  return out
}
