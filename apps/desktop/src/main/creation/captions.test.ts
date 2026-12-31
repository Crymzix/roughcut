import { describe, expect, it } from 'vitest'
import { captionLines } from './captions'

const S = 1_000_000
const phrase = { start_us: 2 * S, end_us: 6 * S, text: 'alpha bravo gamma delta' }

describe('captions of a part of a file', () => {
  it('keeps a whole phrase and moves it to the start of the part', () => {
    expect(captionLines([phrase], S, 6 * S)).toEqual([{ start_us: S, end_us: 5 * S, text: phrase.text }])
  })
  it('gives only the words that a viewer hears', () => {
    expect(captionLines([phrase], 4 * S, 4 * S)).toEqual([{ start_us: 0, end_us: 2 * S, text: 'gamma delta' }])
    expect(captionLines([phrase], 0, 4 * S)).toEqual([{ start_us: 2 * S, end_us: 4 * S, text: 'alpha bravo' }])
  })
  it('keeps the times that the speech model gave, without its empty parts', () => {
    const words = [{ text: ' alpha', start_us: 2 * S, end_us: 3 * S }, { text: '', start_us: 3 * S, end_us: 3 * S }, { text: ' bravo', start_us: 3 * S, end_us: 5 * S }]
    expect(captionLines([{ start_us: 2 * S, end_us: 5 * S, text: 'alpha bravo', words }], S, 6 * S)[0]).toEqual({ start_us: S, end_us: 4 * S, text: 'alpha bravo',
      words: [{ text: ' alpha', start_us: S, end_us: 2 * S }, { text: ' bravo', start_us: 2 * S, end_us: 4 * S }] })
  })
  it('leaves out a phrase that the cut almost removes', () => {
    expect(captionLines([phrase], 0, 2.1 * S)).toEqual([])
  })
})
