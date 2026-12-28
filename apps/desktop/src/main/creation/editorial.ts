import type { EditorialFinding, EditorialSeverity } from '../../shared/creation'
import { overlapUs, type EditorialMoment } from './moments'
import type { Placed } from './placed'
import { likeness } from './sequence'

export interface OnTimeline extends Placed { id: string; t_start_us: number }

const COST: Record<EditorialSeverity, number> = { critical: 8, high: 4, medium: 2, low: 1 }
const PAN = 0.006
const RUN = 4
const SHORTEST_ENDING_US = 1_200_000
const WEAK = 0.35
const KEEPS_SUBJECT = 0.9
const VIEW = 0.93

const cutsPhrase = (m: EditorialMoment, at: number) => m.speech.some(p => at > p.start_us + 120_000 && at < p.end_us - 120_000)

/**
 * What the structure of the edit says about the story. The app measures these facts, so they are findings and not a grade.
 * `kept` gives the share of the time that the subject stays in the picture, for the clips where the app knows it.
 */
export function findingsOf(shots: readonly OnTimeline[], { missing, scenes, kept }: { missing: number; scenes: ReadonlyMap<string, number>; kept: ReadonlyMap<string, number> }): EditorialFinding[] {
  const out: EditorialFinding[] = []
  const add = (code: EditorialFinding['code'], severity: EditorialSeverity, from: OnTimeline, value = 0, to = from) =>
    out.push({ code, severity, start_us: from.t_start_us, end_us: to.t_start_us + to.length_us, layer_ids: from === to ? [from.id] : [from.id, to.id], value })
  if (!shots.length) return out
  const same = likeness()
  if (missing) add('missing_event', 'high', shots[0]!, missing, shots.at(-1)!)
  shots.forEach((s, i) => {
    const m = s.moment
    const end = s.src_in_us + s.length_us
    const lost = m.actions.find(a => a.end_us - a.start_us <= s.length_us && a.peak_us > s.src_in_us && ((a.start_us + 125_000 < s.src_in_us && s.src_in_us < a.peak_us) || (end > a.start_us && end < a.end_us - 125_000 && end < a.peak_us + 250_000)))
    if (lost) add('cut_action', 'medium', s)
    if (!m.still && (cutsPhrase(m, s.src_in_us) || cutsPhrase(m, end)) && m.speech.some(p => overlapUs(p, { start_us: s.src_in_us, end_us: end }) > 300_000)) add('cut_speech', 'medium', s)
    const keeps = kept.get(s.id)
    if (keeps !== undefined && keeps < KEEPS_SUBJECT) add('lost_subject', keeps < 0.6 ? 'high' : 'medium', s, Math.round(keeps * 100))
    const next = shots[i + 1]
    if (!next) return
    const close = m.view && next.moment.view ? m.view.reduce((n, v, k) => n + v * next.moment.view![k]!, 0) > VIEW : same(m, next.moment)
    if (m.media_id === next.moment.media_id && close && Math.abs(next.src_in_us - end) > 40_000) add('jump_cut', 'medium', s, 0, next)
    if (m.pan !== null && next.moment.pan !== null && m.pan * next.moment.pan < 0 && Math.min(Math.abs(m.pan), Math.abs(next.moment.pan)) > PAN) add('opposing_pans', 'low', s, 0, next)
  })
  const kinds = new Set(shots.map(s => scenes.get(s.moment.media_id)).filter(n => n !== undefined))
  if (kinds.size >= 3) {
    for (let i = 0; i < shots.length;) {
      const scene = scenes.get(shots[i]!.moment.media_id)
      let j = i + 1
      while (j < shots.length && scene !== undefined && scenes.get(shots[j]!.moment.media_id) === scene) j++
      if (j - i >= RUN && j - i <= shots.length / 2) add('same_scene', 'low', shots[i]!, j - i, shots[j - 1]!)
      i = j
    }
  }
  const last = shots.at(-1)!
  if (shots.length > 2 && (last.length_us < SHORTEST_ENDING_US || (last.moment.scores.closing ?? 1) < WEAK)) add('weak_ending', 'medium', last)
  if (shots.length > 2 && (shots[0]!.moment.scores.hook ?? 1) < WEAK) add('weak_opening', 'medium', shots[0]!)
  return out.sort((a, b) => COST[b.severity] - COST[a.severity] || a.start_us - b.start_us)
}

/** For the comparison of two versions of one video. It is not a grade for the user. */
export const burdenOf = (findings: readonly EditorialFinding[]): number => findings.reduce((n, f) => n + COST[f.severity], 0)
