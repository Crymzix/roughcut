import { describe, expect, it } from 'vitest'
import { CreationOptions } from '../../shared/creation'
import { directed, directionsFor, diverse } from './directions'
import { conceptOf, grounded, type Think } from './director'
import { burdenOf, findingsOf, type OnTimeline } from './editorial'
import { eventsOf, scenesOf } from './events'
import { actionsIn, bestStart, type EditorialMoment } from './moments'
import { openingsFor } from './opening'
import type { Moved, Placed } from './placed'
import { profileOf } from './profile'
import { dice, makeSequence, STYLES } from './sequence'
import { blueprintOf, SECTIONS } from './story'

const S = 1_000_000
const print = (n: number) => { const r = dice(n + 1); return Int8Array.from({ length: 64 }, () => Math.round(r() * 200 - 100)) }
const view = (kind: number, n = 0) => { const v = new Float32Array(16); v[kind] = 1; v[12 + n % 4] = 0.3; const l = Math.hypot(...v); return v.map(x => x / l) }
const about = (text: string, setting = '') => ({ text, activities: [], objects: [], setting, shot: null })

function moment(i: number, good = 0.5, more: Partial<EditorialMoment> = {}): EditorialMoment {
  const room = more.room ?? { start_us: 0, end_us: 6 * S }
  return {
    id: `m${i}:0`, media_id: `m${i}`, hash: i.toString(16).padStart(64, '0'), label: `clip ${i}.mov`, still: false, room, ...room, peak_us: room.end_us / 2,
    scores: { technical: 0.7, composition: good, motion: good, people: null, sound: null, hook: good, closing: good }, flags: [], usable: true,
    captured_ms: Date.UTC(2024, 0, 1, 10 + i), tags: [], text: [], faces: 0, print: print(i), shape: 'portrait', width: 1080, height: 1920,
    curve: null, speech: [], voices: [], songs: [], living: null, content: 'unknown', light: 120, loud_db: -20, pan: null, actions: [], about: null, view: null, confidence: 1, version: 2, ...more,
  }
}
const put = (m: EditorialMoment, length_us: number, src_in_us = 0): Placed => ({ moment: m, src_in_us, length_us })
const lay = (list: Placed[]): OnTimeline[] => list.map((p, i) => ({ ...p, id: `c${i}`, t_start_us: list.slice(0, i).reduce((n, x) => n + x.length_us, 0) }))

describe('a stronger opening', () => {
  const find = (first: Placed, unused: EditorialMoment[], more: { rest?: Placed[]; free?: boolean[]; allows?: (m: readonly Moved[]) => boolean } = {}) => {
    const timeline = [first, ...more.rest ?? [put(moment(50), 2 * S), put(moment(51), 2 * S), put(moment(52), 2 * S)]]
    const plans = openingsFor({ timeline, free: more.free ?? timeline.map(() => true), moments: [...timeline.map(p => p.moment), ...unused], section: SECTIONS.mixed[0]!, grid: us => Math.round(us), allows: more.allows ?? (() => true) })
    for (const p of plans) for (const m of p.moves) expect(m.shots.reduce((n, s) => n + s.length_us, 0), 'each place keeps its length').toBe(timeline[m.index]!.length_us)
    return plans
  }
  const weak = put(moment(1, 0.2), 3 * S, 3 * S)

  it('takes a clearly better shot of the same length', () => {
    const [best] = find(weak, [moment(2, 1)])
    expect(best!.moves[0]!.shots[0]!.moment.id).toBe('m2:0')
  })

  it('uses a better shot that is shorter, and fills the rest', () => {
    const [best] = find(weak, [moment(2, 1, { room: { start_us: 0, end_us: 1.5 * S } })])
    expect(best).toMatchObject({ how: 'tease' })
    expect(best!.moves[0]!.shots.map(s => s.moment.id)).toEqual(['m2:0', 'm1:0'])
  })

  it('uses two short shots when no single one is long enough', () => {
    const short = { room: { start_us: 0, end_us: 1.9 * S } }
    const [best] = find(weak, [moment(2, 1, short), moment(3, 0.95, short)])
    expect(best).toMatchObject({ how: 'two' })
    expect(best!.moves[0]!.shots).toHaveLength(2)
  })

  it('moves the start of the same shot to its action', () => {
    const at = moment(1, 0.5, { room: { start_us: 0, end_us: 20 * S }, peak_us: 12 * S, actions: [{ start_us: 11.5 * S, peak_us: 12 * S, end_us: 13 * S }] })
    const [best] = find(put(at, 3 * S), [])
    expect(best).toMatchObject({ how: 'trim' })
    expect(best!.moves[0]!.shots[0]!.src_in_us).toBe(11.5 * S)
  })

  it('changes nothing when the opening is already the best', () => {
    expect(find(put(moment(1, 1), 3 * S, 2.8 * S), [moment(2, 0.3), moment(3, 0.4)])).toEqual([])
  })

  it('exchanges the opening with a better shot that the video uses later', () => {
    const [best] = find(weak, [], { rest: [put(moment(50), 2 * S), put(moment(9, 1), 2 * S), put(moment(52), 2 * S)] })
    expect(best).toMatchObject({ how: 'highlight' })
    expect(best!.moves.map(m => [m.index, m.shots[0]!.moment.id])).toEqual([[0, 'm9:0'], [2, 'm1:0']])
  })

  it('never moves a clip that the user protected', () => {
    const rest = [put(moment(50), 2 * S), put(moment(9, 1), 2 * S), put(moment(52), 2 * S)]
    expect(find(weak, [], { rest, free: [true, false, false, true] })).toEqual([])
    expect(find(weak, [moment(2, 1)], { free: [false, true, true, true] })).toEqual([])
    const [best] = find(weak, [moment(2, 1)], { free: [true, false, true, true] })
    expect(best!.moves.map(m => m.index), 'only the first clip changes').toEqual([0])
  })

  it('keeps an opening in which a person speaks', () => {
    const talk = put(moment(1, 0.3, { faces: 1, speech: [{ start_us: 0, end_us: 3 * S }] }), 3 * S)
    expect(find(talk, [moment(2, 1)])).toEqual([])
  })

  it('refuses a change that loses an event of the story', () => {
    expect(find(weak, [moment(2, 1)], { allows: () => false })).toEqual([])
  })

  it('says no when the footage has no other shot', () => {
    expect(find(put(moment(1, 0.4), 3 * S, 2.8 * S), [], { rest: [50, 51, 52].map(n => put(moment(n, 0.2), 2 * S)) })).toEqual([])
  })
})

describe('events and actions', () => {
  it('puts files with the same kind of picture together, also without dates', () => {
    const list = [0, 1, 0, 1, 2, 2].map((kind, i) => moment(i, 0.5, { captured_ms: null, view: view(kind, i) }))
    const { events, scenes } = eventsOf(list)
    expect(events.map(e => e.moments.map(m => m.media_id))).toEqual([['m0', 'm2'], ['m1', 'm3'], ['m4', 'm5']])
    expect(events.every(e => e.firm)).toBe(true)
    expect(new Set(scenes.values()).size).toBe(3)
    expect(scenesOf(list.map(m => ({ ...m, view: null }))).size, 'no guess without a picture model').toBe(0)
  })

  it('keeps the names of events when more footage arrives', () => {
    const first = [0, 0, 1, 1].map((kind, i) => moment(i + 4, 0.5, { captured_ms: null, view: view(kind, i) }))
    const before = eventsOf(first).events
    const story = before.map(e => ({ event: e.id, need: 'required' as const, sources: e.moments.map(m => ({ hash: m.hash, start_us: 0, end_us: 6 * S })) }))
    const after = eventsOf([moment(1, 0.5, { captured_ms: null, view: view(0) }), ...first], story).events
    expect(after.find(e => e.moments.some(m => m.media_id === 'm4'))!.id).toBe(before[0]!.id)
  })

  it('finds each separate movement, and starts a shot before the movement', () => {
    const active = [...Array(16).fill(0), 0.3, 0.8, 1, 0.7, 0.2, ...Array(16).fill(0), 0.4, 0.9, 0.5, ...Array(12).fill(0)] as number[]
    const actions = actionsIn(active, 0)
    expect(actions).toHaveLength(2)
    const [a] = actions
    const start = bestStart({ room: { start_us: 0, end_us: 6 * S }, curve: null, speech: [], peak_us: a!.peak_us, still: false, actions }, 1.5 * S)
    expect(start).toBeLessThanOrEqual(a!.start_us)
    expect(start + 1.5 * S).toBeGreaterThanOrEqual(a!.peak_us)
  })
})

describe('ways to tell a story', () => {
  const footage = Array.from({ length: 30 }, (_, i) => moment(i, 0.3 + (i % 7) / 10, { view: view(i % 4, i), faces: i % 3 === 0 ? 1 : 0, scores: { technical: 0.7, composition: (i % 5) / 4, motion: (i % 4) / 3, people: i % 3 === 0 ? 0.9 : null, sound: null, hook: (i % 6) / 5, closing: (i % 5) / 4 } }))
  const grouping = eventsOf(footage)
  const profile = profileOf({ moments: footage, ...grouping, rates: [30], options: CreationOptions.parse({ length_s: 15 }) })

  it('offers only the ways that the footage supports', () => {
    expect(directionsFor(profile, grouping).map(d => d.id)).toEqual(expect.arrayContaining(['journey', 'people', 'scenery', 'contrast']))
    const few = footage.slice(0, 3).map(m => ({ ...m, faces: 0 }))
    const small = eventsOf(few)
    expect(directionsFor(profileOf({ moments: few, ...small, rates: [30], options: CreationOptions.parse({}) }), small).map(d => d.id)).toEqual(['journey'])
  })

  it('gives videos that differ in what they show', () => {
    const made = Object.fromEntries(directionsFor(profile, grouping).map(d => [d.id, makeSequence({ moments: footage, events: grouping.events, scenes: grouping.scenes, direction: d, profile, style: STYLES[0]!, seed: 0, blueprint: n => directed(blueprintOf(profile, grouping.events, n), d) })]))
    const faces = (id: string) => made[id]!.shots.filter(s => s.moment.faces > 0).length / made[id]!.shots.length
    expect(faces('people')).toBeGreaterThan(faces('scenery'))
    expect(new Set(Object.values(made).map(s => s.shots.map(x => x.moment.id).join())).size).toBeGreaterThan(2)
    for (const s of Object.values(made)) expect(s.frames).toBe(450)
  })

  it('shows a different video before a near copy', () => {
    const c = (score: number, ...ids: string[]) => ({ score, sequence: { shots: ids.map(id => ({ moment: { id } })) } })
    expect(diverse([c(90, 'a', 'b', 'c'), c(89, 'a', 'b', 'c'), c(70, 'x', 'y', 'z')]).map(x => x.score)).toEqual([90, 70, 89])
  })
})

describe('the story model', () => {
  const footage = ['a dog runs on a beach', 'children build a sand castle', 'a fire at night', 'people dance'].map((text, i) => moment(i, 0.5, { captured_ms: null, about: about(text) }))
  const grouping = eventsOf(footage)
  const profile = profileOf({ moments: footage, ...grouping, rates: [30], options: CreationOptions.parse({}) })
  const ways = directionsFor(profile, grouping)
  const ask = (...answers: unknown[]) => { let n = 0; const think: Think = async () => answers[Math.min(n++, answers.length - 1)]; return conceptOf(grouping, profile, ways, think, new AbortController().signal) }
  const good = { why: 'x', events: ['E3', 'E1'], opening: 'E3.1', closing: 'E1.1', telling: 'journey', title: 'Dog on the beach' }

  it('takes an answer that names only known events and shots', async () => {
    expect(await ask(good)).toEqual({ title: 'Dog on the beach', order: [grouping.events[2]!.id, grouping.events[0]!.id], opening: 'm2:0', closing: 'm0:0', direction: 'journey' })
  })

  it('removes a title that says more than the descriptions', async () => {
    expect((await ask({ ...good, title: 'Our week in Lisbon' }))!.title).toBe('')
    expect(grounded('Dogs on the beach', 'a dog runs on a beach')).toBe(true)
  })

  it('gives nothing for an answer that the app cannot use, or without descriptions', async () => {
    expect(await ask('no json', { ...good, events: ['E9', 'rm -rf'] })).toBeNull()
    const never: Think = () => { throw new Error('must not ask') }
    expect(await conceptOf(eventsOf(footage.map(m => ({ ...m, about: null }))), profile, ways, never, new AbortController().signal)).toBeNull()
  })
})

describe('the review of the story', () => {
  const facts = { missing: 0, scenes: new Map<string, number>(), kept: new Map<string, number>() }
  const codes = (list: Placed[], more: Partial<typeof facts> = {}) => findingsOf(lay(list), { ...facts, ...more }).map(f => f.code)
  const calm = [put(moment(1), 2 * S), put(moment(2), 2 * S), put(moment(3), 2 * S)]

  it('finds nothing in a video without faults', () => { expect(codes(calm)).toEqual([]) })

  it('finds a cut movement, a cut sentence and a lost subject', () => {
    const act = moment(4, 0.5, { actions: [{ start_us: 1 * S, peak_us: 2 * S, end_us: 2.5 * S }] })
    expect(codes([calm[0]!, put(act, 2 * S, 1.6 * S), calm[2]!])).toEqual(['cut_action'])
    expect(codes([calm[0]!, put(act, 2 * S, 0.8 * S), calm[2]!])).toEqual([])
    expect(codes([calm[0]!, put(moment(5, 0.5, { speech: [{ start_us: 0, end_us: 4 * S }] }), 2 * S), calm[2]!])).toEqual(['cut_speech'])
    expect(codes(calm, { kept: new Map([['c1', 0.5]]) })).toEqual(['lost_subject'])
  })

  it('finds two parts of one shot, opposite camera movements and one scene without end', () => {
    expect(codes([calm[0]!, put(moment(2), S), put(moment(2), S, 3 * S), calm[2]!])).toEqual(['jump_cut'])
    expect(codes([calm[0]!, put(moment(6, 0.5, { pan: 0.02 }), 2 * S), put(moment(7, 0.5, { pan: -0.02 }), 2 * S)])).toEqual(['opposing_pans'])
    const nine = Array.from({ length: 9 }, (_, i) => put(moment(i), 2 * S))
    expect(codes(nine, { scenes: new Map(nine.map((p, i) => [p.moment.media_id, i < 4 ? 0 : i])) })).toEqual(['same_scene'])
  })

  it('counts a missing event more than a small fault', () => {
    const of = (list: Placed[], more = {}) => burdenOf(findingsOf(lay(list), { ...facts, ...more }))
    expect(of(calm, { missing: 1 })).toBeGreaterThan(of([calm[0]!, calm[1]!, put(moment(8, 0.1), 2 * S)]))
  })
})
