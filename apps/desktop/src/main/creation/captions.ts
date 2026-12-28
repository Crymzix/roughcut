import type { CaptionLine } from '../assistant/adapter'
import type { Phrase } from '../ai/speech'

const SHORTEST_LINE_US = 300_000

/** The words that a viewer hears between `from` and `from + length`, with times from the start of that part. */
export function captionLines(phrases: readonly Phrase[], from_us: number, length_us: number): CaptionLine[] {
  const to = from_us + length_us
  return phrases.flatMap(p => {
    const start = Math.max(p.start_us, from_us)
    const end = Math.min(p.end_us, to)
    if (end - start < SHORTEST_LINE_US) return []
    const words = p.text.trim().split(/\s+/)
    const whole = words.reduce((n, w) => n + w.length + 1, 0)
    let at = 0
    const heard = words.filter(w => {
      const middle = p.start_us + ((at + w.length / 2) / whole) * (p.end_us - p.start_us)
      at += w.length + 1
      return middle >= start && middle <= end
    })
    const text = heard.join(' ')
    return text ? [{ start_us: start - from_us, end_us: end - from_us, text }] : []
  })
}
