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

/** The ways to tell the same footage. `journey` is the usual one for the type of the project. */
export const DIRECTIONS = ['journey', 'rise', 'people', 'scenery', 'contrast', 'chapters'] as const
export type DirectionId = (typeof DIRECTIONS)[number]

export const SHORTEST_VIDEO_S = 3
export const LONGEST_VIDEO_S = 300

/** What the user can change without the timeline. An absent value means that the app decides. */
export const LOOK_IDS = ['natural', 'cinematic', 'documentary', 'vivid', 'film'] as const
export type LookId = (typeof LOOK_IDS)[number]
/** What each look adds to a clip, as normal effects that the user can change. `natural` adds nothing. */
export const LOOKS = {
  natural: {},
  cinematic: { contrast: 12, highlights: -18, saturation: -8 },
  documentary: { contrast: 5, saturation: -12 },
  vivid: { contrast: 8, saturation: 18 },
  film: { contrast: -8, highlights: -25, saturation: -14 },
} as const satisfies Record<LookId, Partial<Record<'contrast' | 'highlights' | 'saturation', number>>>
export const LONGEST_TITLE = 80
export const MOST_LINES = 24
export const LONGEST_LINE = 300

/** One sentence of the user's story. With a sound, a voice speaks it in the video. */
export const StoryLine = z.strictObject({
  text: z.string().trim().min(1).max(LONGEST_LINE),
  voice: z.strictObject({ media_id: z.string().min(1).max(64), length_us: z.number().int().positive(),
    /** A voice service made it from the text, so new text needs a new voice. */
    made: z.boolean().default(false) }).nullable().default(null),
})
export type StoryLine = z.infer<typeof StoryLine>
export const StoryLines = z.array(StoryLine).max(MOST_LINES)

export const CreationOptions = z.strictObject({
  length_s: z.number().min(SHORTEST_VIDEO_S).max(LONGEST_VIDEO_S).optional(),
  shape: z.enum(SHAPES).optional(),
  /** Below zero is calmer, above zero is faster. */
  pace: z.number().int().min(-3).max(3).default(0),
  people: z.boolean().default(false),
  music: z.boolean().default(true),
  captions: z.boolean().default(false),
  /** Correct the shake of the camera. */
  steady: z.boolean().default(true),
  direction: z.enum(DIRECTIONS).optional(),
  look: z.enum(LOOK_IDS).optional(),
  /** The words of the user. The app never writes a title. */
  title: z.string().max(LONGEST_TITLE).optional(),
  /** The story in the words of the user. The app finds the shots for each sentence. */
  told: StoryLines.optional(),
  seed: z.number().int().min(0).max(1_000_000).default(0),
  /** The rhythm of a reference video. Without it, the app decides. */
  style: z.strictObject({ id: z.string().min(1).max(64), intensity: z.number().min(0).max(1) }).optional(),
})
export type CreationOptions = z.infer<typeof CreationOptions>

export const REFINEMENTS = ['opening', 'ending', 'shorter', 'longer', 'faster', 'calmer', 'people', 'variation'] as const
export const RefineInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(REFINEMENTS) }),
  z.strictObject({ kind: z.literal('length'), length_s: z.number().min(SHORTEST_VIDEO_S).max(LONGEST_VIDEO_S) }),
  z.strictObject({ kind: z.literal('shape'), shape: z.enum(SHAPES) }),
  z.strictObject({ kind: z.literal('direction'), direction: z.enum(DIRECTIONS) }),
  z.strictObject({ kind: z.literal('music'), on: z.boolean() }),
  z.strictObject({ kind: z.literal('captions'), on: z.boolean() }),
  z.strictObject({ kind: z.literal('steady'), on: z.boolean() }),
  z.strictObject({ kind: z.literal('look'), look: z.enum(LOOK_IDS) }),
  z.strictObject({ kind: z.literal('title'), text: z.string().trim().max(LONGEST_TITLE) }),
  z.strictObject({ kind: z.literal('told'), lines: StoryLines }),
  z.strictObject({ kind: z.literal('replace'), clip: z.string().min(1).max(64) }),
  z.strictObject({ kind: z.literal('style'), id: z.string().min(1).max(64).nullable(), intensity: z.number().min(0).max(1).default(1) }),
])
export type RefineInput = z.infer<typeof RefineInput>

export const PathsInput = z.array(z.string().min(1).max(4096)).min(1).max(5000)
export const PathInput = z.string().min(1).max(4096)
export const VersionNameInput = z.string().trim().min(1).max(80)

export type NoteCode = 'length_short' | 'events_missing' | 'no_better_shot' | 'no_long_shot' | 'kept_clips' | 'skipped_files' | 'no_capture_dates' | 'music_short' | 'not_directed' | 'subject_unknown' | 'line_unseen'
export interface CreationNote { code: NoteCode; value: number }

export type EditorialSeverity = 'critical' | 'high' | 'medium' | 'low'
export const EDITORIAL_CODES = ['missing_event', 'cut_action', 'cut_speech', 'lost_subject', 'jump_cut', 'opposing_pans', 'same_scene', 'weak_opening', 'weak_ending'] as const
export interface EditorialFinding {
  code: (typeof EDITORIAL_CODES)[number]
  severity: EditorialSeverity
  start_us: number
  end_us: number
  layer_ids: string[]
  value: number
}
/** What a model said after it watched the finished video. The user asks for it. */
export interface WatchedReport {
  reviewer: string
  at: string
  sections: Array<{ mark: string; start_us: number; end_us: number; summary: string; opening: string; pace: string; sound: string; faults: Array<{ at_us: number; fault: string; advice: string }> }>
}

/** Why the app changed the cut of the director. */
export const PLAN_CHANGES = ['unusable', 'repeat', 'crop', 'saturated', 'added', 'whole_words', 'shorter', 'rhythm', 'not_wanted'] as const
export type PlanChange = (typeof PLAN_CHANGES)[number]

export const SOUND_CODES = ['unexpected_silence', 'excessive_silence', 'missing_soundtrack', 'dialogue_interrupted', 'abrupt_audio_cut', 'music_ends_early', 'inconsistent_dialogue_level', 'excessive_music', 'inaudible_dialogue', 'ambient_discontinuity', 'source_audio_missing', 'audio_video_desync', 'broken_music', 'stray_voice'] as const
/** `value` is seconds, a share in percent, a count, decibels or milliseconds, as the code needs. */
export interface SoundFinding { code: (typeof SOUND_CODES)[number]; severity: EditorialSeverity; start_us: number; end_us: number; value: number }
export type SilenceReason = 'pause' | 'muted' | 'no_music' | 'no_source_sound' | 'not_used' | 'quiet_source' | 'music_ended' | 'source_missing'
export interface SoundInterval { start_us: number; end_us: number; kind: 'dialogue' | 'music' | 'ambience' | 'silence' | 'unknown'; expected: boolean; reason?: SilenceReason }
/** What a listener hears. `missing_us` is the silence that nobody chose. */
export interface SoundReview {
  total_us: number; audible_us: number; silent_us: number; missing_us: number; longest_silence_us: number
  dialogue_us: number; music_us: number; ambience_us: number
  abrupt: number
  intervals: SoundInterval[]
  /** False when the app knows only the timeline and not the finished video. */
  measured: boolean
  confidence: number
  findings: SoundFinding[]
}

export type PartState = 'good' | 'fair' | 'poor' | 'unknown'
export const READINESS_PARTS = ['picture', 'motion', 'opening', 'ending', 'story', 'variety', 'cuts', 'speech', 'sound'] as const
export const READINESS_REASONS = ['empty', 'black', 'poor_pictures', 'lost_subject', 'mostly_photos', 'little_movement', 'weak_opening', 'plain_opening', 'weak_ending', 'missing_events', 'repeated', 'long_run', 'one_file', 'rough_cuts', 'unclear_speech', 'silent_parts', 'broken_music', 'stray_voice', 'no_sound', 'too_quiet', 'clipped', 'source_missing'] as const
export type ReadinessReason = (typeof READINESS_REASONS)[number]
export const READINESS = ['ready', 'needs_review', 'needs_work', 'insufficient_material', 'unknown'] as const
export interface ReadinessPart { id: (typeof READINESS_PARTS)[number]; state: PartState; confidence: number; reasons: Array<{ code: ReadinessReason; value: number }> }
/** If one video is good enough to show to other people, without a look at another version. It comes from measurements and not from a person. */
export interface Readiness { status: (typeof READINESS)[number]; parts: ReadinessPart[]; basis: 'measured' }

/** What the app measured in the finished video. `lufs` is null for a video without sound. */
export interface CreationReview {
  score: number
  issues: ReviewIssue[]
  lufs: number | null
  peak_db: number | null
  repairs: number
  /** Facts about the story and the cuts. Absent in the versions of an older app. */
  editorial?: EditorialFinding[]
  sound?: SoundReview
  readiness?: Readiness
}

export interface CreationVersion {
  id: string
  name: string | null
  number: number
  /** `enhanced` is a version that the app made after it looked deeper into the footage. */
  kind: 'draft' | 'refined' | 'enhanced' | 'yours'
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
  watched: WatchedReport | null
  notes: CreationNote[]
  type: ProjectType | null
  direction: DirectionId | null
  /** The idea of the video service for this cut, or null when the app chose the shots. */
  directed: string | null
  /** What the app changed in the cut of the director, with the number of shots. Null when the app took the cut as it is. */
  adjusted: Array<{ code: PlanChange; count: number }> | null
  /** The cut comes from an old answer of the video service. Only a test has it. */
  replayed: boolean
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
  /** The app improves the video by itself. The user can go on with the version that is there. */
  background: boolean
}

export const COMPARISON_REASONS = ['empty', 'black', 'silent', 'clipped', 'lost_edits', 'wrong_length', 'length_impossible', 'not_measured', 'repairs_first', 'more_story', 'less_story', 'cleaner_cuts', 'rougher_cuts', 'stronger_opening', 'weaker_opening', 'stronger_ending', 'weaker_ending', 'keeps_subject', 'loses_subject', 'better_level', 'worse_level', 'more_sound', 'less_sound', 'too_close'] as const
export type ComparisonReason = (typeof COMPARISON_REASONS)[number]
/** What the measurements say about the version from the second look next to the video of the user. Null: they do not show which one is better. */
export interface Comparison { recommended: string | null; confidence: 'low' | 'medium' | 'high'; reasons: ComparisonReason[] }

export type StudyStep = 'looking' | 'watching' | 'directing' | 'story' | 'improving' | 'reviewing'
/** The second look at the footage, after the first video is ready. */
export interface StudyView {
  state: 'running' | 'ready' | 'nothing_better' | 'failed' | 'cancelled'
  step: StudyStep | null
  progress: { done: number; total: number } | null
  /** The version from this look. */
  version: string | null
  comparison: Comparison | null
  /** Why the video service did not direct this version, although the user allows it. */
  trouble: string | null
}

/** A saved rhythm. It holds measurements only, and nothing of the picture or the sound. */
export interface StyleView { id: string; name: string; shots: number; shot_us: number; opening_us: number }

export type LearnedTopic = 'pace' | 'length' | 'music' | 'captions' | 'opening_people' | 'opening_motion' | `shape:${Shape}`
/** Something that the app learned and uses. A null type counts for all types. */
export interface LearnedFact {
  type: ProjectType | null
  topic: LearnedTopic
  more: boolean
  times: number
  /** A part comes from an older version of the app, which did not count. */
  earlier: boolean
}

export interface CreationState {
  project_id: string | null
  name: string | null
  dir: string | null
  job: CreationJobView | null
  versions: CreationVersion[]
  study: StudyView | null
  /** The ways to tell this footage that differ from each other. */
  directions: DirectionId[]
  /** The most that a look of the video service at this version costs, or null when the user does not allow it. */
  watch_usd: number | null
  /** What the video service costs as the director of this video. Null without videos in the project. */
  director: { on: boolean; seconds: number; about_usd: number; most_usd: number } | null
  /** The video service looks at the video now. */
  watching: boolean
  /** The version that the timeline shows, or null after a manual edit. */
  current: string | null
  /** The user changed the timeline after the last version. */
  edited: boolean
  /** Media of the project that no version has seen. */
  new_media: number
  /** What the last finished job says about its result. */
  notes: CreationNote[]
  options: CreationOptions
  /** The sentences of the user, also before a video uses them. */
  story_lines: StoryLine[]
  has_music: boolean
  /** The folder with music that the user chose, or null. */
  music_folder: string | null
  has_speech: boolean
  /** The clips on the timeline. Empty while the app works. */
  shots: CreationShot[]
  /** The app corrected the shake of the camera in this video. */
  steadied: boolean
  /** The current version uses a style, also when that style is deleted now. */
  styled: boolean
  styles: StyleView[]
  /** `changes` is the number of saved changes, also when they are too few to use. */
  learning: { on: boolean; changes: number; facts: LearnedFact[] }
  /** Jobs of other projects that stopped before the end. */
  unfinished: CreationJobView[]
}
