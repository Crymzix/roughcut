import { alike } from '../library/similar'
import type { Grouping } from './events'
import { frameToUs, shareFrames, usToFrames, wholeFrames, type LengthLimits } from './frames'
import { bestStart, overlapUs, type EditorialMoment } from './moments'
import { wantedFor } from './pacing'
import type { ProjectProfile } from './profile'
import { JUMP_VIEW, type Sequence, type Shot } from './sequence'
import { worthOf } from './story'

/** One sentence of the user and its voice. */
export interface ToldLine { text: string; media_id?: string | undefined; length_us?: number | undefined }
/** How well a part of a file fits a sentence, next to the other parts. 0 is usual. */
export interface Nearness { media_id: string; start_us: number; end_us: number; near: number }
export interface ToldStep { start_us: number; end_us: number; voice: { media_id: string; start_us: number; length_us: number } | null; text: string }
export interface Told { sequence: Sequence; steps: ToldStep[] }

const READ_CHARS_PER_S = 15
const VOICE_LEAD_US = 400_000
/** After the words, the viewer hears the place. */
const AFTER_WORDS_US = 1_800_000
const SHORTEST_STEP_US = 4_000_000
const LONGEST_SHOT_US = 5_000_000
const SHORTEST_SHOT_US = 900_000
const MOST_SHOTS = 6
const WORTH = 0.8
const TALKS_COST = 0.3
const SAME_FILE_COST = 0.35
/** Parts of one file that are so near show the same place again. It is more than FAR_BELOW, so such a shot comes only when the step needs its time. */
const SAME_PLACE_US = 30_000_000
const SAME_PLACE_COST = 1.4
/** An order against the time needs a clearly better match, because most stories follow the day. */
const OUT_OF_TIME = 1.35
const FAR_BELOW = 1.2
/** For a step without enough pictures for its words. It is more than any match can win. */
const EMPTY_COST = 20
const WORDS_IN_US = 200_000

export const spokenUs = (line: ToldLine): number => line.length_us ?? Math.round(1e6 * line.text.length / READ_CHARS_PER_S)
const leastUs = (line: ToldLine) => (line.media_id ? VOICE_LEAD_US : 0) + spokenUs(line)

/** A caption of this length fits one line of a square video. */
const LINE_CHARS = 32
/** The words of a step for the screen, in short lines that share its time. */
export function wordsOf({ text, start_us, end_us }: Pick<ToldStep, 'text' | 'start_us' | 'end_us'>): Array<{ start_us: number; end_us: number; text: string }> {
  const lines: string[] = []
  const even = text.length / Math.ceil(text.length / LINE_CHARS)
  let past = 0
  for (const word of text.split(/(?<=\s)/)) {
    const line = lines.at(-1)
    if (line !== undefined && (line + word).trimEnd().length <= LINE_CHARS && past + word.length / 2 <= even * lines.length) lines[lines.length - 1] += word
    else lines.push(word)
    past += word.length
  }
  const [from, stop] = [start_us + WORDS_IN_US, end_us - WORDS_IN_US]
  const all = lines.reduce((n, l) => n + l.length, 0)
  let read = 0
  return lines.map(l => {
    const at = from + (stop - from) * read / all
    read += l.length
    return { start_us: Math.round(at), end_us: Math.round(from + (stop - from) * read / all), text: l.trim() }
  })
}

type Scored = { m: EditorialMoment; value: number }

/** The best different shots of a list for one step, as far as they are needed to fill it. */
function pick(list: readonly Scored[], shots: number, need_us: number): Scored[] {
  const out: Scored[] = []
  const left = [...list]
  let room = 0
  const jumps = (a: EditorialMoment, b: EditorialMoment) => alike(a.print, b.print) || (!!a.view && !!b.view && a.view.reduce((n, v, i) => n + v * b.view![i]!, 0) >= JUMP_VIEW)
  const samePlace = (a: EditorialMoment, b: EditorialMoment) => a.media_id === b.media_id && Math.max(a.room.start_us, b.room.start_us) - Math.min(a.room.end_us, b.room.end_us) < SAME_PLACE_US
  while (left.length && (out.length < shots || room < need_us) && out.length < MOST_SHOTS) {
    const cost = (s: Scored) => s.value - SAME_FILE_COST * out.filter(o => o.m.media_id === s.m.media_id).length - (out.some(o => jumps(o.m, s.m)) ? 2 : out.some(o => samePlace(o.m, s.m)) ? SAME_PLACE_COST : 0)
    const best = left.reduce((a, b) => cost(b) > cost(a) ? b : a)
    if (out.length && room >= need_us && cost(best) < out[0]!.value - FAR_BELOW) break
    left.splice(left.indexOf(best), 1)
    out.push(best)
    room += roomOf(best.m)
  }
  return out
}
const roomOf = (m: EditorialMoment) => Math.min(LONGEST_SHOT_US, m.still ? LONGEST_SHOT_US : m.room.end_us - m.room.start_us)
const sum = (list: readonly Scored[]) => list.reduce((n, s) => n + s.value, 0)

/**
 * Makes the video follow the sentences of the user. In dated footage, the shots of a later sentence come later in the day.
 * `near` has one list for each line. Null when the footage cannot fill the sentences.
 */
export function tell(lines: readonly ToldLine[], near: ReadonlyArray<readonly Nearness[]>, { moments, events, dated }: Pick<Grouping, 'events' | 'dated'> & { moments: readonly EditorialMoment[] }, profile: ProjectProfile, exact: boolean, avoid: ReadonlySet<string> = new Set()): Told | null {
  const { fps } = profile
  const inTime = events.flatMap(e => e.moments).filter(m => m.usable && moments.includes(m) && (m.still || m.room.end_us - m.room.start_us >= SHORTEST_SHOT_US))
  if (!inTime.length || !lines.length) return null
  const steps = lines.map(l => Math.max(SHORTEST_STEP_US, leastUs(l) + AFTER_WORDS_US))
  const usual = profile.shot_us
  const shots = steps.map(us => Math.max(1, Math.min(MOST_SHOTS, Math.round(us / usual))))
  const scored = lines.map((_, i) => inTime.map((m): Scored => {
    const fits = near[i]!.filter(n => n.media_id === m.media_id && (m.still || overlapUs(n, m.room) > 0)).reduce((a, n) => Math.max(a, n.near), -3)
    return { m, value: fits + WORTH * worthOf(m) - (m.speech.length && lines[i]!.media_id ? TALKS_COST : 0) - (avoid.has(m.id) ? 1.5 : 0) }
  }))

  const anywhere = (): Scored[][] => {
    const used = new Set<EditorialMoment>()
    return scored.map((list, i) => { const found = pick(list.filter(s => !used.has(s.m)), shots[i]!, steps[i]!); for (const s of found) used.add(s.m); return found })
  }
  const inOrder = (): Scored[][] | null => {
    const n = inTime.length
    let best = Array.from({ length: n + 1 }, () => ({ value: 0, cuts: [] as number[] }))
    for (let i = 0; i < lines.length; i++) {
      const next = Array.from({ length: n + 1 }, () => ({ value: -Infinity, cuts: [] as number[] }))
      for (let from = 0; from < n; from++) {
        const before = best[from]!
        if (before.value === -Infinity) continue
        // The window grows one shot at a time, so only the best few of it stay in the list.
        const top: number[] = []
        let room = 0
        for (let to = from + 1; to <= n; to++) {
          top.push(scored[i]![to - 1]!.value)
          top.sort((a, b) => b - a)
          if (top.length > shots[i]!) top.pop()
          room += roomOf(inTime[to - 1]!)
          const value = before.value + top.reduce((a, b) => a + b, 0) - (shots[i]! - top.length) * 2 - EMPTY_COST * Math.max(0, 1 - room / steps[i]!)
          if (value > next[to]!.value) next[to] = { value, cuts: [...before.cuts, from, to] }
        }
      }
      best = next.map((x, j) => ({ ...x, j })).map((x, j, all) => all.slice(0, j + 1).reduce((a, b) => b.value > a.value ? b : a, x))
    }
    const { value, cuts } = best[n]!
    return value === -Infinity ? null : lines.map((_, i) => pick(scored[i]!.slice(cuts[2 * i]!, cuts[2 * i + 1]!), shots[i]!, steps[i]!))
  }
  const free = anywhere()
  const ordered = dated ? inOrder() : null
  const total = (list: Scored[][]) => list.reduce((n, l) => n + sum(l) / Math.max(1, l.length), 0)
  const chosen = ordered?.every(l => l.length) && !(total(free) > 0 && total(free) > OUT_OF_TIME * total(ordered) && total(free) - total(ordered) > lines.length / 2) ? ordered : free
  if (chosen.some(l => !l.length)) return null

  const place = new Map(inTime.map((m, i) => [m, i]))
  const groups = chosen.map(l => l.map(s => s.m).sort((a, b) => dated ? place.get(a)! - place.get(b)! : 0))
  const asked = exact ? Math.max(profile.target_us, lines.reduce((n, l) => n + leastUs(l), 0)) : steps.reduce((a, b) => a + b, 0)
  const base = lines.map(leastUs)
  const spare = Math.max(0, asked - base.reduce((a, b) => a + b, 0))
  const spares = steps.map((us, i) => us - base[i]!)
  const allSpare = spares.reduce((a, b) => a + b, 0) || 1

  const out: Shot[] = []
  const told: ToldStep[] = []
  let at = 0
  for (const [i, list] of groups.entries()) {
    const limits = list.map((m, k): LengthLimits => {
      const max = Math.max(1, wholeFrames(m.still ? LONGEST_SHOT_US : m.room.end_us - m.room.start_us, fps))
      return { max, min: Math.min(max, usToFrames(SHORTEST_SHOT_US, fps)), want: usToFrames(wantedFor(m, usual, { role: i === groups.length - 1 && k === list.length - 1 ? 'closing' : 'build' }).length_us, fps) }
    })
    const lengths = shareFrames(limits, usToFrames(base[i]! + spare * spares[i]! / allSpare, fps))
    const start_us = frameToUs(at, fps)
    list.forEach((moment, k) => {
      out.push({ moment, frames: lengths[k]!, src_in_us: bestStart(moment, frameToUs(lengths[k]!, fps)), keep: null, role: !out.length ? 'opening' : i === groups.length - 1 && k === list.length - 1 ? 'closing' : 'build' })
      at += lengths[k]!
    })
    const line = lines[i]!
    told.push({ start_us, end_us: frameToUs(at, fps), text: line.text, voice: line.media_id && line.length_us ? { media_id: line.media_id, start_us: start_us + VOICE_LEAD_US, length_us: line.length_us } : null })
  }
  // A voice that is longer than its shots goes on into the next step, and it never talks over the next voice.
  let free_us = 0
  for (const s of told) if (s.voice) { s.voice.start_us = Math.max(s.voice.start_us, free_us); free_us = s.voice.start_us + s.voice.length_us + VOICE_LEAD_US }
  if (free_us - VOICE_LEAD_US > frameToUs(at, fps)) return null
  const shown = new Set(out.map(s => events.find(e => e.moments.includes(s.moment))?.index))
  return { steps: told, sequence: {
    shots: out, frames: at, target: exact ? usToFrames(profile.target_us, fps) : at, missing_events: [], value: 0,
    coverage: events.map(e => ({ event: e.index, need: !e.moments.some(m => m.usable) ? 'unavailable' : shown.has(e.index) ? 'required' : 'excluded' })),
  } }
}
