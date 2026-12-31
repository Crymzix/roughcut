import { describe, expect, it } from 'vitest'
import type { CaptionTiming } from './captionTiming'
import { readWordStyle, wordsAt, wordSpans, WORD_COLOR, type CaptionWords, type WordMode } from './captionWords'

const timing = (text: string, words: Array<[string, number, number]>, more: Partial<CaptionTiming> = {}): CaptionTiming =>
  ({ version: 1, text, duration_us: 1000, provenance: 'exact', words: words.map(([text, start_us, end_us]) => ({ text, start_us, end_us })), ...more })
const said = (text: string, r: ReturnType<typeof wordSpans>) => r.spans.map(s => [text.slice(s.start, s.end), s.at_us])

describe('the start of each word', () => {
  it('comes from the transcript, with the punctuation on its word', () => {
    const r = wordSpans('"Hello, big world!"', 1000, timing('"Hello, big world!"', [['Hello', 100, 200], ['big', 400, 500], ['world', 700, 900]]))
    expect(said('"Hello, big world!"', r)).toEqual([['"Hello,', 100], ['big', 400], ['world!"', 700]])
    expect(r.estimated).toBe(false)
  })
  it('is the time of the first part when the speech model cut a word', () => {
    const r = wordSpans('good dessert', 1000, timing('good dessert', [[' good', 0, 200], [' dess', 300, 400], ['ert', 400, 600]]))
    expect(said('good dessert', r)).toEqual([['good', 0], ['dessert', 300]])
  })
  it('stays when the user corrects a word, and is an estimate when the count of words or the length changes', () => {
    const t = timing('a bad day', [['a', 0, 100], ['bad', 300, 500], ['day', 800, 900]])
    expect(said('a good day', wordSpans('a good day', 1000, t))).toEqual([['a', 0], ['good', 300], ['day', 800]])
    expect(wordSpans('a very good day', 1000, t).estimated).toBe(true)
    expect(wordSpans('a bad day', 900, t).estimated).toBe(true)
  })
  it('follows the length of the words without a transcript, also without spaces', () => {
    for (const text of ['one three', '今天天气很好', 'line\nbreak']) {
      const { spans, estimated } = wordSpans(text, 1000, null)
      expect(estimated).toBe(true)
      expect(spans.length).toBeGreaterThan(1)
      expect(spans[0]!.at_us).toBe(0)
      expect(spans.map(s => s.at_us)).toEqual([...spans.map(s => s.at_us)].sort((a, b) => a - b))
      expect(spans.map(s => text.slice(s.start, s.end)).join('')).toBe(text.replace(/\s/g, ''))
    }
    expect(wordSpans(' ', 1000, null).spans).toEqual([])
  })
})

describe('the words at one moment', () => {
  const words = (mode: WordMode): CaptionWords => ({ mode, color: WORD_COLOR, estimated: false, spans: [{ start: 0, end: 3, at_us: 100 }, { start: 4, end: 7, at_us: 500 }] })
  it('lights the spoken word until the next one starts', () => {
    const lit = (t: number) => wordsAt('one two', words('Highlight'), t).marks!.lit
    expect([lit(0), lit(100), lit(499), lit(500), lit(9999)]).toEqual([null, { start: 0, end: 3 }, { start: 0, end: 3 }, { start: 4, end: 7 }, { start: 4, end: 7 }])
    expect(wordsAt('one two', words('Highlight'), 0).marks!.shown).toBe(7)
  })
  it('shows the words up to the spoken one, or only that one', () => {
    expect([0, 500].map(t => wordsAt('one two', words('Reveal'), t).marks!.shown)).toEqual([3, 7])
    expect([0, 500].map(t => wordsAt('one two', words('Single'), t).content)).toEqual(['one', 'two'])
  })
})

it('refuses a style that is not one of ours', () => {
  expect(readWordStyle({ version: 1, mode: 'Highlight', color: WORD_COLOR })).not.toBeNull()
  for (const bad of [null, {}, { version: 2, mode: 'Highlight', color: WORD_COLOR }, { version: 1, mode: 'Spin', color: WORD_COLOR }, { version: 1, mode: 'Single', color: { ...WORD_COLOR, r: 999 } }]) expect(readWordStyle(bad)).toBeNull()
})
