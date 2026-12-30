import { LIBRARY_SEARCH_LIMIT, type FoundBy, type LibraryMoment, type LibraryQuery, type LibrarySearchResult } from '../../shared/library'
import type { MediaItem } from '../state/model'
import type { LibraryAi } from '../ai/local-models'
import { NO_SPEECH, type Phrase, type Speech } from '../ai/speech'
import type { DescriptionBody, MeaningBody, PicturesBody } from './layers'
import { alike, vectorOf } from './similar'
import type { LayerRow, LibraryStore, PartNote } from './store'
import { isUsable } from './usable'
import type { Vision } from './vision'

const STOP_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'clip', 'clips', 'find', 'for', 'from', 'in', 'me', 'my', 'of', 'on', 'or', 'shot', 'shots', 'show', 'some', 'the', 'to', 'video', 'videos', 'with'])
/** Word distances above this are unrelated: `sea` to `ocean` is 0.93, `sunset` to `sky` is 0.99. */
const RELATED_DISTANCE = 0.935
/** Each result is compared with the ones before it, so a request for all moments must not compare all pairs. */
const MOST_COMPARED = 400
/** Below `from` a vector match is chance, and `full` is a sure match. See docs/model-benchmarks.md. */
const PICTURE_MATCH = { from: 0.085, full: 0.135 }
const MEANING_MATCH = { from: 0.82, full: 0.85 }
const MOST_QUERIES = 100
const QUOTE = 240
/** A shared word helps, but the models know the meaning better. */
const NAMED_SHARE = 0.3

export const queryTerms = (text: string): string[] =>
  [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter(word => !STOP_WORDS.has(word)).slice(0, 12)

const words = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u)

const dot = (a: Float32Array, b: Float32Array, at: number): number => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[at + i]!
  return sum
}
const strength = (value: number, { from, full }: { from: number; full: number }) => value <= from ? 0 : Math.min(1.5, (value - from) / (full - from))
const rowsOf = (vectors: Float32Array | null, count: number) => vectors && count ? { vectors, size: vectors.length / count } : null
const overlaps = (a: { start_us: number; end_us: number }, b: { start_us: number; end_us: number }) => a.start_us < b.end_us && a.end_us > b.start_us

interface FileLayers { notes: PartNote[]; speech: Speech; description: DescriptionBody | null; pictures: (PicturesBody & { by: string; table: ReturnType<typeof rowsOf> }) | null; meaning: (MeaningBody & { by: string; table: ReturnType<typeof rowsOf> }) | null }

export class Searcher {
  private readonly files = new Map<string, FileLayers>()
  private readonly queries = new Map<string, Float32Array | null>()

  constructor(private readonly store: LibraryStore, private readonly vision: Vision, private readonly ai: LibraryAi) {}

  /** A file has new results. */
  forget(hash: string): void { this.files.delete(hash) }

  private load(hashes: readonly string[]): void {
    const missing = hashes.filter(h => !this.files.has(h))
    if (!missing.length) return
    const rows = new Map<string, LayerRow[]>(missing.map(h => [h, []]))
    for (const row of this.store.layers(missing)) rows.get(row.hash)!.push(row)
    const notes = this.store.notes(missing)
    for (const [hash, found] of rows) {
      const of = (layer: LayerRow['layer']) => found.find(r => r.layer === layer)
      const pictures = of('pictures')
      const meaning = of('meaning')
      const at = pictures?.body as PicturesBody | undefined
      const texts = meaning?.body as MeaningBody | undefined
      this.files.set(hash, {
        notes: notes.filter(n => n.hash === hash),
        speech: of('speech')?.body as Speech | undefined ?? NO_SPEECH,
        description: of('description')?.body as DescriptionBody | undefined ?? null,
        pictures: pictures && at ? { ...at, by: pictures.made_by, table: rowsOf(pictures.vectors, at.at.length) } : null,
        meaning: meaning && texts ? { ...texts, by: meaning.made_by, table: rowsOf(meaning.vectors, texts.of.length) } : null,
      })
    }
  }

  /** The query as a vector, or null when the model is not in use. A search with words still works then. */
  private async vector(kind: 'caption' | 'query', layer: 'pictures' | 'meaning', text: string): Promise<{ v: Float32Array; maker: string } | null> {
    const route = this.ai.route(layer)
    if (!route.ready || !text) return null
    const key = `${route.maker}\n${kind}\n${text}`
    let v = this.queries.get(key)
    if (v === undefined) {
      v = await this.ai.texts(kind, [text]).then(rows => rows[0] ?? null, (e: unknown) => { console.warn('[library] search model', e); return null })
      if (!v) return null
      if (this.queries.size >= MOST_QUERIES) this.queries.delete(this.queries.keys().next().value!)
      this.queries.set(key, v)
    }
    return v && { v, maker: route.maker }
  }

  /** How well each part of the footage fits one sentence, next to all the other parts. `seen` is false when nothing fits it. */
  async nearness(items: ReadonlyMap<string, MediaItem>, text: string): Promise<{ parts: Array<{ media_id: string; start_us: number; end_us: number; near: number }>; seen: boolean }> {
    const [seen, meant] = await Promise.all([this.vector('caption', 'pictures', text), this.vector('query', 'meaning', text)])
    this.load([...items.keys()])
    const terms = queryTerms(text)
    const raw = this.store.segments([...items.keys()]).map(s => {
      const item = items.get(s.hash)!
      const { pictures, meaning, description, notes } = this.files.get(s.hash)!
      const image = item.kind === 'Image'
      const best = (list: Array<number | null>) => list.reduce<number | null>((a, b) => b === null ? a : a === null ? b : Math.max(a, b), null)
      const picture = seen && pictures?.table && pictures.by.startsWith(seen.maker)
        ? best(pictures.at.map((time, i) => image || (time >= s.start_us && time < s.end_us) ? dot(seen.v, pictures.table!.vectors, i * pictures.table!.size) : null)) : null
      const sense = meant && meaning?.table && meaning.by.startsWith(meant.maker)
        ? best(meaning.of.map((part, i) => part.from === 'description' && (image || overlaps(part, s)) ? dot(meant.v, meaning.table!.vectors, i * meaning.table!.size) : null)) : null
      const shows = description?.moments.find(m => m.start_us === s.start_us && m.end_us === s.end_us)?.shows
      const about = words([shows?.text, shows?.setting, ...shows?.activities ?? [], ...shows?.objects ?? [], notes.find(n => n.start_us === s.start_us && n.end_us === s.end_us)?.note.text, ...s.tags.map(t => t.name)].join(' '))
      const named = terms.length ? terms.filter(t => t.length > 2 && about.some(w => w.startsWith(t.slice(0, Math.max(4, t.length - 2))))).length / terms.length : 0
      return { media_id: item.id, start_us: s.start_us, end_us: s.end_us, picture, sense, named }
    })
    const usual = (key: 'picture' | 'sense' | 'named') => {
      const v = raw.flatMap(r => r[key] === null ? [] : [r[key]])
      const mean = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)
      const spread = Math.sqrt(v.reduce((n, x) => n + (x - mean) ** 2, 0) / Math.max(1, v.length))
      return (x: number | null) => x === null || spread < 1e-6 ? null : (x - mean) / spread
    }
    const [asPicture, asSense, asNamed] = [usual('picture'), usual('sense'), usual('named')]
    return {
      parts: raw.map(({ picture, sense, named, ...r }) => {
        const [p, q] = [asPicture(picture), asSense(sense)]
        const known = [p, q].filter(x => x !== null)
        return { ...r, near: known.length ? known.reduce((a, b) => a + b, 0) / known.length + NAMED_SHARE * (asNamed(named) ?? 0) : asNamed(named) ?? 0 }
      }),
      seen: raw.some(r => (r.picture ?? 0) > PICTURE_MATCH.from || (r.sense ?? 0) > MEANING_MATCH.from || r.named > 0),
    }
  }

  async search(items: ReadonlyMap<string, MediaItem>, query: LibraryQuery, limit = LIBRARY_SEARCH_LIMIT): Promise<LibrarySearchResult> {
    const { store, vision } = this
    const text = query.text.trim()
    const terms = queryTerms(query.text)
    const found = store.segments([...items.keys()])
    const vocabulary = [...new Set(found.flatMap(s => s.tags.map(t => t.name)))].sort()
    const related = terms.length && vocabulary.length && vision.available()
      ? await vision.related(terms, vocabulary).catch(() => ({})) as Awaited<ReturnType<Vision['related']>>
      : {}
    const [seen, meant] = await Promise.all([this.vector('caption', 'pictures', text), this.vector('query', 'meaning', text)])
    this.load([...items.keys()])
    const perTerm = terms.map(term => ({
      term,
      tagged: store.matches('tags', term),
      written: store.matches('words', term),
      near: new Map((related[term] ?? []).filter(r => r.distance <= RELATED_DISTANCE).map(r => [r.label, r.distance])),
    }))

    const moments: Array<LibraryMoment & { vector: Int8Array | null }> = []
    for (const s of found) {
      const item = items.get(s.hash)!
      const layers = this.files.get(s.hash)!
      const image = item.kind === 'Image'
      const phrases = layers.speech.phrases.filter(p => overlaps(p, s))
      if (query.speech && query.speech !== 'any' && (phrases.length > 0) !== (query.speech === 'with')) continue
      const { width = 0, height = 0 } = item.metadata.video ?? {}
      if (query.orientation !== 'any' && (!width || !height || (height > width) !== (query.orientation === 'portrait'))) continue
      if (query.usable_only && !isUsable(s)) continue
      const label = item.label ?? item.path_abs.split(/[\\/]/).at(-1) ?? ''
      const shows = layers.description?.moments.find(m => m.start_us === s.start_us && m.end_us === s.end_us)?.shows ?? null
      const watched = layers.notes.find(n => n.start_us === s.start_us && n.end_us === s.end_us)?.note ?? null
      const described = words([...(watched ? [watched.text, watched.sound] : []), ...(shows ? [shows.text, shows.setting, ...shows.activities, ...shows.objects, ...shows.mood] : [])].join(' '))
      const matched = new Set<string>()
      const foundBy = new Set<FoundBy>()
      let quote: Phrase | undefined
      let relevance = 0
      let hits = 0
      for (const { term, tagged, written, near } of perTerm) {
        let best = 0
        const offer = (value: number, why: string | null, by: FoundBy) => { if (value > 0) { foundBy.add(by); if (why) matched.add(why) } best = Math.max(best, value) }
        const starts = (w: string) => w.startsWith(term.slice(0, Math.max(4, term.length - 2)))
        if (tagged.has(s.id)) for (const tag of s.tags) {
          if (words(tag.name).some(starts)) offer(1 + tag.confidence, tag.name, 'label')
        }
        if (tagged.has(s.id) && best === 0) best = 1
        if (written.has(s.id)) offer(1.2, `“${term}”`, 'text')
        if (words(label).includes(term)) offer(1.1, label, 'name')
        if (described.some(starts)) offer(1.2, null, 'description')
        const said = phrases.find(p => words(p.text).some(w => w === term || (term.length > 3 && starts(w))))
        if (said) { quote ??= said; offer(1.3, null, 'speech') }
        if (best === 0) for (const tag of s.tags) {
          const distance = near.get(tag.name)
          if (distance !== undefined) offer(0.5 * tag.confidence * (1.5 - distance), tag.name, 'label')
        }
        if (best > 0) hits++
        relevance += best
      }
      let picture = 0
      const { pictures, meaning } = layers
      if (seen && pictures?.table && pictures.by.startsWith(seen.maker)) {
        const { table, at } = pictures
        at.forEach((time, i) => { if (image || (time >= s.start_us && time < s.end_us)) picture = Math.max(picture, dot(seen.v, table.vectors, i * table.size)) })
        picture = strength(picture, PICTURE_MATCH)
        if (picture > 0) foundBy.add('picture')
      }
      let sense = 0
      if (meant && meaning?.table && meaning.by.startsWith(meant.maker)) {
        const { table, of } = meaning
        of.forEach((part, i) => {
          if (!image && !overlaps(part, s)) return
          const value = strength(dot(meant.v, table.vectors, i * table.size), MEANING_MATCH)
          if (value > 0 && value > sense && part.from === 'speech') quote ??= part
          sense = Math.max(sense, value)
        })
        if (sense > 0) foundBy.add('meaning')
      }
      if (text && hits === 0 && picture === 0 && sense === 0) continue
      const named = terms.length ? hits / terms.length : 0
      moments.push({
        media_id: item.id, label, kind: item.kind === 'Image' ? 'Image' : 'Video',
        src_start_us: s.start_us, src_end_us: s.end_us, src_keyframe_us: watched?.best_us ?? s.keyframe_us,
        tags: s.tags.map(t => t.name), text: s.text, faces: s.faces, quality: s.quality, flags: s.flags,
        score: 10 * Math.max(named, picture, sense) + 3 * (named + picture + sense) + relevance + (s.quality ?? 0) * 0.3,
        matched: [...matched], found_by: [...foundBy], similar_to: null,
        shows: shows && { text: shows.text, shot: shows.shot, opening: shows.opening, ending: shows.ending }, watched,
        says: (quote?.text ?? phrases.map(p => p.text).join(' ')).slice(0, QUOTE) || null, vector: vectorOf(s.print),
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
}
