import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOOKS } from '../../shared/creation'
import { editorAdapter, type Cut, type CutShot, type EditorAdapter } from '../assistant/adapter'
import { AssistantStore } from '../assistant/store'
import { parseSpeech } from '../ai/speech'
import { createActor, type ActorHandle } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { mediaItemTemplate } from '../state/mutations/media'
import { captionLines } from './captions'
import { frameToUs } from './frames'
import { fitOf, loudnessOf } from './music'

const S = 1_000_000
const id = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-7000-8000-000000000000`
const ids = seededGen()
let actor: ActorHandle, editor: EditorAdapter, provenance: AssistantStore

const shot = (n: number, more: Partial<CutShot> = {}): CutShot => ({ keep: null, media_id: id(n), src_in_us: S, length_us: 2 * S, sound_db: -3, ...more })
const cut = (shots: CutShot[], more: Partial<Cut> = {}): Cut => ({ width: 1080, height: 1920, shots, music: null, fade_out_us: 0, ...more })
const root = () => { const p = actor.snapshot(); return p.compositions[p.root_id]! }
const layers = () => root().tracks.flatMap(t => t.layers)
const soundOf = (clip: string) => layers().find(l => l.id === root().links.find(k => k.members.includes(clip))!.members.find(m => m !== clip))!
const span = (l: { t_start_us: number; t_end_us: number }) => [l.t_start_us, l.t_end_us]
const user = (name: string, args: object) => { const a = actor.mcpCall(name, JSON.stringify(args)); if (!a.ok) throw new Error(a.error.message) }

beforeEach(() => {
  actor = createActor({ initial: blankProject(ids, 'demo'), idGen: ids })
  const p = structuredClone(actor.snapshot())
  for (let n = 1; n < 6; n++) {
    const item = mediaItemTemplate(id(n), 'Video', 6 * S, true)
    Object.assign(item.metadata, { video: { ...item.metadata.video, width: 1080, height: 1920 } })
    p.media_pool[id(n)] = item
  }
  actor.replaceState(p)
  provenance = new AssistantStore(path.join(mkdtempSync(path.join(tmpdir(), 'finishing-')), 'assistant.db'))
  editor = editorAdapter({ actor: () => actor, client: 'Roughcut', provenance })
})
afterEach(() => { provenance.close() })

describe('soft cuts', () => {
  const make = (first: Partial<CutShot>, second: Partial<CutShot> = {}) => { editor.recut('Make', cut([shot(1, first), shot(2, second), shot(3)])); return editor.getClips() }

  it('lets a sound go on under the next picture, without a change of the pictures', () => {
    const [a, b] = make({ linger_us: 700_000 }) as [ReturnType<typeof make>[0], ReturnType<typeof make>[0]]
    expect(span(a)).toEqual([0, 2 * S])
    expect(soundOf(a.id).t_end_us).toBe(2 * S + 700_000)
    expect(soundOf(b.id).t_start_us).toBe(b.t_start_us)
    expect(root().transitions).toMatchObject([{ kind: { kind: 'Crossfade' }, duration_us: 700_000, extended_us: 700_000 }])
    expect(editor.getClips().every(c => c.mine && !c.placed)).toBe(true)
  })

  it('changes slowly between two pictures, and still reports the cut at its place', () => {
    const clips = make({}, { dissolve: true })
    expect(clips.map(span)).toEqual([[0, 2 * S], [2 * S, 4 * S], [4 * S, 6 * S]])
    expect(layers().find(l => l.id === clips[0]!.id)!.t_end_us).toBe(2 * S + 400_000)
  })

  it('keeps the cut hard when the file has no more footage', () => {
    make({ linger_us: 700_000, src_in_us: 4 * S }, { dissolve: true })
    expect(root().transitions).toEqual([])
  })

  it('replaces the clip on each side of a soft cut, and the soft cut comes back', () => {
    for (const which of [0, 1]) {
      const clip = make({ linger_us: 700_000 }, { dissolve: true })[which]!
      editor.swap('Swap', [{ clip: clip.id, shots: [shot(4)] }])
      expect(editor.getClips().map(span)).toEqual([[0, 2 * S], [2 * S, 4 * S], [4 * S, 6 * S]])
      expect(editor.getClips()[which]!.media_id).toBe(id(4))
      expect(root().transitions.map(t => t.duration_us).sort()).toEqual([400_000, 700_000])
    }
  })

  it('keeps the long sound when the look changes', () => {
    const [a] = make({ linger_us: 700_000 })
    editor.look('Look', LOOKS.film)
    expect(soundOf(a!.id).t_end_us).toBe(2 * S + 700_000)
  })

  it('makes a new cut around a clip that the user trimmed, although its long sound stayed behind', () => {
    const [first] = make({ linger_us: 700_000 })
    user('trim_layer', { layer_id: first!.id, edge: 'out', t_edge_us: 1_500_000 })
    editor.recut('Again', cut([shot(1, { keep: first!.id, length_us: 1_500_000 }), shot(5), shot(4)]))
    expect(editor.getClips().map(span)).toEqual([[0, 1_500_000], [1_500_000, 3_500_000], [3_500_000, 5_500_000]])
    expect(span(soundOf(first!.id))).toEqual([0, 1_500_000])
  })

  describe('a sound that starts before its picture', () => {
    const lead = { lead_us: 500_000 }
    const closing = (clip: string) => user('delete_layers', { layer_ids: [clip, soundOf(clip).id], ripple: true })
    const inTime = (clip: string) => {
      const [picture, sound] = [layers().find(l => l.id === clip)!, soundOf(clip)]
      const src = (l: typeof picture) => l.t_start_us - (l.params as { src_in_us: number }).src_in_us
      expect(src(sound), 'the sound stays in time with the picture').toBe(src(picture))
    }

    it('is in time with the picture, on its own track, and fades in', () => {
      const [a, b] = make({}, lead) as [ReturnType<typeof make>[0], ReturnType<typeof make>[0]]
      expect(span(soundOf(b.id))).toEqual([1_500_000, 4 * S])
      expect(span(soundOf(a.id)), 'the sound before it is complete').toEqual([0, 2 * S])
      expect(soundOf(b.id).params).toMatchObject({ fade_in_us: 500_000 })
      expect(root().tracks.find(t => t.layers.some(l => l.id === soundOf(b.id).id))!.layers).toHaveLength(1)
      inTime(b.id)
      expect(editor.getClips().every(c => c.mine)).toBe(true)
    })

    it('goes along when the user deletes the clip before it and closes the gap', () => {
      editor.recut('Make', cut([shot(1), shot(2), shot(3, lead), shot(4)]))
      const [, before, early, after] = editor.getClips()
      closing(before!.id)
      expect(editor.getClips().map(span)).toEqual([[0, 2 * S], [2 * S, 4 * S], [4 * S, 6 * S]])
      expect(span(soundOf(early!.id))).toEqual([1_500_000, 4 * S])
      inTime(early!.id)
      closing(early!.id)
      expect(editor.getClips().map(span)).toEqual([[0, 2 * S], [2 * S, 4 * S]])
      inTime(after!.id)
    })

    it('starts with its picture when the user deletes the first clip', () => {
      const [a, b] = make({}, lead) as [ReturnType<typeof make>[0], ReturnType<typeof make>[0]]
      closing(a.id)
      expect(span(soundOf(b.id))).toEqual([0, 2 * S])
      inTime(b.id)
    })

    it('comes back complete with undo, and goes away again with redo', () => {
      const [a] = make({}, lead)
      const before = JSON.stringify(layers().map(l => [l.id, ...span(l)]).sort())
      closing(a!.id)
      const after = JSON.stringify(layers().map(l => [l.id, ...span(l)]).sort())
      actor.dispatch('undo', {})
      expect(JSON.stringify(layers().map(l => [l.id, ...span(l)]).sort())).toBe(before)
      actor.dispatch('redo', {})
      expect(JSON.stringify(layers().map(l => [l.id, ...span(l)]).sort())).toBe(after)
    })

    it('does not come when the file has no earlier sound, or for the first clip', () => {
      const [, b] = make({}, { ...lead, src_in_us: 100_000 })
      expect(soundOf(b!.id).t_start_us).toBe(2 * S)
      const [first] = make(lead)
      expect(soundOf(first!.id).t_start_us).toBe(0)
    })

    it('stays when the look changes and when another clip changes', () => {
      const [a, b] = make({}, lead)
      editor.look('Look', LOOKS.film)
      expect(span(soundOf(b!.id))).toEqual([1_500_000, 4 * S])
      editor.swap('Swap', [{ clip: a!.id, shots: [shot(4)] }])
      expect(span(soundOf(b!.id))).toEqual([1_500_000, 4 * S])
      inTime(b!.id)
    })

    it('stays where the user puts it', () => {
      const [, b] = make({}, lead)
      user('trim_layer', { layer_id: soundOf(b!.id).id, edge: 'in', t_edge_us: 1_000_000, escape_link: true })
      editor.look('Look', LOOKS.film)
      expect(soundOf(b!.id).t_start_us).toBe(1_000_000)
    })

    it('lets the user trim each clip next to it, and makes a new cut around that clip', () => {
      for (const [which, edge, at] of [[0, 'out', 1_800_000], [1, 'in', 2_400_000], [1, 'out', 3_500_000]] as const) {
        const clip = make({}, lead)[which]!
        user('trim_layer', { layer_id: clip.id, edge, t_edge_us: at })
        const now = editor.getClips().find(c => c.id === clip.id)!
        expect(now.mine).toBe(false)
        editor.recut('Again', cut([shot(5), shot(clip.media_id === id(1) ? 1 : 2, { keep: clip.id, length_us: now.t_end_us - now.t_start_us }), shot(4)]))
        expect(editor.getClips()[1]).toMatchObject({ id: clip.id, src_in_us: now.src_in_us, mine: false })
        user('delete_layers', { layer_ids: layers().map(l => l.id) })
      }
    })
  })

  it('leaves a long sound that the user made', () => {
    const [first] = make({})
    const sound = soundOf(first!.id)
    user('move_layers', { layer_ids: [soundOf(editor.getClips()[1]!.id).id], track_id: 'spawn', escape_link: true })
    user('trim_layer', { layer_id: sound.id, edge: 'out', t_edge_us: 2_500_000, escape_link: true })
    editor.look('Look', LOOKS.film)
    expect(soundOf(first!.id).t_end_us).toBe(2_500_000)
  })
})

describe('a shot at the end of its file', () => {
  it('fits at each place, although the timeline rounds', () => {
    const { fps } = root()
    for (let frames = 40; frames < 46; frames++) {
      const length_us = frameToUs(frames, fps)
      const shots = Array.from({ length: 7 }, (_, i) => shot(1 + i % 5, { length_us, src_in_us: 6 * S - length_us }))
      expect(() => editor.recut('Make', cut(shots)), `${frames} frames`).not.toThrow()
      for (const [i, c] of editor.getClips().entries()) expect(Math.abs(c.src_in_us - shots[i]!.src_in_us)).toBeLessThanOrEqual(2)
    }
  })
})

describe('a look', () => {
  const effects = () => editor.getClips().map(c => Object.fromEntries(layers().find(l => l.id === c.id)!.effects.map(e => [e.kind, e.params.amount])))
  const as = (look: object) => Object.fromEntries(Object.entries(look).map(([k, value]) => [k, { mode: 'Static', value }]))

  it('changes as a whole, keeps the correction of the light, and goes away', () => {
    editor.recut('Make', cut([shot(1, { brightness: 6, look: LOOKS.cinematic }), shot(2, { look: LOOKS.cinematic })]))
    expect(effects()).toEqual([as({ ...LOOKS.cinematic, brightness: 6 }), as(LOOKS.cinematic)])
    editor.look('Look', LOOKS.vivid)
    expect(effects()).toEqual([as({ brightness: 6, ...LOOKS.vivid }), as(LOOKS.vivid)])
    editor.look('Look', LOOKS.natural)
    expect(effects()).toEqual([as({ brightness: 6 }), {}])
    expect(editor.getClips().every(c => c.mine)).toBe(true)
  })

  it('leaves the colors that the user set', () => {
    editor.recut('Make', cut([shot(1), shot(2)]))
    user('add_effect', { layer_id: editor.getClips()[0]!.id, kind: 'saturation', params: { amount: 50 } })
    editor.look('Look', LOOKS.film)
    expect(effects()).toEqual([as({ saturation: 50 }), as(LOOKS.film)])
  })

  it('goes on in a shot that takes the place of another one', () => {
    editor.recut('Make', cut([shot(1, { look: LOOKS.film }), shot(2, { look: LOOKS.film })]))
    editor.swap('Swap', [{ clip: editor.getClips()[0]!.id, shots: [shot(3)] }])
    expect(effects()).toEqual([as(LOOKS.film), as(LOOKS.film)])
  })
})

describe('a title', () => {
  const titles = () => layers().flatMap(l => l.params.kind === 'Text' ? [{ id: l.id, text: l.params.content, at: span(l) }] : [])

  it('has the words of the user, changes, stays through a new cut, and goes away', () => {
    editor.recut('Make', cut([shot(1), shot(2)], { title: 'A long day' }))
    expect(titles()).toMatchObject([{ text: 'A long day', at: [0, 3_500_000] }])
    editor.title('Title', 'Another day')
    editor.recut('Again', cut([shot(3), shot(4)], { title: 'Another day' }))
    expect(titles().map(t => t.text)).toEqual(['Another day'])
    editor.title('Title', '')
    expect(titles()).toEqual([])
  })

  it('does not replace a title that the user changed', () => {
    editor.recut('Make', cut([shot(1), shot(2)], { title: 'A long day' }))
    user('update_layer_params', { layer_id: titles()[0]!.id, patch: { kind: 'Text', content: 'My day' } })
    editor.title('Title', 'Another day')
    expect(titles().map(t => t.text)).toEqual(['My day'])
  })
})

describe('music and words', () => {
  const plan = { target_us: 30 * S, shot_us: 2 * S, talk: 0 }
  const song = (bpm: number | null, more = {}) => ({ length_us: 60 * S, bpm, loud: { mean_db: -15, spread_db: 2 }, ...more })

  it('prefers the tempo that fits the shots, enough length and music that a person can hear', () => {
    expect(fitOf(song(120), plan)).toBeGreaterThan(fitOf(song(60), plan))
    expect(fitOf(song(120), plan)).toBeGreaterThan(fitOf(song(120, { length_us: 10 * S }), plan))
    expect(fitOf(song(120, { loud: { mean_db: -60, spread_db: 0 } }), plan)).toBe(0)
  })

  it('prefers a steady level under speech', () => {
    const steady = song(90, { loud: { mean_db: -15, spread_db: 1 } })
    const wild = song(120, { loud: { mean_db: -15, spread_db: 9 } })
    expect(fitOf(steady, { ...plan, talk: 1 })).toBeGreaterThan(fitOf(wild, { ...plan, talk: 1 }))
  })

  it('prefers music without a singer under words, and does not care without words', () => {
    expect(fitOf(song(120, { sung: 0 }), { ...plan, talk: 1 })).toBeGreaterThan(fitOf(song(120, { sung: 0.8 }), { ...plan, talk: 1 }))
    expect(fitOf(song(120, { sung: 0 }), plan)).toBe(fitOf(song(120, { sung: 0.8 }), plan))
  })

  it('measures the level in decibels', () => {
    const { mean_db, spread_db } = loudnessOf(new Float32Array(11_025 * 4).fill(0.1))
    expect(mean_db).toBeCloseTo(-20, 1)
    expect(spread_db).toBeCloseTo(0, 5)
  })

  const said = (tokens: Array<[string, number, number]>) => parseSpeech({ result: { language: 'en' }, transcription: [{ offsets: { from: 0, to: 6000 }, text: ' Look at the whale', tokens: tokens.map(([text, from, to]) => ({ text, offsets: { from, to } })) }] }).phrases

  it('cuts a phrase at the times of its words', () => {
    const phrases = said([['[_BEG_]', 0, 0], [' Look', 0, 300], [' at', 300, 500], [' the', 500, 700], [' wh', 5000, 5400], ['ale', 5400, 6000]])
    expect(captionLines(phrases, 0, 3 * S)[0]!.text).toBe('Look at the')
    expect(captionLines(phrases, 4 * S, 2 * S)[0]!.text).toBe('whale')
  })

  it('has no times for words that are not the phrase', () => {
    expect(said([[' Look', 0, 300], [' \uFFFD', 300, 500]])[0]!.words).toBeUndefined()
  })

  it('divides a phrase of a language that has no spaces', () => {
    const text = 'สวัสดีครับ วันนี้อากาศดีมาก'
    const [first, last] = [0, 3].map(from => captionLines([{ start_us: 0, end_us: 6 * S, text }], from * S, 3 * S)[0]!.text) as [string, string]
    expect(text.startsWith(first)).toBe(true)
    expect(text.endsWith(last)).toBe(true)
    expect(first.length).toBeLessThan(text.length)
  })
})
