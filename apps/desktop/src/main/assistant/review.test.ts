import { describe, expect, it } from 'vitest'
import type { StoredSegment } from '../library/store'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { reviewTimeline } from './review'

const S = 1_000_000
const [A, B, SONG] = ['a', 'b', 'c'].map(x => `${x}1234567-0000-7000-8000-${x.repeat(12)}`) as [string, string, string]
const print = (n: number) => Buffer.from(Int8Array.from([n, 90, 90, 90])).toString('base64')
const part = (start: number, end: number, over: Partial<StoredSegment> = {}): StoredSegment => ({ id: 1, hash: '', start_us: start * S, end_us: end * S, keyframe_us: 0,
  brightness: null, motion: null, sharpness: null, flags: [], tags: [], text: [], faces: 0, quality: 0.5, utility: false, print: null, ...over })

type Content = Record<string, unknown>
function timeline(layers: Array<[from: number, to: number, content: Content, transform?: Content]>, parts: Record<string, StoredSegment[]> = {}) {
  const ids = seededGen()
  const p = blankProject(ids, 'reel')
  Object.assign(p.compositions[p.root_id]!, { width: 1080, height: 1920 })
  for (const id of [A, B]) {
    p.media_pool[id] = mediaItemTemplate(id, 'Video', 60 * S)
    Object.assign(p.media_pool[id]!.metadata, { video: { ...p.media_pool[id]!.metadata.video, width: 1920, height: 1080 } })
  }
  p.media_pool[SONG] = mediaItemTemplate(SONG, 'Audio', 60 * S, true)
  const actor = createActor({ initial: p, idGen: ids })
  const call = (name: string, args: unknown) => {
    const answer = actor.mcpCall(name, JSON.stringify(args))
    if (!answer.ok) throw new Error(answer.error.message)
    return answer.result.structuredContent as { track_id: string }
  }
  const tracks = new Map<unknown, string>()
  for (const [from, to, content, transform] of layers) {
    if (!tracks.has(content.kind)) tracks.set(content.kind, call('add_track', {}).track_id)
    call('add_layers', { layers: [{ track_id: tracks.get(content.kind), t_start_us: from * S, t_end_us: to * S, content, ...(transform ? { transform } : {}) }] })
  }
  return reviewTimeline(actor.snapshot(), id => parts[id] ?? []).map(i => [i.code, i.at_us / S, i.value])
}
const video = (media_id: string, from: number) => ({ kind: 'video', media_id, src_in_us: from * S })

describe('reviewTimeline', () => {
  it('finds nothing in a good edit', () => {
    expect(timeline([[0, 2, video(A, 0)], [2, 4, video(B, 0)], [0, 2, { kind: 'text', content: 'Phuket' }], [0, 4, { kind: 'audio', media_id: SONG, src_in_us: 0, role: 'music' }]],
      { [A]: [part(0, 8, { print: print(90) })], [B]: [part(0, 8, { print: Buffer.from(Int8Array.from([-90, -90, 90, -90])).toString('base64') })] })).toEqual([])
  })

  it('names each fault at its time', () => {
    expect(timeline([])).toEqual([['empty', 0, 0]])
    expect(timeline([[0, 2, video(A, 0)], [3, 5, video(B, 0)]])).toEqual([['gap', 2, 1]])
    expect(timeline([[0, 2, video(A, 0)], [2, 4, video(B, 0)], [4, 6, video(A, 0.5)]])).toEqual([['repeat', 4, 0]])
    expect(timeline([[0, 4, video(A, 0)], [4, 11, video(B, 0)]])).toEqual([['slow_opening', 0, 4], ['long_shot', 4, 7]])
    expect(timeline([[0, 1, video(A, 0)], [0, 1, { kind: 'text', content: 'Forty characters cannot be read so fast!' }]])).toEqual([['text_fast', 0, 2.8]])
    expect(timeline([[0, 3, video(A, 0)], [0, 1, { kind: 'audio', media_id: SONG, src_in_us: 0, role: 'music' }]])).toEqual([['music_short', 1, 2]])
    expect(timeline([[0, 2, video(A, 0), { x: 540, y: 960, scale: 3 }]])).toEqual([['soft', 0, 3]])
  })

  it('uses the footage analysis for black, poor and similar pictures', () => {
    const cut: Parameters<typeof timeline>[0] = [[0, 2, video(A, 0)], [2, 4, video(B, 10)]]
    expect(timeline(cut, { [B]: [part(0, 9), part(9, 20, { flags: ['black'] })] })).toEqual([['black', 2, 0]])
    expect(timeline(cut, { [B]: [part(0, 20, { quality: -0.9 })] })).toEqual([['poor', 2, 0]])
    expect(timeline(cut, { [A]: [part(0, 8, { print: print(60) })], [B]: [part(0, 20, { print: print(70) })] })).toEqual([['similar', 2, 0]])
  })

  it('accepts one take that a cut divides', () => {
    expect(timeline([[0, 2, video(A, 0)], [2, 4, video(A, 2)]], { [A]: [part(0, 8, { print: print(60) })] })).toEqual([])
  })
})
