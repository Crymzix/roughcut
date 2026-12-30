import { describe, expect, it } from 'vitest'
import { frameToUs } from './frames'
import { footage, profile, S, shotOf } from './hybridFixture'
import type { EditorialMoment } from './moments'
import { spokenUs, tell, wordsOf, type Nearness, type ToldLine } from './told'

const near = (...fits: Array<[number, number]>): Nearness[] => Array.from({ length: 12 }, (_, n) => ({ media_id: `m${n}`, start_us: 0, end_us: 8 * S, near: new Map(fits).get(n) ?? 0 }))
const voice = (text: string, length_s: number): ToldLine => ({ text, media_id: `voice-${text}`, length_us: length_s * S })
const day = (n: number) => footage(Array.from({ length: n }, (_, i) => shotOf(i)))
const files = (t: NonNullable<ReturnType<typeof tell>>, step: number) => {
  let at = 0
  return t.sequence.shots.flatMap(s => { const start = frameToUs(at, { num: 30, den: 1 }); at += s.frames; return start >= t.steps[step]!.start_us && start < t.steps[step]!.end_us ? [s.moment.media_id] : [] })
}
const make = (lines: ToldLine[], fits: Nearness[][], f = day(12), dated = true, exact?: number) =>
  tell(lines, fits, { ...f, dated }, { ...profile(exact ?? 60, f.moments, f.events), fps: { num: 30, den: 1 } }, exact !== undefined)

describe('a video that follows the sentences of the user', () => {
  it('shows the shots that fit each sentence, in the order of the sentences', () => {
    const t = make([{ text: 'We walked through the market.' }, { text: 'We ate dinner.' }], [near([1, 3], [2, 2.5]), near([8, 3], [9, 2.5])])!
    expect(files(t, 0)).toEqual(expect.arrayContaining(['m1', 'm2']))
    expect(files(t, 1)).toEqual(expect.arrayContaining(['m8', 'm9']))
  })

  it('keeps the order of the day, also when a later shot fits an earlier sentence a little better', () => {
    const t = make([{ text: 'We walked.' }, { text: 'We ate.' }], [near([2, 2.5], [10, 2.7]), near([8, 3])])!
    const last = Math.max(...files(t, 0).map(f => Number(f.slice(1))))
    expect(last).toBeLessThan(Math.min(...files(t, 1).map(f => Number(f.slice(1)))))
    expect(files(t, 0)).toContain('m2')
  })

  it('follows the sentences against the time of day when they clearly tell it that way', () => {
    const t = make([{ text: 'This was the best dinner.' }, { text: 'But first we walked.' }], [near([10, 8], [11, 8]), near([0, 8], [1, 8])])!
    expect(files(t, 0)).toEqual(expect.arrayContaining(['m10', 'm11']))
    expect(files(t, 1)).toEqual(expect.arrayContaining(['m0', 'm1']))
  })

  it('gives each step enough pictures for its voice, and time after the words', () => {
    const t = make([voice('a', 9), voice('b', 3)], [near([1, 3]), near([9, 3])])!
    for (const s of t.steps) {
      expect(s.voice!.start_us).toBeGreaterThanOrEqual(s.start_us)
      expect(s.end_us - s.voice!.start_us - s.voice!.length_us).toBeGreaterThan(S)
    }
  })

  it('never lets two voices talk at the same time, and keeps the words inside the video', () => {
    const short = footage([shotOf(0, { room: { start_us: 0, end_us: 3 * S } }), shotOf(1), shotOf(2), shotOf(3)])
    const t = make([voice('a', 5), voice('b', 2)], [near([0, 9]), near([3, 9])], short)!
    const [a, b] = t.steps.map(s => s.voice!)
    expect(b!.start_us).toBeGreaterThanOrEqual(a!.start_us + a!.length_us)
    expect(b!.start_us + b!.length_us).toBeLessThanOrEqual(t.steps.at(-1)!.end_us)
  })

  it('refuses when the pictures cannot carry the words', () => {
    expect(make([voice('a', 60)], [near([0, 1])], day(2))).toBeNull()
  })

  it('makes the length that the user asked for, but never cuts the voice', () => {
    const lines = [voice('a', 4), voice('b', 4)]
    const fits = [near([1, 3], [2, 2], [3, 2]), near([8, 3], [9, 2], [10, 2])]
    const frames = (exact: number) => frameToUs(make(lines, fits, day(12), true, exact)!.sequence.frames, { num: 30, den: 1 }) / S
    expect(frames(20)).toBeCloseTo(20, 1)
    expect(frames(3)).toBeGreaterThanOrEqual(8)
  })

  it('does not show one place again and again when the first shot can fill the step', () => {
    const part = (n: number, from_s: number) => shotOf(n, { id: `m1:${from_s}`, media_id: 'm1', room: { start_us: from_s * S, end_us: (from_s + 6) * S } })
    const f = footage([part(1, 0), part(2, 8), part(3, 16), shotOf(4)])
    const parts = [0, 8, 16].map(s => ({ media_id: 'm1', start_us: s * S, end_us: (s + 6) * S, near: 3 }))
    const t = make([{ text: 'We stood at the mirror.' }, { text: 'Then we left.' }], [parts, near([4, 3])], f)!
    expect(files(t, 0)).toEqual(['m1'])
  })

  it('uses no picture two times', () => {
    const t = make([{ text: 'One.' }, { text: 'Two.' }, { text: 'Three.' }], [near([1, 3]), near([1, 3]), near([1, 3])])!
    const ids = t.sequence.shots.map(s => (s.moment as EditorialMoment).id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('needs more time for a longer sentence without a voice, and shows its words in short lines', () => {
    expect(spokenUs({ text: 'A much longer sentence about the evening.' })).toBeGreaterThan(spokenUs({ text: 'Short.' }))
    const text = 'We found a small shop at the end of the street and tried on every hat that they had.'
    const lines = wordsOf({ text, start_us: 0, end_us: 6 * S })
    expect(lines.map(l => l.text).join(' ')).toBe(text)
    expect(lines.length).toBeGreaterThan(1)
    lines.slice(1).forEach((l, i) => { expect(l.start_us).toBe(lines[i]!.end_us) })
  })

  it('leaves no single word on the last line', () => {
    const lines = wordsOf({ text: 'Then it got dark, and the lights came on.', start_us: 0, end_us: 4 * S }).map(l => l.text)
    expect(lines).toEqual(['Then it got dark, and', 'the lights came on.'])
  })
})
