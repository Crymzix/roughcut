import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cutStrip } from '../library/host'
import { visionHelper, type SubjectFrame } from '../library/vision'
import { cropOf, FASTEST, planCrop, type CropPlan } from './crop-path'

/**
 * The crop against the known place of the subject in a drawing, not against the detector that made the crop.
 * Each time with a visible subject counts, also when the detector missed it. Only times without a subject do not count.
 */
const S = 1_000_000
const [W, H, BALL] = [1280, 720, 180]
const WIDE = { width: W, height: H }
const TALL = { width: 1080, height: 1920 }
const { share } = cropOf(WIDE, TALL)
const HELPER = path.resolve(import.meta.dirname, '../../../out/vision/roughcut-vision')
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()

/** The left edge of the ball at a time in seconds, for the drawing and for the truth. Null means that nothing is visible. */
interface Scene { x: string; at: (t: number) => number | null; more?: string }
interface Measured { recall: number; precision: number; kept: number; fallback: boolean; speed: number }

const root = mkdtempSync(path.join(tmpdir(), 'truth-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const placeAt = (p: CropPlan | null, t_us: number): number => {
  const keys = p?.path?.keys
  if (!keys) return p?.focus.x ?? 0.5
  const next = keys.findIndex(k => k.t_us > t_us)
  if (next <= 0) return next === 0 ? keys[0]!.x : keys.at(-1)!.x
  const [a, b] = [keys[next - 1]!, keys[next]!]
  const part = (t_us - a.t_us) / (b.t_us - a.t_us)
  return a.x + (b.x - a.x) * (p!.path!.ease === 'linear' ? part : (1 - Math.cos(Math.PI * part)) / 2)
}

function measure(frames: readonly SubjectFrame[], plan: CropPlan | null, { at }: Scene): Measured {
  let [there, found, right, all, kept] = [0, 0, 0, 0, 0]
  for (const { t_us, subjects } of frames) {
    const x = at(t_us / S)
    const near = (s: SubjectFrame['subjects'][number]) => x !== null && Math.abs(s.x + s.w / 2 - (x + BALL / 2) / W) < 0.06
    all += subjects.length
    right += subjects.filter(near).length
    if (x === null) continue
    there++
    if (subjects.some(near)) found++
    const left = placeAt(plan, t_us) - share / 2
    const [a, b] = [x / W, (x + BALL) / W]
    if ((Math.min(b, left + share) - Math.max(a, left)) / (b - a) >= 0.9) kept++
  }
  const keys = plan?.path?.keys ?? []
  const speed = Math.max(0, ...keys.slice(1).map((k, i) => Math.abs(k.x - keys[i]!.x) / share / ((k.t_us - keys[i]!.t_us) / S)))
  return { recall: found / Math.max(1, there), precision: right / Math.max(1, all), kept: kept / Math.max(1, there), fallback: plan === null, speed }
}

async function run(name: string, scene: Scene, seconds = 4): Promise<Measured> {
  const file = path.join(root, `${name}.mp4`)
  const strip = path.join(root, name)
  mkdirSync(strip)
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=0x9fb8c8:s=${W}x${H}:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `color=c=0xd03020:s=${BALL}x${BALL}:r=30:d=${seconds}`,
    '-filter_complex', `[1]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*lte(hypot(X-90,Y-90),88)'[b];[0][b]overlay=x='${scene.x}':y=270${scene.more ?? ''},format=yuv420p`, '-preset', 'ultrafast', file])
  const { files, timesUs } = await cutStrip(file, strip, 0, seconds * S)
  const frames = (await visionHelper(HELPER).subjects(files)).flatMap((d, i) => d.status === 'success' ? [{ t_us: timesUs[i]!, subjects: d.subjects }] : [])
  expect(frames).toHaveLength(files.length)
  return measure(frames, planCrop(frames, WIDE, TALL, 0, seconds * S), scene)
}

describe.skipIf(!existsSync(HELPER) || !hasFfmpeg)('the crop against the truth', { timeout: 60_000 }, () => {
  it.each<[string, Scene]>([
    ['a slow walk', { x: '60+170*t', at: t => 60 + 170 * t }],
    ['a subject at the edge', { x: '1080', at: () => 1080 }],
    ['a movement there and back', { x: '550+350*sin(1.2*t)', at: t => 550 + 350 * Math.sin(1.2 * t) }],
  ])('keeps %s', async (name, scene) => {
    const m = await run(name.replaceAll(' ', '-'), scene)
    expect(m, name).toMatchObject({ fallback: false })
    expect(m.recall).toBeGreaterThanOrEqual(0.8)
    expect(m.precision).toBeGreaterThanOrEqual(0.8)
    expect(m.kept).toBeGreaterThanOrEqual(0.95)
    expect(m.speed).toBeLessThanOrEqual(FASTEST + 1e-6)
  })

  it('stays with a subject that goes behind something for a short time', async () => {
    const hidden = (t: number) => t >= 1.4 && t < 2
    const m = await run('hidden', { x: "if(between(t,1.4,1.999),-400,150+150*t)", at: t => hidden(t) ? null : 150 + 150 * t })
    expect(m.kept).toBeGreaterThanOrEqual(0.95)
  })

  it('stays with a subject that leaves and comes back', async () => {
    const away = (t: number) => t >= 1 && t < 2.6
    const m = await run('away', { x: "if(between(t,1,2.599),-400,900)", at: t => away(t) ? null : 900 })
    expect(m.kept).toBeGreaterThanOrEqual(0.95)
  })

  it('does not chase a subject that no crop can follow, and the measurement shows the loss', async () => {
    const m = await run('too-fast', { x: '40+1000*t', at: t => t < 1.05 ? 40 + 1000 * t : null })
    expect(m.kept).toBeLessThan(0.9)
    expect(m.speed).toBeLessThanOrEqual(FASTEST + 1e-6)
  })

  it('has no subject in an empty picture', async () => {
    expect(await run('empty', { x: '-400', at: () => null })).toMatchObject({ fallback: true, kept: 0 })
  })
})

describe('the measurement', () => {
  it('counts a time that the detector missed as a loss', () => {
    const scene: Scene = { x: '', at: () => 1000 }
    const frames = Array.from({ length: 10 }, (_, i) => ({ t_us: i * 200_000, subjects: [] }))
    expect(measure(frames, null, scene)).toMatchObject({ recall: 0, kept: 0, fallback: true })
  })
})
