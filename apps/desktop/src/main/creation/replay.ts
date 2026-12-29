import { z } from 'zod'
import { LOOK_IDS } from '../../shared/creation'
import { overlapUs, type EditorialMoment } from './moments'
import type { Plan } from './plan'

/** An old answer of the video service, for a comparison without a new cost. It names each file by its content. */
export const ReplayedPlan = z.object({
  kind: z.literal('replayed-plan'), version: z.literal(1), from_run: z.string(), models: z.object({ watches: z.string(), directs: z.string() }),
  /** What the old run saved no longer holds. */
  missing: z.array(z.string()),
  title: z.string(), story: z.string(), look: z.enum(LOOK_IDS),
  shots: z.array(z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/), from_us: z.number().int().nonnegative(), length_us: z.number().int().positive() })).min(2),
})
export type ReplayedPlan = z.infer<typeof ReplayedPlan>

const ROUNDING_US = 50_000

/** The plan with the ids of this project. It fails when one file or one range is not here, because a guess is not the answer of the service. */
export function planFromReplay(replay: ReplayedPlan, moments: readonly EditorialMoment[]): Plan {
  const shots = replay.shots.map(({ hash, from_us, length_us }, i) => {
    const span = { start_us: from_us, end_us: from_us + length_us }
    const files = moments.filter(m => m.hash === hash)
    if (!files.length) throw new Error(`The saved plan does not fit: the file of shot ${i + 1} is not in this project.`)
    const moment = files.reduce((a, b) => overlapUs(b.room, span) > overlapUs(a.room, span) ? b : a)
    if (!moment.still && overlapUs(moment.room, span) < length_us - ROUNDING_US) throw new Error(`The saved plan does not fit: the range of shot ${i + 1} is not in one shot of this file.`)
    return { moment: moment.id, from_us, length_us }
  })
  return { title: replay.title, story: replay.story, look: replay.look, shots }
}
