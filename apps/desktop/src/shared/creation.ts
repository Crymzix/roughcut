import { z } from 'zod'
import type { ReviewIssue } from './assistant'

export const CREATION_CHANGED_EVENT = 'creation:changed'
export const CREATION_DROP_EVENT = 'creation:external-drop'

/** The working stages in order. Each one is saved, so a restart continues at the stage that stopped. */
export const CREATION_STAGES = ['importing', 'analyzing', 'profiling', 'selecting', 'building', 'rendering', 'reviewing', 'finishing'] as const
export type CreationStage = (typeof CREATION_STAGES)[number]
export type CreationJobState = 'running' | 'paused' | 'cancelled' | 'failed' | 'ready'

export const PROJECT_TYPES = ['travel', 'family', 'everyday', 'sports', 'adventure', 'vlog', 'food', 'product', 'event', 'scenic', 'mixed'] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export const SHAPES = ['9:16', '16:9', '1:1'] as const
export type Shape = (typeof SHAPES)[number]

export const SHORTEST_VIDEO_S = 3
export const LONGEST_VIDEO_S = 180

/** What the user can change without the timeline. An absent value means that the app decides. */
export const CreationOptions = z.strictObject({
  length_s: z.number().min(SHORTEST_VIDEO_S).max(LONGEST_VIDEO_S).optional(),
  shape: z.enum(SHAPES).optional(),
  /** Below zero is calmer, above zero is faster. */
  pace: z.number().int().min(-3).max(3).default(0),
  people: z.boolean().default(false),
  music: z.boolean().default(true),
  captions: z.boolean().default(false),
  seed: z.number().int().min(0).max(1_000_000).default(0),
})
export type CreationOptions = z.infer<typeof CreationOptions>

export const REFINEMENTS = ['shorter', 'longer', 'faster', 'calmer', 'people', 'variation', 'opening'] as const
export const RefineInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(REFINEMENTS) }),
  z.strictObject({ kind: z.literal('length'), length_s: z.number().min(SHORTEST_VIDEO_S).max(LONGEST_VIDEO_S) }),
  z.strictObject({ kind: z.literal('shape'), shape: z.enum(SHAPES) }),
  z.strictObject({ kind: z.literal('music'), on: z.boolean() }),
  z.strictObject({ kind: z.literal('captions'), on: z.boolean() }),
  z.strictObject({ kind: z.literal('replace'), clip: z.string().min(1).max(64) }),
])
export type RefineInput = z.infer<typeof RefineInput>

export const PathsInput = z.array(z.string().min(1).max(4096)).min(1).max(5000)
export const VersionNameInput = z.string().trim().min(1).max(80)

export type NoteCode = 'length_short' | 'events_missing' | 'no_better_shot' | 'no_long_shot' | 'kept_clips' | 'skipped_files' | 'no_capture_dates' | 'music_short'
export interface CreationNote { code: NoteCode; value: number }

/** What the app measured in the finished video. `lufs` is null for a video without sound. */
export interface CreationReview {
  score: number
  issues: ReviewIssue[]
  lufs: number | null
  peak_db: number | null
  repairs: number
}

export interface CreationVersion {
  id: string
  name: string | null
  number: number
  kind: 'draft' | 'refined' | 'yours'
  made_at: string
  favourite: boolean
  length_us: number
  width: number
  height: number
  clips: number
  /** How many parts of the story the video needs, and how many it does not show. Null without a story. */
  story: { parts: number; missing: number } | null
  preview: string | null
  review: CreationReview | null
  notes: CreationNote[]
  type: ProjectType | null
}

export interface CreationShot {
  id: string
  label: string
  t_start_us: number
  length_us: number
  /** The user made or changed this clip. */
  edited: boolean
  locked: boolean
}

export interface CreationJobView {
  id: string
  state: CreationJobState
  stage: CreationStage
  /** Real counts of this stage, or null when the stage has no count. */
  progress: { done: number; total: number } | null
  error: string | null
  skipped: Array<{ file: string; reason: string }>
  dir: string | null
}

export interface CreationState {
  project_id: string | null
  name: string | null
  dir: string | null
  job: CreationJobView | null
  versions: CreationVersion[]
  /** The version that the timeline shows, or null after a manual edit. */
  current: string | null
  /** The user changed the timeline after the last version. */
  edited: boolean
  /** Media of the project that no version has seen. */
  new_media: number
  /** What the last finished job says about its result. */
  notes: CreationNote[]
  options: CreationOptions
  has_music: boolean
  has_speech: boolean
  /** The clips on the timeline. Empty while the app works. */
  shots: CreationShot[]
  /** The app learned something from the favourites and exports of the user. */
  learned: boolean
  /** Jobs of other projects that stopped before the end. */
  unfinished: CreationJobView[]
}
