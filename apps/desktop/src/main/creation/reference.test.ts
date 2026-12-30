import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreationOptions } from '../../shared/creation'
import type { Span } from '../library/library'
import { findShots } from '../library/host'
import type { MediaItem } from '../state/model'
import { SHIPPED_FFMPEG, shippedFfmpegTitle } from '../testing/shippedFfmpeg'
import { tempDir } from '../testing/tempDir'
import { eventsOf } from './events'
import type { EditorialMoment } from './moments'
import { profileOf } from './profile'
import { colorOf, factsOf, inRhythm, meanColor, measureReference, rhythmOf, type AppliedStyle, type ReferenceTools, type StyleFacts } from './reference'
import { dice, makeSequence, STYLES } from './sequence'
import { STEP_US, type Signals } from './signals'
import { blueprintOf } from './story'

const S = 1_000_000
const row = (...seconds: number[]): Span[] => { let at = 0; return seconds.map(s => { const start_us = at; at += Math.round(s * S); return { start_us, end_us: at } }) }
const even = (n: number, s: number) => row(...Array.from({ length: n }, () => s))
const style = (facts: StyleFacts, intensity = 1): AppliedStyle => ({ facts, intensity })

const moments: EditorialMoment[] = Array.from({ length: 60 }, (_, i) => {
  const r = dice(i * 31 + 7)
  const room = { start_us: 0, end_us: 7 * S }
  return {
    id: `m${i}:0`, media_id: `m${i}`, hash: '', label: `clip ${i}.mov`, still: false, room, ...room, peak_us: 3 * S,
    scores: { technical: r(), composition: r(), motion: r(), people: r(), sound: null, hook: r(), closing: r() }, flags: [], usable: true, captured_ms: null, tags: [], text: [], faces: 0,
    print: Int8Array.from({ length: 64 }, () => Math.round(r() * 200 - 100)), shape: 'portrait', width: 1080, height: 1920, curve: null, speech: [], voices: [], songs: [], living: null, content: 'unknown', light: 120, loud_db: null, pan: null, actions: [], about: null, view: null, confidence: 1, version: 1,
  }
})
function lengths(applied: AppliedStyle | null, options: Partial<CreationOptions> = {}, kind = STYLES[0]!) {
  const { events, dated } = eventsOf(moments)
  const profile = profileOf({ moments, events, dated, rates: [30], options: CreationOptions.parse({ length_s: 24, ...options }), style: applied })
  const { shots, frames } = makeSequence({ moments, events, profile, style: kind, seed: 0, blueprint: n => blueprintOf(profile, events, n) })
  return { profile, frames, shots: shots.map(s => s.frames / 30), usual: shots.map(s => s.frames / 30).sort((a, b) => a - b)[Math.floor(shots.length / 2)]! }
}

describe('the measurements of a reference', () => {
  it('gives the usual shot, the opening and the spread', () => {
    const steady = factsOf(even(12, 1), null, null)
    expect(steady).toMatchObject({ shots: 12, shot_us: S, opening_us: S, spread: 0, energy: null, camera: null, color: null })
    expect(steady.pacing).toEqual([1, 1, 1, 1, 1, 1])
    expect(factsOf(row(3, 1, 0.5, 1.4, 0.6, 1.2, 0.5, 1.3, 1), null, null)).toMatchObject({ opening_us: 3 * S, shot_us: S })
    expect(factsOf(row(1, 0.5, 1.4, 0.6, 1.2), null, null).spread).toBeGreaterThan(0.2)
  })

  it('finds where the video gets faster', () => {
    const { pacing } = factsOf(row(3, 3, 3, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), null, null)
    expect(pacing![0]!).toBeGreaterThan(1.5)
    expect(pacing!.at(-1)!).toBeLessThan(1)
  })

  it('leaves unknown values empty and refuses a video without cuts', () => {
    expect(factsOf(even(4, 2), null, null).pacing).toBeNull()
    expect(() => factsOf(even(2, 10), null, null)).toThrow('no_rhythm')
    expect(meanColor([colorOf(new Uint8Array(300))])).toBeNull()
  })

  it('does not count a cut as movement, and finds the part with energy', () => {
    const shots = even(12, 1)
    const n = (12 * S) / STEP_US
    const base = (): Signals => ({ light: Array(n).fill(100), clipped: Array(n).fill(0), sharp: Array(n).fill(1), change: Array(n).fill(0), pan_x: Array(n).fill(0), pan_y: Array(n).fill(0), sound: null })
    const still = base()
    for (const s of shots.slice(1)) still.change[s.start_us / STEP_US] = 0.5
    expect(factsOf(shots, still, null)).toMatchObject({ energy: null, camera: 0 })
    const late = base()
    late.change = late.change.map((_, i) => i > n * 0.7 ? 0.1 : 0.02)
    const { energy } = factsOf(shots, late, null)
    expect(energy!.at(-1)).toBe(1)
    expect(energy![0]).toBeLessThan(0.5)
  })

  it('tells colors apart', () => {
    const of = (...rgb: number[]) => colorOf(Uint8Array.from({ length: 300 }, (_, i) => rgb[i % 3]!))
    const [warm, cold, grey, light] = [of(200, 120, 60), of(60, 120, 200), of(120, 120, 120), of(230, 230, 230)]
    expect(warm.warmth).toBeGreaterThan(0)
    expect(cold.warmth).toBeLessThan(0)
    expect(grey.saturation).toBeCloseTo(0)
    expect(warm.saturation).toBeGreaterThan(grey.saturation)
    expect(light.brightness).toBeGreaterThan(grey.brightness)
  })
})

describe('a style in a new cut', () => {
  const fast = factsOf(even(30, 0.9), null, null)
  const slow = factsOf(even(10, 4), null, null)

  it.each(STYLES)('makes shorter shots from a fast reference and longer ones from a slow reference ($name)', kind => {
    const [f, own, s] = [lengths(style(fast), {}, kind), lengths(null, {}, kind), lengths(style(slow), {}, kind)]
    expect(f.usual).toBeLessThan(own.usual)
    expect(s.usual).toBeGreaterThan(own.usual)
    for (const v of [f, own, s]) expect(v.frames, 'the length of the video stays').toBe(24 * 30)
  })

  it('follows the strength from automatic to the full style', () => {
    const at = (k: number) => lengths(style(slow, k)).profile.shot_us
    expect(at(0)).toBe(lengths(null).profile.shot_us)
    expect(at(0.5)).toBeGreaterThan(at(0))
    expect(at(1)).toBeGreaterThan(at(0.5))
    expect(lengths(style(slow, 0)).shots).toEqual(lengths(null).shots)
  })

  it('keeps the limits of the app for an extreme reference', () => {
    const flash = lengths(style(factsOf(even(60, 0.1), null, null)))
    expect(flash.profile.shot_us).toBe(lengths(style(factsOf(even(60, 0.2), null, null))).profile.shot_us)
    expect(Math.min(...flash.shots)).toBeGreaterThanOrEqual(0.7 - 1 / 30)
    expect(Math.max(...lengths(style(factsOf(even(5, 60), null, null))).shots)).toBeLessThanOrEqual(5.5)
  })

  it('takes over the opening, the pacing and the energy, and gives the colors to a later step', () => {
    const sections = blueprintOf(lengths(null).profile, [], 10).sections
    const plain = [sections[0]!, ...Array.from({ length: 10 }, () => sections[2]!), sections.at(-1)!]
    const facts = { ...factsOf(row(4, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1), null, null), energy: [0.1, 0.1, 0.1, 0.1, 1, 1] }
    const made = inRhythm(plain, rhythmOf(style({ ...facts, spread: 0 })))
    expect(made[0]!.tempo).toBeGreaterThan(made[8]!.tempo)
    expect(made[2]!.tempo).toBeGreaterThan(made[8]!.tempo)
    expect(made[9]!.wants.motion!).toBeGreaterThan(made[2]!.wants.motion!)
    const color = { brightness: 0.6, contrast: 0.2, saturation: 0.3, warmth: 0.1 }
    expect(lengths(style({ ...facts, color }, 0.5)).profile.look).toEqual({ ...color, strength: 0.5 })
    expect(lengths(style(facts)).profile.look).toBeUndefined()
  })
})

interface Core { Backend: new (config: string, cache: string, event: () => void) => Parameters<typeof findShots>[0] & { init(): Promise<void>; probeMedia(f: string): Promise<string>; hashMediaSource(f: string): Promise<string> } }

describe.skipIf(!SHIPPED_FFMPEG)(shippedFfmpegTitle('real reference files'), () => {
  let dir: string
  let tools: ReferenceTools
  const VIEWS = ['testsrc2', 'mandelbrot', 'smptehdbars', 'rgbtestsrc', 'yuvtestsrc']
  beforeEach(() => { vi.stubEnv('PATH', `${path.dirname(SHIPPED_FFMPEG!)}${path.delimiter}${process.env.PATH}`) })
  beforeAll(() => { dir = tempDir('reference-') })
  const file = (name: string, inputs: string[], seconds: number) => {
    const out = path.join(dir, name)
    const joined = inputs.map((_, i) => `[${i}:v]trim=0:${seconds},setpts=PTS-STARTPTS,format=yuv420p,setsar=1[v${i}]`).join(';')
    execFileSync(SHIPPED_FFMPEG!, ['-v', 'error', '-y', ...inputs.flatMap(i => ['-f', 'lavfi', '-i', `${i}${i.includes('=') ? ':' : '='}s=320x180:r=30`]), '-filter_complex', `${joined};${inputs.map((_, i) => `[v${i}]`).join('')}concat=n=${inputs.length}[out]`, '-map', '[out]', '-c:v', 'libx264', '-preset', 'ultrafast', out])
    return out
  }
  const measure = async (name: string, inputs: string[], seconds: number) => {
    if (!tools) {
      const { Backend } = createRequire(import.meta.url)('@weftcut/core') as Core
      const backend = new Backend(path.join(dir, 'config'), path.join(dir, 'cache'), () => {})
      await backend.init()
      tools = { probe: async f => JSON.parse(await backend.probeMedia(f)) as MediaItem, hash: f => backend.hashMediaSource(f), shots: item => findShots(backend, item, 200_000) }
    }
    return measureReference(file(name, inputs, seconds), tools, new AbortController().signal)
  }

  it('measures fast and slow cuts, and they change the cut', { timeout: 60_000 }, async () => {
    const views = [...VIEWS, ...VIEWS]
    const fast = await measure('fast.mp4', views, 0.8)
    const slow = await measure('slow.mp4', VIEWS, 4)
    expect(fast.shots).toBe(views.length)
    expect(fast.shot_us).toBeCloseTo(0.8 * S, -5)
    expect(slow.shot_us).toBeCloseTo(4 * S, -5)
    expect(lengths(style(fast)).usual).toBeLessThan(lengths(style(slow)).usual)
  })

  it('measures warm and cold pictures', { timeout: 60_000 }, async () => {
    const warm = await measure('warm.mp4', ['color=c=0xE08030', 'color=c=0x703010', 'color=c=0xF0C080'], 1)
    const cold = await measure('cold.mp4', ['color=c=0x3080E0', 'color=c=0x103070', 'color=c=0x80C0F0'], 1)
    expect(warm.color!.warmth).toBeGreaterThan(0.1)
    expect(cold.color!.warmth).toBeLessThan(-0.1)
  })
})
