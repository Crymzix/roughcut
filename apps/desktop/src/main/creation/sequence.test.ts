import { describe, expect, it } from 'vitest'
import { CreationOptions } from '../../shared/creation'
import { alike } from '../library/similar'
import { frameGrid, snapOnGrid } from '../state/snap'
import { eventsOf } from './events'
import { cutsToBeats, frameToUs, shareFrames, usToFrames, type Fps } from './frames'
import { bestStart, momentsOf, overlapUs, type Clip, type EditorialMoment } from './moments'
import { musicStart } from './music'
import { profileOf } from './profile'
import { betweenNeighbours, dice, makeSequence, meritOf, otherPartsFor, replacementsFor, STYLES, WEIGHTS, type KeptClip, type SequenceInput } from './sequence'
import { levelChange, MOST_LIMITING_DB } from './review'
import { blueprintOf, sectionsFor } from './story'
import { capturedAt, dateInName } from './capture'

const S = 1_000_000
const RATES: Fps[] = [{ num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 }, { num: 30, den: 1 }, { num: 60, den: 1 }]
const print = (n: number) => { const r = dice(n + 1); return Int8Array.from({ length: 64 }, () => Math.round(r() * 200 - 100)) }

function moment(i: number, more: Partial<EditorialMoment> = {}): EditorialMoment {
  const r = dice(i * 77 + 5)
  const room = more.room ?? { start_us: 0, end_us: Math.round((3 + 5 * r()) * S) }
  return {
    id: `m${i}:0`, media_id: `m${i}`, hash: '', label: `clip ${i}.mov`, still: false, room, ...room, peak_us: room.end_us / 2,
    scores: { technical: r(), composition: r(), motion: r(), people: r(), sound: null, hook: r(), closing: r() }, flags: [], usable: true,
    captured_ms: Date.UTC(2024, 0, 1 + Math.floor(i / 6), 10, i % 6), tags: [`tag${i % 5}`], text: [], faces: 0, print: print(i), shape: 'portrait', width: 1080, height: 1920,
    curve: null, speech: [], voices: [], songs: [], living: null, content: 'unknown', light: 120, loud_db: -20, pan: null, actions: [], about: null, view: null, confidence: 1, version: 1, ...more,
  }
}
function input(moments: EditorialMoment[], options: Partial<CreationOptions> = {}, more: Partial<SequenceInput> = {}, fps?: Fps): SequenceInput {
  const { events, dated } = eventsOf(moments)
  const profile = profileOf({ moments, events, dated, rates: [30], options: CreationOptions.parse(options) })
  if (fps) profile.fps = fps
  return { moments, events, profile, style: STYLES[0]!, seed: options.seed ?? 0, blueprint: n => blueprintOf(profile, events, n), ...more }
}
const many = (n: number) => Array.from({ length: n }, (_, i) => moment(i))

describe('lengths', () => {
  it.each(RATES)('puts each frame on the grid of the editor at $num/$den', fps => {
    for (let f = 0; f < 4000; f += 37) expect(snapOnGrid(frameToUs(f, fps), frameGrid(fps))).toBe(frameToUs(f, fps))
  })

  it.each(RATES.flatMap(fps => [15, 30, 60].map(length_s => ({ ...fps, length_s }))))('makes exactly $length_s s at $num/$den', ({ length_s, ...fps }) => {
    const { shots, frames } = makeSequence(input(many(40), { length_s }, {}, fps))
    expect(frames).toBe(usToFrames(length_s * S, fps))
    for (const s of shots) {
      expect(s.src_in_us).toBeGreaterThanOrEqual(s.moment.room.start_us)
      expect(s.src_in_us + frameToUs(s.frames, fps)).toBeLessThanOrEqual(s.moment.room.end_us)
    }
  })

  it('shares each total that the limits allow, and moves cuts to beats with the same total', () => {
    const r = dice(9)
    for (let round = 0; round < 200; round++) {
      const shots = Array.from({ length: 1 + Math.floor(r() * 12) }, () => { const min = 5 + Math.floor(r() * 20); return { min, max: min + Math.floor(r() * 90), want: min + r() * 60 } })
      const low = shots.reduce((n, s) => n + s.min, 0)
      const high = shots.reduce((n, s) => n + s.max, 0)
      const total = low + Math.floor(r() * (high - low + 1))
      const lengths = shareFrames(shots, total)
      const onBeat = cutsToBeats(lengths, shots, Array.from({ length: 80 }, (_, i) => i * 13), 9)
      for (const list of [lengths, onBeat]) {
        expect(list.reduce((n, v) => n + v, 0)).toBe(total)
        list.forEach((v, i) => { expect(v).toBeGreaterThanOrEqual(shots[i]!.min); expect(v).toBeLessThanOrEqual(shots[i]!.max) })
      }
    }
  })

  it('gives the longest honest video when the footage is too short', () => {
    const { frames, target, shots } = makeSequence(input([moment(0, { room: { start_us: 0, end_us: 2 * S } }), moment(1, { room: { start_us: 0, end_us: 2 * S } })], { length_s: 30 }))
    expect(shots).toHaveLength(2)
    expect(frames).toBe(120)
    expect(target).toBe(900)
  })
})

describe('the choice of shots', () => {
  it('uses no part of a file two times and puts no two similar views side by side', () => {
    for (let seed = 0; seed < 12; seed++) {
      const list = many(30).map((m, i) => i % 4 === 3 ? { ...m, print: print(i - 1) } : m)
      const { shots } = makeSequence(input(list, { seed }))
      for (const [i, a] of shots.entries()) for (const [j, b] of shots.entries()) {
        if (i < j && a.moment.media_id === b.moment.media_id) expect(overlapUs({ start_us: a.src_in_us, end_us: a.src_in_us + a.frames * 33_333 }, { start_us: b.src_in_us, end_us: b.src_in_us + b.frames * 33_333 })).toBe(0)
        if (j === i + 1) expect(alike(a.moment.print, b.moment.print)).toBe(false)
      }
    }
  })

  it('gives the same result for the same seed, and a different result for a different seed', () => {
    const ids = (seed: number) => makeSequence(input(many(30), { seed })).shots.map(s => s.moment.id)
    expect(ids(3)).toEqual(ids(3))
    expect(ids(4)).not.toEqual(ids(3))
  })

  it('shows each event that has good footage, also when one event has most of the files', () => {
    const big = Array.from({ length: 60 }, (_, i) => moment(i, { captured_ms: Date.UTC(2024, 0, 1, 10, i) }))
    const small = [60, 61, 62].map((i, d) => moment(i, { captured_ms: Date.UTC(2024, 0, 3 + d, 10), scores: { ...moment(i).scores, technical: 0.7, composition: 0.7, hook: 0.7 } }))
    const made = makeSequence(input([...big, ...small], { length_s: 30 }))
    expect(made.missing_events).toEqual([])
    for (const m of small) expect(made.shots.map(s => s.moment.id)).toContain(m.id)
  })

  it('leaves unusable footage out', () => {
    const { shots } = makeSequence(input(many(12).map((m, i) => i % 2 ? { ...m, usable: false } : m)))
    expect(shots.length).toBeGreaterThan(0)
    expect(shots.every(s => s.moment.usable)).toBe(true)
  })

  it('keeps the clips of the user with their source, length and order', () => {
    const list = many(20)
    const kept: KeptClip[] = [4, 12].map(i => ({ layer: `user${i}`, moment: list[i]!, src_in_us: S, frames: 41 }))
    const { shots, frames, target } = makeSequence(input(list, { length_s: 20 }, { kept }))
    expect(shots.filter(s => s.keep).map(s => [s.keep, s.src_in_us, s.frames])).toEqual([['user4', S, 41], ['user12', S, 41]])
    expect(shots.filter(s => !s.keep).some(s => ['m4', 'm12'].includes(s.moment.media_id))).toBe(false)
    expect(frames).toBe(target)
  })

  it('replaces a shot only with free footage that is long enough', () => {
    const list = many(10)
    const [opening] = sectionsFor(input(list).blueprint(3), 3)
    const used = [{ moment: list[0]!, src_in_us: 0, length_us: 2 * S }, { moment: list[1]!, src_in_us: 0, length_us: 2 * S }]
    const found = replacementsFor({ moment: list[0]!, length_us: 4 * S, role: 'opening' }, used, list, [list[1]!], opening!)
    expect(found.length).toBeGreaterThan(0)
    for (const f of found) {
      expect(['m0', 'm1']).not.toContain(f.moment.media_id)
      expect(f.src_in_us + 4 * S).toBeLessThanOrEqual(f.moment.room.end_us)
    }
  })

  it('finds a part of a used clip that the video does not show, and not beside the same clip', () => {
    const list = many(3)
    const [opening] = sectionsFor(input(list).blueprint(3), 3)
    const used = list.map(moment => ({ moment, src_in_us: moment.room.start_us, length_us: S }))
    const found = otherPartsFor(S, used, list, [list[1]!], opening!)
    expect(new Set(found.map(f => f.moment.media_id))).toEqual(new Set(['m0', 'm2']))
    for (const f of found) {
      expect(f.src_in_us).toBeGreaterThanOrEqual(f.moment.room.start_us + S)
      expect(f.src_in_us + S).toBeLessThanOrEqual(f.moment.room.end_us)
    }
    const all = list.map(moment => ({ moment, src_in_us: moment.room.start_us, length_us: moment.room.end_us - moment.room.start_us }))
    expect(otherPartsFor(S, all, list, [], opening!)).toEqual([])
  })
})

describe('what the app knows about the footage', () => {
  const clip = (more: Partial<Clip>): Clip => ({
    media_id: 'a', hash: 'a', label: 'a.mov', still: false, width: 1920, height: 1080, length_us: 8 * S, captured_ms: null, speech: [], opinions: [],
    segments: [{ start_us: 0, end_us: 8 * S, keyframe_us: 4 * S, print: null, tags: [], text: [], faces: 0, quality: null, utility: false, brightness: null, motion: null, sharpness: null, flags: [] }] as unknown as Clip['segments'],
    signals: null, ...more,
  })
  const steps = 64
  const signals = (change: (i: number) => number, light = 120) => ({ light: Array(steps).fill(light), clipped: Array(steps).fill(0), sharp: Array(steps).fill(10), change: Array.from({ length: steps }, (_, i) => change(i)), pan_x: Array(steps).fill(0), pan_y: Array(steps).fill(0), sound: null }) as unknown as NonNullable<Clip['signals']>

  it('finds the part with the action, not the middle', () => {
    const [m] = momentsOf([clip({ signals: signals(i => i >= 44 && i < 54 ? 0.1 : 0.004) })])
    expect(m!.peak_us).toBeGreaterThan(5 * S)
    expect(m!.start_us + (m!.end_us - m!.start_us) / 2).toBeGreaterThan(4.5 * S)
  })

  it('does not take a shaking camera for action', () => {
    const shaking = signals(() => 0.1)
    shaking.pan_x = shaking.pan_x.map((_, i) => i % 2 ? 0.1 : -0.1)
    const [steady, shaky] = [signals(() => 0.1), shaking].map(s => momentsOf([clip({ signals: s })])[0]!)
    expect(shaky!.scores.motion!).toBeLessThan(steady!.scores.motion!)
    expect(shaky!.scores.hook!).toBeLessThan(steady!.scores.hook!)
  })

  it('compares dark footage with itself, so a night video keeps its better parts', () => {
    const [shot] = clip({}).segments
    const night = [-0.9, -0.8, -0.7, -0.5].map((quality, i) => ({ ...shot!, start_us: i * 2 * S, end_us: (i + 1) * 2 * S, quality }))
    expect(momentsOf([clip({ segments: night })]).map(m => m.usable)).toEqual([false, true, true, true])
    expect(momentsOf([clip({ segments: night.map((s, i) => ({ ...s, quality: i ? 0.4 : -0.5 })) })]).map(m => m.usable)).toEqual([false, true, true, true])
  })

  it('prefers the calm part of a shot, and a calm shot over a fast turn of the camera', () => {
    const turning = (still: (i: number) => boolean) => ({ ...signals(() => 0.02), pan_x: Array.from({ length: steps }, (_, i) => still(i) ? 0.002 : 0.07) })
    const [calm, half, fast] = [() => true, (i: number) => i >= steps / 2, () => false].map(f => momentsOf([clip({ signals: turning(f) })])[0]!)
    expect(fast!.flags.map(f => f.code)).toContain('fast_pan')
    expect(calm!.flags.map(f => f.code)).not.toContain('fast_pan')
    expect(bestStart(half!, S)).toBeGreaterThanOrEqual((half!.room.start_us + half!.room.end_us) / 2 - S / 4)
    const section = { role: 'build', wants: {}, tempo: 1, energy: 0.5 } as unknown as Parameters<typeof meritOf>[1]
    expect(meritOf(calm!, section, WEIGHTS)).toBeGreaterThan(meritOf(fast!, section, WEIGHTS))
    expect(fast!.usable, 'a project with only fast shots still gets a video').toBe(true)
  })

  it('says why footage is not usable and keeps unknown values empty', () => {
    const [black] = momentsOf([clip({ signals: signals(() => 0.01, 2) })])
    expect(black).toMatchObject({ usable: false })
    expect(black!.flags.map(f => f.code)).toContain('black')
    const [unknown] = momentsOf([clip({})])
    expect(unknown!.scores).toMatchObject({ composition: null, motion: null, technical: null })
  })

  it('does not cut into a spoken sentence when it can start before it', () => {
    const [m] = momentsOf([clip({ signals: signals(() => 0.02), speech: [{ start_us: 3 * S, end_us: 5.5 * S }] })])
    const inside = (t: number) => t > 3.1 * S && t < 5.4 * S
    expect(inside(m!.start_us) || inside(m!.end_us)).toBe(false)
  })

  it('reads a date from a file name, and never invents one', async () => {
    expect(dateInName('IMG_20240315_142530.jpg')).not.toBeNull()
    expect(dateInName('holiday 12345678.mov')).toBeNull()
    expect(await capturedAt('/none/clip.mov', false)).toBeNull()
  })

  it('puts files without dates in the order of their names', () => {
    const { events, dated } = eventsOf([10, 2, 1].map(i => moment(i, { captured_ms: null })))
    expect(dated).toBe(false)
    expect(events.map(e => e.moments[0]!.media_id)).toEqual(['m1', 'm2', 'm10'])
  })
})

describe('sound', () => {
  it('moves the level to the target, but never over the peak limit', () => {
    expect(levelChange({ lufs: -20, peak_db: -12 })).toBe(6)
    expect(levelChange({ lufs: -14.3, peak_db: -2 })).toBe(0)
    expect(levelChange({ lufs: -9, peak_db: -1.5 })).toBe(-5)
    expect(levelChange({ lufs: null, peak_db: null })).toBe(0)
  })

  it('uses the limiter for a quiet video with loud peaks, but only so far', () => {
    expect(levelChange({ lufs: -18, peak_db: -1.5 })).toBe(4)
    expect(levelChange({ lufs: -26, peak_db: -1.5 })).toBe(MOST_LIMITING_DB)
    expect(levelChange({ lufs: -20, peak_db: -1.5 }, MOST_LIMITING_DB)).toBe(0)
    expect(levelChange({ lufs: -9, peak_db: -1.5 }, MOST_LIMITING_DB)).toBe(-5)
  })

  it('starts the music on a beat before its loud part, with enough music after it', () => {
    const samples = Float32Array.from({ length: 11025 * 60 }, (_, i) => (i > 11025 * 30 ? 0.5 : 0.05) * Math.sin(i / 5))
    const start = musicStart(samples, Array.from({ length: 120 }, (_, i) => i * 0.5 * S), 60 * S, 20 * S)
    expect(start).toBeGreaterThanOrEqual(29 * S)
    expect(start + 20 * S).toBeLessThanOrEqual(60 * S)
    expect(musicStart(samples, [], 10 * S, 20 * S)).toBe(0)
  })
})

describe('order of time', () => {
  const at = (day: number, minute: number) => Date.UTC(2024, 0, day, 10, minute)
  const days = (n: number, each: number) => Array.from({ length: n * each }, (_, i) => moment(i, { captured_ms: at(1 + Math.floor(i / each), i % each) }))

  it.each([[4, 12, 60], [3, 20, 45], [2, 9, 30]])('shows %i periods in their order after the opening', (n, each, length_s) => {
    const moments = days(n, each)
    const given = input(moments, { length_s })
    expect(given.profile.chronological).toBe(true)
    const eventOf = new Map(given.events.flatMap(e => e.moments.map(m => [m.id, e.index] as const)))
    const order = makeSequence(given).shots.slice(1).map(s => eventOf.get(s.moment.id)!)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(order).size).toBe(n)
  })

  it('does not go back and forth between two long files of one event', () => {
    const long = (file: number, from: number) => Array.from({ length: 12 }, (_, i) => moment(file * 100 + i, { media_id: `long${file}`, captured_ms: at(1, from), room: { start_us: i * 40 * S, end_us: (i * 40 + 5) * S } }))
    const given = input([...long(1, 0), ...long(2, 10), ...Array.from({ length: 6 }, (_, i) => moment(i, { captured_ms: at(2, i) }))], { length_s: 40 })
    const files = makeSequence(given).shots.slice(1).map(s => s.moment.media_id).filter(id => id.startsWith('long'))
    expect(new Set(files).size).toBe(2)
    expect(files.filter((f, i) => i > 0 && f !== files[i - 1])).toHaveLength(1)
  })

  it('goes forward inside one file, also when the parts are near in time', () => {
    const parts = [30, 10, 50, 20, 60, 0, 40, 70].map((at_s, i) => moment(i, { media_id: 'one', captured_ms: at(1, 0), room: { start_us: at_s * S, end_us: (at_s + 5) * S } }))
    const next = Array.from({ length: 6 }, (_, i) => moment(20 + i, { captured_ms: at(2, i) }))
    const shown = makeSequence(input([...parts, ...next], { length_s: 30 })).shots.slice(1).filter(s => s.moment.media_id === 'one').map(s => s.src_in_us)
    expect(shown.length).toBeGreaterThan(2)
    expect(shown).toEqual([...shown].sort((a, b) => a - b))
  })

  it('keeps the order of time also when a better picture waits in an earlier part', () => {
    for (let seed = 0; seed < 12; seed++) {
      const parts = Array.from({ length: 40 }, (_, i) => moment(i + seed * 100, { media_id: `m${i % 4}`, captured_ms: at(1, 4 * (i % 4)), room: { start_us: Math.floor(i / 4) * 15 * S, end_us: (Math.floor(i / 4) * 15 + 5) * S } }))
      const next = Array.from({ length: 8 }, (_, i) => moment(50 + i + seed * 100, { captured_ms: at(2, i) }))
      const shown = makeSequence(input([...parts, ...next], { length_s: 60, seed })).shots.slice(1)
      const back = shown.filter((b, i) => shown.slice(0, i).some(a => a.moment.media_id === b.moment.media_id && a.src_in_us > b.src_in_us))
      expect(back, `seed ${seed}`).toEqual([])
    }
  })

  it('leaves room for each event when one event has most of the footage', () => {
    const market = Array.from({ length: 80 }, (_, i) => moment(i, { media_id: `m${i % 4}`, captured_ms: at(1, 0), room: { start_us: i * 10 * S, end_us: (i * 10 + 5) * S } }))
    const dinner = Array.from({ length: 24 }, (_, i) => moment(100 + i, { media_id: `d${i % 4}`, captured_ms: at(2, 0), room: { start_us: i * 10 * S, end_us: (i * 10 + 5) * S } }))
    const { shots } = makeSequence(input([...market, ...dinner], { length_s: 60 }))
    const late = shots.filter(s => s.moment.media_id.startsWith('d')).length
    expect(late).toBeGreaterThanOrEqual(Math.floor(shots.length * 0.35))
  })

  it('lets a repair take only footage from the same time', () => {
    const place = (i: number, minute: number) => ({ moment: moment(i, { captured_ms: at(1, minute) }), src_in_us: 0 })
    const fits = betweenNeighbours([place(0, 50), place(1, 0), place(2, 1), place(3, 2)], 2)
    expect(fits(place(4, 1))).toBe(true)
    expect(fits(place(5, 40))).toBe(false)
    expect(betweenNeighbours([place(0, 50), place(1, 0)], 0)(place(5, 40))).toBe(true)
  })

  it('does not let a repair turn the time back inside one file', () => {
    const place = (media_id: string, s: number) => ({ moment: moment(s, { media_id, captured_ms: at(1, 0), room: { start_us: s * S, end_us: (s + 5) * S } }), src_in_us: s * S })
    const fits = betweenNeighbours([place('one', 60), place('two', 0), place('one', 10), place('one', 30)], 1)
    expect(fits(place('one', 5))).toBe(true)
    expect(fits(place('one', 20))).toBe(false)
    expect(fits(place('three', 20))).toBe(true)
    const ending = betweenNeighbours([place('two', 0), place('one', 10), place('one', 30), place('one', 20)], 3)
    expect(ending(place('one', 40))).toBe(true)
    expect(ending(place('one', 5))).toBe(false)
  })

  it('shows one longer shot in place of two almost equal views of one clip', () => {
    const view = (kind: number) => Float32Array.from({ length: 8 }, (_, k) => k === kind ? 1 : 0)
    const parts = (seconds: number) => Array.from({ length: 8 }, (_, i) => moment(i, { media_id: `m${Math.floor(i / 2)}`, view: view(Math.floor(i / 2)), captured_ms: at(1 + Math.floor(i / 4), Math.floor(i / 2) * 5), room: { start_us: i * 10 * S, end_us: (i * 10 + seconds) * S } }))
    const jumpsIn = (seconds: number, length_s: number) => {
      const { shots, frames, target } = makeSequence(input(parts(seconds), { length_s }))
      expect(frames, 'the length of the video stays').toBe(target)
      for (const s of shots) expect(s.src_in_us + frameToUs(s.frames, { num: 30, den: 1 }), 'the shot stays inside its source').toBeLessThanOrEqual(s.moment.room.end_us)
      const pairs = shots.slice(1).flatMap((s, i) => i > 0 && s.moment.media_id === shots[i]!.moment.media_id ? [frameToUs(s.frames + shots[i]!.frames, { num: 30, den: 1 })] : [])
      return { all: pairs.length, needless: pairs.filter(us => us <= seconds * S).length }
    }
    expect(jumpsIn(5.4, 20).needless).toBe(0)
    expect(jumpsIn(2.2, 16).all, 'a source with too little time keeps its two shots').toBeGreaterThan(0)
  })
})
