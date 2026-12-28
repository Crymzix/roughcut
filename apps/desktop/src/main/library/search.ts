import { LIBRARY_SEARCH_LIMIT, type LibraryMoment, type LibraryQuery, type LibrarySearchResult } from '../../shared/library'
import type { MediaItem } from '../state/model'
import type { LibraryStore, StoredSegment } from './store'
import { alike, vectorOf } from './similar'
import type { Vision } from './vision'

const STOP_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'clip', 'clips', 'find', 'for', 'from', 'in', 'me', 'my', 'of', 'on', 'or', 'shot', 'shots', 'show', 'some', 'the', 'to', 'video', 'videos', 'with'])
const LOWEST_USABLE_SCORE = -0.3
/** Word distances above this are unrelated: `sea` to `ocean` is 0.93, `sunset` to `sky` is 0.99. */
const RELATED_DISTANCE = 0.935
/** Each result is compared with the ones before it, so a request for all moments must not compare all pairs. */
const MOST_COMPARED = 400

export const queryTerms = (text: string): string[] =>
  [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter(word => !STOP_WORDS.has(word)).slice(0, 12)

export function isUsable(s: Pick<StoredSegment, 'flags' | 'quality' | 'utility'>): boolean {
  return !s.utility && !s.flags.includes('black') && (s.quality === null || s.quality >= LOWEST_USABLE_SCORE)
}

const words = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u)

export async function searchLibrary(
  store: LibraryStore, vision: Vision, items: ReadonlyMap<string, MediaItem>, query: LibraryQuery, limit = LIBRARY_SEARCH_LIMIT,
): Promise<LibrarySearchResult> {
  const terms = queryTerms(query.text)
  const found = store.segments([...items.keys()])
  const vocabulary = [...new Set(found.flatMap(s => s.tags.map(t => t.name)))].sort()
  const related = terms.length && vocabulary.length && vision.available()
    ? await vision.related(terms, vocabulary).catch(() => ({})) as Awaited<ReturnType<Vision['related']>>
    : {}
  const perTerm = terms.map(term => ({
    term,
    tagged: store.matches('tags', term),
    written: store.matches('words', term),
    near: new Map((related[term] ?? []).filter(r => r.distance <= RELATED_DISTANCE).map(r => [r.label, r.distance])),
  }))

  const moments: Array<LibraryMoment & { vector: Int8Array | null }> = []
  for (const s of found) {
    const item = items.get(s.hash)!
    const { width = 0, height = 0 } = item.metadata.video ?? {}
    if (query.orientation !== 'any' && (!width || !height || (height > width) !== (query.orientation === 'portrait'))) continue
    if (query.usable_only && !isUsable(s)) continue
    const label = item.label ?? item.path_abs.split(/[\\/]/).at(-1) ?? ''
    const matched = new Set<string>()
    let relevance = 0
    let hits = 0
    for (const { term, tagged, written, near } of perTerm) {
      let best = 0
      const offer = (value: number, why: string) => { if (value > 0) matched.add(why); best = Math.max(best, value) }
      if (tagged.has(s.id)) for (const tag of s.tags) {
        if (words(tag.name).some(w => w.startsWith(term.slice(0, Math.max(3, term.length - 2))))) offer(1 + tag.confidence, tag.name)
      }
      if (tagged.has(s.id) && best === 0) best = 1
      if (written.has(s.id)) offer(1.2, `“${term}”`)
      if (words(label).includes(term)) offer(1.1, label)
      if (best === 0) for (const tag of s.tags) {
        const distance = near.get(tag.name)
        if (distance !== undefined) offer(0.5 * tag.confidence * (1.5 - distance), tag.name)
      }
      if (best > 0) hits++
      relevance += best
    }
    if (terms.length && hits === 0) continue
    moments.push({
      media_id: item.id, label, kind: item.kind === 'Image' ? 'Image' : 'Video',
      src_start_us: s.start_us, src_end_us: s.end_us, src_keyframe_us: s.keyframe_us,
      tags: s.tags.map(t => t.name), text: s.text, faces: s.faces, quality: s.quality, flags: s.flags,
      score: hits * 10 + relevance + (s.quality ?? 0) * 0.3, matched: [...matched], similar_to: null, vector: vectorOf(s.print),
    })
  }
  moments.sort((a, b) => b.score - a.score)
  const shown: LibraryMoment[] = []
  const leaders: typeof moments = []
  let hidden = 0
  for (const { vector, ...moment } of moments) {
    if (shown.length >= limit) break
    const leader = vector && leaders.length < MOST_COMPARED ? leaders.find(l => alike(l.vector, vector)) : undefined
    if (leader && query.hide_similar) { hidden++; continue }
    if (leader) moment.similar_to = `${leader.media_id}:${leader.src_start_us}`
    else leaders.push({ ...moment, vector })
    shown.push(moment)
  }
  return { total: moments.length - hidden, hidden_similar: hidden, moments: shown }
}
