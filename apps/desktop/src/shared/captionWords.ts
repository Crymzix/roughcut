import { locateWords, type CaptionTiming } from './captionTiming'

interface Rgba { r: number; g: number; b: number; a: number }
/** How a caption shows its words while the voice speaks. */
export type WordMode = 'Highlight' | 'Reveal' | 'Single'
export const WORD_MODES: readonly WordMode[] = ['Highlight', 'Reveal', 'Single']
export interface WordStyle { version: 1; mode: WordMode; color: Rgba }
/** Layer.metadata entry, beside the word times: a build that does not know it still opens the project. */
export const WORD_STYLE_KEY = 'roughcut.caption_words'
export const WORD_COLOR: Rgba = { r: 255, g: 214, b: 10, a: 255 }

export interface WordSpan { start: number; end: number; at_us: number }
export interface CaptionWords { mode: WordMode; color: Rgba; spans: WordSpan[]; estimated: boolean }
/** What one moment shows. `lit` is the spoken word, `shown` the end of the text that is visible. */
export interface WordMarks { color: Rgba; lit: { start: number; end: number } | null; shown: number; cuts: number[] }

export function readWordStyle(value: unknown): WordStyle | null {
  const v = value as WordStyle | null | undefined
  if (!v || typeof v !== 'object' || v.version !== 1 || !WORD_MODES.includes(v.mode)) return null
  const c = v.color
  return c && [c.r, c.g, c.b, c.a].every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? { version: 1, mode: v.mode, color: { r: c.r, g: c.g, b: c.b, a: c.a } } : null
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** The words of a text. Punctuation goes with the word that it touches, and CJK text has no spaces. */
function wordsOf(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  let open: number | null = null
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    const last = out.at(-1)
    if (!segment.trim()) open = null
    else if (isWordLike) { out.push({ start: open ?? index, end: index + segment.length }); open = null }
    else if (last?.end === index) last.end += segment.length
    else open ??= index
  }
  return out
}

/** When each word of a caption starts. Without usable times, each word gets its share of the caption. */
export function wordSpans(text: string, length_us: number, timing: CaptionTiming | null): { spans: WordSpan[]; estimated: boolean } {
  const words = wordsOf(text)
  if (timing?.words.length && timing.duration_us === length_us && timing.provenance !== 'none') {
    const estimated = timing.provenance !== 'exact'
    const placed = timing.text === text ? locateWords(text, timing.words) : null
    // A speech model can cut a word into parts, so the word takes the time of its first part.
    if (placed) {
      let at_us = 0
      return { estimated, spans: words.map(w => { at_us = timing.words[placed.findIndex(p => p.end > w.start && p.start < w.end)]?.start_us ?? at_us; return { ...w, at_us } }) }
    }
    if (words.length === timing.words.length) return { estimated, spans: words.map((w, i) => ({ ...w, at_us: timing.words[i]!.start_us })) }
  }
  const all = words.reduce((n, w) => n + w.end - w.start, 0)
  let before = 0
  return { estimated: true, spans: words.map(w => { const at_us = Math.round(length_us * before / all); before += w.end - w.start; return { ...w, at_us } }) }
}

/** A word stays until the next one starts. The first word shows from the start of the caption, but it lights only when the voice says it. */
export function wordsAt(content: string, words: CaptionWords, t_us: number): { content: string; marks: WordMarks | null } {
  const { spans, mode, color } = words
  if (!spans.length) return { content, marks: null }
  const spoken = spans.findLastIndex(s => s.at_us <= t_us)
  const now = spans[Math.max(0, spoken)]!
  if (mode === 'Single') return { content: content.slice(now.start, now.end), marks: null }
  return { content, marks: { color, lit: spoken >= 0 ? { start: now.start, end: now.end } : null, shown: mode === 'Reveal' ? now.end : content.length, cuts: spans.map(s => s.start) } }
}
