import type { Span } from '../library/library'
import type { EditorialMoment } from './moments'

/** Real background sound for a shot that has none. It comes from footage of the same event or scene, and never holds words. */
export interface SoundBed { media_id: string; src_in_us: number; length_us: number; gain_db: number; fade_in: boolean; fade_out: boolean }
export interface BedShot { moment: EditorialMoment; src_in_us: number; length_us: number; keep?: string | null }

export const HEARD_DB = -50
const BED_LEVEL_DB = -26
const SHORTEST_BED_US = 800_000
const NEXT_TO_WORDS_US = 150_000

export const heard = (m: Pick<EditorialMoment, 'loud_db'>): boolean => m.loud_db !== null && m.loud_db > HEARD_DB

function without(from: Span, taken: readonly Span[]): Span[] {
  return taken.reduce<Span[]>((free, t) => free.flatMap(f => t.end_us <= f.start_us || t.start_us >= f.end_us ? [f] : [{ start_us: f.start_us, end_us: t.start_us }, { start_us: t.end_us, end_us: f.end_us }]), [from])
    .filter(f => f.end_us - f.start_us >= SHORTEST_BED_US)
}

/** One sound for each silent shot, by its place in the video. Each part of a file plays one time. */
export function bedsFor(shots: readonly BedShot[], moments: readonly EditorialMoment[], related: (a: EditorialMoment, b: EditorialMoment) => boolean): Map<number, SoundBed> {
  const beds = new Map<number, SoundBed>()
  const used = shots.map(s => ({ media: s.moment.media_id, start_us: s.src_in_us, end_us: s.src_in_us + s.length_us }))
  const free = moments.filter(m => !m.still && heard(m)).map(moment => ({
    moment, parts: without(moment.room, [...used.filter(u => u.media === moment.media_id), ...moment.speech.map(p => ({ start_us: p.start_us - NEXT_TO_WORDS_US, end_us: p.end_us + NEXT_TO_WORDS_US }))]),
  }))
  const away = (m: EditorialMoment, at: number) => Math.min(shots.length, ...shots.flatMap((s, i) => s.moment.media_id === m.media_id ? [Math.abs(i - at)] : []))
  let ended = -1
  let last: { source: (typeof free)[number]; part: Span; shot: number } | null = null
  shots.forEach((shot, i) => {
    if (shot.keep || heard(shot.moment)) return
    const goesOn: boolean = !!last && last.shot === i - 1 && related(last.source.moment, shot.moment) && last.part.end_us - last.part.start_us >= shot.length_us
    if (!goesOn) {
      const choices = free.filter(f => related(f.moment, shot.moment)).flatMap(source => source.parts.map(part => ({ source, part })))
      const long = (c: { part: Span }) => Math.min(shot.length_us, c.part.end_us - c.part.start_us)
      const best = choices.sort((a, b) => long(b) - long(a) || away(a.source.moment, i) - away(b.source.moment, i) || b.part.end_us - b.part.start_us - (a.part.end_us - a.part.start_us))[0]
      const before = last && beds.get(last.shot)
      if (before) before.fade_out = true
      last = best ? { ...best, shot: i } : null
    }
    if (!last) return
    const { source, part } = last
    const length_us = Math.min(shot.length_us, part.end_us - part.start_us)
    beds.set(i, { media_id: source.moment.media_id, src_in_us: part.start_us, length_us, fade_in: !goesOn, fade_out: false, gain_db: Math.round(Math.max(-12, Math.min(9, BED_LEVEL_DB - source.moment.loud_db!)) * 10) / 10 })
    part.start_us += length_us
    if (part.end_us - part.start_us < SHORTEST_BED_US) source.parts.splice(source.parts.indexOf(part), 1)
    last.shot = ended = i
  })
  const end = beds.get(ended)
  if (end) end.fade_out = true
  return beds
}

/** The share of the video without a sound, before the app makes it. */
export function silentShare(shots: readonly BedShot[], beds: ReadonlyMap<number, SoundBed>): number {
  const all = shots.reduce((n, s) => n + s.length_us, 0)
  return all ? shots.reduce((n, s, i) => n + (heard(s.moment) ? 0 : s.length_us - (beds.get(i)?.length_us ?? 0)), 0) / all : 0
}
