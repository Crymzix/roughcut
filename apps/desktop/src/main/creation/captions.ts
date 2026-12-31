import type { CaptionLine } from '../assistant/adapter'
import type { Phrase } from '../ai/speech'

const SHORTEST_LINE_US = 300_000

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** Without a time for each word, a word gets its share of the phrase. Some languages have no space between words. */
function shared(p: Phrase): NonNullable<Phrase['words']> {
  const text = p.text.trim()
  const at = (i: number) => p.start_us + (i / text.length) * (p.end_us - p.start_us)
  const words: NonNullable<Phrase['words']> = []
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    const last = words.at(-1)
    if (last && !isWordLike) { last.text += segment; last.end_us = at(index + segment.length) }
    else words.push({ start_us: at(index), end_us: at(index + segment.length), text: segment })
  }
  return words
}

/** The words that a viewer hears between `from` and `from + length`, with times from the start of that part. */
export function captionLines(phrases: readonly Phrase[], from_us: number, length_us: number): CaptionLine[] {
  const to = from_us + length_us
  return phrases.flatMap(p => {
    const start = Math.max(p.start_us, from_us)
    const end = Math.min(p.end_us, to)
    if (end - start < SHORTEST_LINE_US) return []
    const words = p.words ?? shared(p)
    const heard = words.filter(w => (w.start_us + w.end_us) / 2 >= start && (w.start_us + w.end_us) / 2 <= end)
    const text = heard.map(w => w.text).join('').trim()
    return text ? [{ start_us: start - from_us, end_us: end - from_us, text, ...(p.words ? { words: heard.filter(w => w.text.trim()).map(w => ({ text: w.text, start_us: Math.max(0, w.start_us - from_us), end_us: Math.min(length_us, w.end_us - from_us) })) } : {}) }] : []
  })
}
