import type { CutShot } from '../assistant/adapter'
import type { Span } from '../library/library'
import type { SubjectFrame } from '../library/vision'
import type { CameraPath } from './camera-motion'
import { aimsOf, betterStart, ENOUGH, planCrop, type Retention, type Size } from './crop-path'
import { overlapUs, type EditorialMoment } from './moments'
import { STEP_US } from './signals'
import { steadyShot, type Steadied } from './stabilize'

const LEAST_VALUE = 0.9

type Room = Pick<EditorialMoment, 'room' | 'curve' | 'speech' | 'width' | 'height'>

/** The crop of one shot, or null when the app does not know the subject. A shot that loses its subject can start at a different time in the same room, but not over `taken` or speech. */
export async function frameShot(m: Room, src_in_us: number, length_us: number, canvas: Size, taken: readonly Span[], look: (start_us: number, length_us: number) => Promise<SubjectFrame[] | null>): Promise<Pick<CutShot, 'src_in_us' | 'focus' | 'path' | 'kept'> | null> {
  const frames = await look(src_in_us, length_us)
  const plan = frames && planCrop(frames, m, canvas, src_in_us, length_us)
  if (!plan) return null
  const at = (start_us: number): Span => ({ start_us, end_us: start_us + length_us })
  const talks = (s: Span) => m.speech.some(p => overlapUs(p, s) > 0)
  const { start_us, end_us } = m.room
  if (plan.kept.subject >= ENOUGH || plan.kept.too_wide === 'subject' || end_us - start_us <= length_us || talks(at(src_in_us))) return { src_in_us, ...plan }
  const value = (from: number) => {
    const part = m.curve?.slice(Math.round((from - start_us) / STEP_US), Math.round((from + length_us - start_us) / STEP_US)) ?? []
    return part.length ? part.reduce((a, b) => a + b, 0) / part.length : 1
  }
  const allowed = (t: number) => t >= start_us && t + length_us <= end_us && !talks(at(t)) && !taken.some(s => overlapUs(s, at(t)) > 0) && value(t) >= LEAST_VALUE * value(src_in_us)
  const room = await look(start_us, end_us - start_us)
  const better = room && betterStart(room, m, canvas, src_in_us, length_us, allowed)
  return better ? { src_in_us: better.start_us, ...better.plan } : { src_in_us, ...plan }
}

/** The correction of the shake for one shot. A crop with a known subject keeps that subject. */
export async function holdShot(shot: CutShot, size: Size, canvas: Size, camera: CameraPath, look: () => Promise<SubjectFrame[] | null>): Promise<Steadied> {
  const plain = steadyShot(camera, size, canvas, shot)
  const frames = plain.steady && shot.kept ? await look() : null
  return frames ? steadyShot(camera, size, canvas, shot, aimsOf(frames, size, canvas, shot.src_in_us, shot.length_us)) : plain
}

/** The shots whose crop loses a subject that the shape has room for. */
export function lostSubjects(shots: readonly CutShot[]): Array<{ index: number; kept: Retention }> {
  return shots.flatMap(({ kept }, index) => kept && kept.subject < ENOUGH && kept.too_wide !== 'subject' ? [{ index, kept }] : [])
}
