import { SHAPES, type CreationOptions, type ProjectType, type Shape } from '../../shared/creation'
import { alike } from '../library/similar'
import type { FootageEvent } from './events'
import type { Fps } from './frames'
import type { EditorialMoment } from './moments'
import type { Preferences } from './preferences'
import { rhythmOf, shotLength, type AppliedStyle, type Rhythm, type StyleColor } from './reference'
import type { Section } from './story'

export interface ProjectProfile {
  type: ProjectType
  /** 0 to 1. A low value means that the labels fit no type well. */
  confidence: number
  shape: Shape
  width: number
  height: number
  fps: Fps
  target_us: number
  /** The usual length of one shot. */
  shot_us: number
  distinct: number
  chronological: boolean
  rhythm?: Rhythm
  /** The colors of the reference video, for a finishing step. This engine does not apply them. */
  look?: StyleColor & { strength: number }
  /** What the user prefers in the first shot. */
  opening?: Section['wants']
  music_db?: number
}

const WORDS: Partial<Record<ProjectType, readonly string[]>> = {
  travel: ['beach', 'ocean', 'temple', 'monument', 'landmark', 'boat', 'airplane', 'market', 'palm tree', 'hotel', 'harbor', 'street', 'cityscape', 'train', 'map', 'luggage', 'castle', 'bridge'],
  family: ['baby', 'child', 'toy', 'playground', 'stroller', 'crib', 'pet', 'dog', 'cat', 'swing'],
  sports: ['sport', 'ball', 'stadium', 'soccer', 'basketball', 'tennis', 'baseball', 'football', 'gym', 'running', 'athletics', 'court', 'racket', 'golf', 'volleyball'],
  adventure: ['hiking', 'climbing', 'ski', 'snowboard', 'surf', 'surfboard', 'kayak', 'rafting', 'diving', 'mountain bike', 'cycling', 'camping', 'tent', 'parachute', 'skateboard', 'motorcycle'],
  food: ['food', 'dessert', 'meal', 'fruit', 'vegetable', 'drink', 'coffee', 'cake', 'kitchen', 'cooking', 'plate', 'restaurant', 'noodle', 'seafood', 'bread'],
  product: ['consumer electronics', 'computer', 'phone', 'bottle', 'shoes', 'jewelry', 'watch', 'cosmetics', 'package', 'machine', 'tool'],
  event: ['concert', 'wedding', 'party', 'celebration', 'crowd', 'fireworks', 'stage', 'balloon', 'dancing', 'birthday cake', 'parade', 'performance', 'bride'],
  scenic: ['sky', 'mountain', 'forest', 'lake', 'sunset', 'sunrise', 'waterfall', 'landscape', 'cloud', 'snow', 'river', 'cliff', 'valley', 'desert', 'aurora', 'wildflower'],
  everyday: ['interior room', 'furniture', 'living room', 'bedroom', 'house', 'car', 'garden', 'desk'],
}
const SHOT_US: Record<ProjectType, number> = {
  travel: 2_000_000, family: 2_400_000, everyday: 2_300_000, sports: 1_500_000, adventure: 1_700_000, vlog: 3_200_000,
  food: 1_900_000, product: 2_200_000, event: 1_900_000, scenic: 3_000_000, mixed: 2_100_000,
}
const CANVAS: Record<Shape, readonly [number, number]> = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080] }
const RATES: readonly Fps[] = [{ num: 24000, den: 1001 }, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 30000, den: 1001 }, { num: 30, den: 1 }]
const CLEAR = 0.2

/** Leaves one of the moments that show almost the same view. */
export function distinctOf(moments: readonly EditorialMoment[]): EditorialMoment[] {
  const out: EditorialMoment[] = []
  for (const m of moments) if (!out.some(o => alike(o.print, m.print))) out.push(m)
  return out
}

export function typeOf(moments: readonly EditorialMoment[]): { type: ProjectType; confidence: number } {
  const talks = moments.filter(m => m.faces > 0 && m.speech.length).length / Math.max(1, moments.length)
  if (talks >= 0.4) return { type: 'vlog', confidence: talks }
  const shares = (Object.entries(WORDS) as Array<[ProjectType, readonly string[]]>).map(([type, words]) => ({
    type, share: moments.filter(m => m.tags.some(tag => words.some(w => tag === w || tag.split(' ').includes(w)))).length / Math.max(1, moments.length),
  })).sort((a, b) => b.share - a.share)
  const [first, second] = shares as [typeof shares[0], typeof shares[0]]
  return first.share >= CLEAR && first.share - second.share >= 0.08 ? { type: first.type, confidence: first.share } : { type: 'mixed', confidence: 1 - first.share }
}

/** The nearest rate that a project can have. Fast footage becomes a video of half the rate, which keeps the motion even. */
export function rateOf(rates: readonly number[]): Fps {
  const votes = RATES.map(fps => ({ fps, n: rates.filter(r => {
    const rate = r > 40 ? r / 2 : r
    return RATES.every(o => Math.abs(rate - fps.num / fps.den) <= Math.abs(rate - o.num / o.den))
  }).length }))
  const best = votes.reduce((a, b) => b.n >= a.n && b.n > 0 ? b : a)
  return best.n ? best.fps : { num: 30, den: 1 }
}

export function shapeOf(moments: readonly EditorialMoment[]): Shape {
  const n = (s: EditorialMoment['shape']) => moments.filter(m => m.shape === s).length
  if (n('square') > n('portrait') + n('landscape')) return '1:1'
  return n('landscape') > n('portrait') ? '16:9' : '9:16'
}

export function profileOf({ moments, events, dated, rates, options, style, preferences }: {
  moments: readonly EditorialMoment[]; events: readonly FootageEvent[]; dated: boolean; rates: readonly number[]
  options: CreationOptions; style?: AppliedStyle | null; preferences?: Preferences
}): ProjectProfile {
  const usable = moments.filter(m => m.usable)
  const { type, confidence } = typeOf(usable)
  const shape = SHAPES.find(s => s === options.shape) ?? shapeOf(usable)
  const [width, height] = CANVAS[shape]
  const distinct = distinctOf(usable)
  const shot_us = Math.round(Math.min(5_000_000, Math.max(900_000, shotLength(SHOT_US[type] * 0.8 ** (preferences?.pace ?? 0), style) * 0.8 ** options.pace)))
  const room = distinct.reduce((n, m) => n + (m.still ? 2_500_000 : Math.min(shot_us * 1.6, m.room.end_us - m.room.start_us)), 0)
  const [low, high] = distinct.length <= 5 ? [10, 20] : distinct.length <= 25 ? [15, 45] : [30, 90]
  const wanted = Math.min(high, Math.max(low, 0.8 * distinct.length * (SHOT_US[type] / 1e6) * 1.25 ** (preferences?.length ?? 0)))
  const target_us = options.length_s !== undefined ? Math.round(options.length_s * 1e6) : Math.round(Math.max(3, Math.min(wanted, room / 1e6)) * 2) * 500_000
  return { type, confidence: Math.round(confidence * 100) / 100, shape, width, height, fps: rateOf(rates), target_us, shot_us, distinct: distinct.length, chronological: dated && events.length > 1 && type !== 'scenic' && type !== 'product',
    ...(style ? { rhythm: rhythmOf(style), ...(style.facts.color ? { look: { ...style.facts.color, strength: style.intensity } } : {}) } : {}),
    ...(preferences ? { opening: preferences.opening, music_db: preferences.music_db } : {}) }
}
