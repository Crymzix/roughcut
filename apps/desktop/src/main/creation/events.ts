import type { Requirement } from './coverage'
import { viewOf, type EditorialMoment } from './moments'

export interface FootageEvent {
  index: number
  /** From the content of its first file, so it stays the same when more footage arrives later in time. */
  id: string
  moments: EditorialMoment[]
  dated: boolean
  /** The app has a reason to call these files one event. Without it, the group is only one file in the order of the names. */
  firm: boolean
}
/** `scenes` gives each file a number, and files with the same kind of picture have the same number. It is empty without a picture model. */
export interface Grouping { events: FootageEvent[]; dated: boolean; scenes: Map<string, number> }

const SHORTEST_BREAK_MS = 20 * 60_000
const DATED_SHARE = 0.7
const MOST_EVENTS = 12
/** Measured on 50 licensed clips of six subjects: this limit gives 0.82 of the pairs right and finds 0.83 of them. */
const SAME_SCENE = 0.7
const VIEWS_SHARE = 0.7
const names = new Intl.Collator('en', { numeric: true })

/** Joins the two most similar groups again and again, until no two groups are similar enough. */
export function scenesOf(moments: readonly EditorialMoment[]): Map<string, number> {
  const files = [...new Set(moments.map(m => m.media_id))]
  const views = files.map(id => viewOf(moments.filter(m => m.media_id === id).flatMap(m => m.view ? [{ vector: m.view }] : [])))
  const known = files.flatMap((id, i) => views[i] ? [{ id, view: views[i] }] : [])
  if (known.length < 2 || known.length < VIEWS_SHARE * files.length) return new Map()
  const like = known.map(a => known.map(b => a.view.reduce((n, v, i) => n + v * b.view[i]!, 0)))
  const groups = known.map((_, i) => [i])
  const open = new Set(groups.keys())
  for (;;) {
    let best = SAME_SCENE
    let pair: [number, number] | null = null
    for (const a of open) for (const b of open) if (a < b && like[a]![b]! > best) { best = like[a]![b]!; pair = [a, b] }
    if (!pair) break
    const [a, b] = pair
    const [na, nb] = [groups[a]!.length, groups[b]!.length]
    for (const c of open) if (c !== a && c !== b) like[a]![c] = like[c]![a] = (like[a]![c]! * na + like[b]![c]! * nb) / (na + nb)
    groups[a]!.push(...groups[b]!)
    open.delete(b)
  }
  return new Map([...open].flatMap((g, n) => groups[g]!.map(i => [known[i]!.id, n] as const)))
}

/** Two activities in one period of time are two events, when each of them has more than one file. */
function splitByScene(ids: readonly string[], scenes: ReadonlyMap<string, number>): string[][] {
  const groups = new Map<number, string[]>()
  for (const id of ids) { const s = scenes.get(id); if (s !== undefined) groups.set(s, [...groups.get(s) ?? [], id]) }
  const firm = [...groups.values()].filter(g => g.length > 1)
  if (firm.length < 2) return [[...ids]]
  const parts = firm.map(g => [...g])
  const middle = (g: readonly string[]) => ids.indexOf(g[Math.floor(g.length / 2)]!)
  for (const id of ids) if (!firm.some(g => g.includes(id))) {
    const near = parts.reduce((a, b) => Math.abs(middle(b) - ids.indexOf(id)) < Math.abs(middle(a) - ids.indexOf(id)) ? b : a)
    near.push(id)
  }
  return parts.map(p => p.sort((a, b) => ids.indexOf(a) - ids.indexOf(b))).sort((a, b) => middle(a) - middle(b))
}

/** Groups footage into events by capture time and by picture. Without both, each file is its own group in the order of the names. */
export function eventsOf(moments: readonly EditorialMoment[], before: readonly Requirement[] = []): Grouping {
  const files = [...new Map(moments.map(m => [m.media_id, m])).values()]
  const dated = files.length > 0 && files.filter(f => f.captured_ms !== null).length >= DATED_SHARE * files.length
  const scenes = scenesOf(moments)
  const byName = [...files].sort((a, b) => names.compare(a.label, b.label))
  const time = new Map<string, number>()
  if (dated) {
    let last = files.reduce((n, f) => Math.min(n, f.captured_ms ?? Infinity), Infinity)
    for (const f of byName) { last = f.captured_ms ?? last; time.set(f.media_id, last) }
  } else byName.forEach((f, i) => time.set(f.media_id, i))
  const order = [...files].sort((a, b) => time.get(a.media_id)! - time.get(b.media_id)! || names.compare(a.label, b.label))
  const gaps = order.slice(1).map((f, i) => time.get(f.media_id)! - time.get(order[i]!.media_id)!)
  const typical = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0
  let limit = dated ? Math.max(SHORTEST_BREAK_MS, 4 * typical) : 0
  if (dated && gaps.filter(g => g > limit).length >= MOST_EVENTS) limit = [...gaps].sort((a, b) => b - a)[MOST_EVENTS - 1]!
  let groups: string[][] = []
  if (!dated && scenes.size) {
    const at = new Map<number, string[]>()
    order.forEach((f, i) => { const s = scenes.get(f.media_id) ?? -1 - i; at.set(s, [...at.get(s) ?? [], f.media_id]) })
    groups = [...at.values()]
  } else {
    order.forEach((f, i) => { if (i === 0 || gaps[i - 1]! > limit || !dated) groups.push([f.media_id]); else groups.at(-1)!.push(f.media_id) })
    if (dated && scenes.size) {
      const parts = groups.flatMap(g => splitByScene(g, scenes))
      if (parts.length <= MOST_EVENTS) groups = parts
    }
  }
  const taken = new Set<string>()
  const events = groups.map((ids, index): FootageEvent => {
    const inside = ids.map(id => files.find(f => f.media_id === id)!)
    const shared = (r: Requirement) => new Set(r.sources.map(s => s.hash).filter(h => inside.some(f => f.hash === h))).size
    const known = before.filter(r => !taken.has(r.event) && shared(r) > 0).sort((a, b) => shared(b) - shared(a))[0]
    const id = known?.event ?? (inside[0]!.hash.slice(0, 16) || ids[0]!)
    taken.add(id)
    return { index, dated, firm: dated || ids.length > 1, id, moments: ids.flatMap(id => moments.filter(m => m.media_id === id).sort((a, b) => a.room.start_us - b.room.start_us)) }
  })
  return { events, dated, scenes }
}
