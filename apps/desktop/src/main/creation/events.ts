import type { EditorialMoment } from './moments'

export interface FootageEvent {
  index: number
  /** From the content of its first file, so it stays the same when more footage arrives later in time. */
  id: string
  moments: EditorialMoment[]
  dated: boolean
  /** The app has a reason to call these files one event. Without it, the group is only one file in the order of the names. */
  firm: boolean
}

const SHORTEST_BREAK_MS = 20 * 60_000
const DATED_SHARE = 0.7
const MOST_EVENTS = 12
const names = new Intl.Collator('en', { numeric: true })

/** Groups footage into events by capture time. Without enough dates, each file is its own group in the order of the names. */
export function eventsOf(moments: readonly EditorialMoment[]): { events: FootageEvent[]; dated: boolean } {
  const files = [...new Map(moments.map(m => [m.media_id, m])).values()]
  const dated = files.length > 0 && files.filter(f => f.captured_ms !== null).length >= DATED_SHARE * files.length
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
  const groups: string[][] = []
  order.forEach((f, i) => { if (i === 0 || gaps[i - 1]! > limit || !dated) groups.push([f.media_id]); else groups.at(-1)!.push(f.media_id) })
  const events = groups.map((ids, index): FootageEvent => ({
    index, dated, firm: dated, id: files.find(f => f.media_id === ids[0])!.hash.slice(0, 16) || ids[0]!,
    moments: ids.flatMap(id => moments.filter(m => m.media_id === id).sort((a, b) => a.room.start_us - b.room.start_us)),
  }))
  return { events, dated }
}
