import { describe, expect, it } from 'vitest'
import type { EditorialMoment } from './moments'
import { songsThatGoOn, type PlacedSound } from './placeMusic'

const S = 1_000_000
const span = (from: number, to: number) => ({ start_us: from * S, end_us: to * S })
const moment = (id: string, over: Partial<EditorialMoment> = {}) => ({ id, media_id: id, room: span(0, 20), speech: [], songs: [span(0, 20)], ...over }) as unknown as EditorialMoment
const shot = (m: EditorialMoment, src = 2, length = 3, fixed = false): PlacedSound => ({ moment: m, src_in_us: src * S, length_us: length * S, fixed })
/** The first letter is the scene. */
const related = (a: EditorialMoment, b: EditorialMoment) => a.media_id[0] === b.media_id[0]
const [a, b, c] = [moment('a1'), moment('a2'), moment('a3')]

describe('music of the place', () => {
  it('goes on from the first shot, in time with its own picture', () => {
    expect([...songsThatGoOn([shot(a), shot(b), shot(c)], related)]).toMatchObject([
      [1, { media_id: 'a1', src_in_us: 5 * S, length_us: 3 * S, fade_out: false, from: 0 }], [2, { media_id: 'a1', src_in_us: 8 * S, fade_out: true, from: 0 }]])
  })
  it('stops for words, for a different scene, for a clip of the user and for a shot without music', () => {
    for (const next of [shot(moment('a2', { speech: [span(2, 4)] })), shot(moment('b1')), shot(b, 2, 3, true), shot(moment('a2', { songs: [] }))]) expect(songsThatGoOn([shot(a), next], related).size).toBe(0)
  })
  it('never lays words of the first shot under another picture', () => {
    expect(songsThatGoOn([shot(moment('a1', { speech: [span(6, 7)] })), shot(b)], related).size).toBe(0)
  })
  it('ends where the song ends, and the next song can start', () => {
    const short = moment('a1', { songs: [span(0, 8.5)], room: span(0, 8.5) })
    expect([...songsThatGoOn([shot(short), shot(b), shot(c), shot(b, 9)], related)]).toMatchObject([[1, { from: 0, fade_out: true }], [3, { from: 2, media_id: 'a3' }]])
  })
})
