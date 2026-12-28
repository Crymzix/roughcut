import { z } from 'zod'

export const ASSISTANT_CHANGED_EVENT = 'assistant:changed'
export const ASSISTANT_DRAFT_EVENT = 'assistant:draft'

export const ASSISTANT_MODES = ['ask', 'plan', 'edit', 'autopilot'] as const
export type AssistantMode = (typeof ASSISTANT_MODES)[number]

export const PROVIDER_IDS = ['local', 'anthropic', 'openai', 'gemini', 'ollama', 'custom'] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

const seconds = z.number().finite().min(0).max(3600)
const id = z.string().min(1).max(64)
const words = (max: number) => z.string().trim().min(1).max(max)

export const ShotPlan = z.strictObject({
  moment: id.describe('A moment id from search_footage.'),
  duration_s: z.number().min(0.4).max(30).describe('Length on the timeline. A longer value than the moment is cut to the moment.'),
  from: z.enum(['start', 'middle', 'end', 'best']).default('start').describe('The part of the moment to use. "best": around best_at_s, when the moment has it.'),
  text: words(120).optional().describe('Short on-screen text for this shot.'),
  why: words(300).describe('One sentence for the user: why this shot is here.'),
})
export const ScenePlan = z.strictObject({
  purpose: words(120).describe('What the scene does, for example hook, arrival, food, ending.'),
  shots: z.array(ShotPlan).min(1).max(40),
})
export const CLIP_SOUNDS = ['keep', 'quiet', 'mute'] as const
const music = id.describe('A music id from describe_footage.')
const clip_sound = z.enum(CLIP_SOUNDS).default('quiet').describe('What happens to the sound of the clips under the music.')
export const MusicPlan = z.strictObject({ music, clip_sound, cut_to_beat: z.boolean().default(true).describe('Move each cut to the nearest beat.') })
export const CreativePlan = z.strictObject({
  title: words(80),
  concept: words(500).describe('The idea of the video in one or two sentences.'),
  length_s: z.number().min(1).max(1800).optional().describe('The total length that the user asked for. Always give it when the user names a length. The app then fits the shots to it.'),
  scenes: z.array(ScenePlan).min(1).max(20),
  music: MusicPlan.optional().describe('Only when the project has a fitting sound file.'),
})
export type CreativePlan = z.infer<typeof CreativePlan>

const clip = id.describe('A clip id from read_timeline.')
const after = id.describe('A clip id, or "start" or "end".')
export const EditCommand = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('remove'), clip }),
  z.strictObject({ op: z.literal('replace'), clip, moment: id, duration_s: ShotPlan.shape.duration_s.optional(), from: ShotPlan.shape.from }),
  z.strictObject({ op: z.literal('insert'), after, moment: id, duration_s: ShotPlan.shape.duration_s, from: ShotPlan.shape.from, text: ShotPlan.shape.text }),
  z.strictObject({ op: z.literal('trim'), clip, from_start_s: seconds.default(0), from_end_s: seconds.default(0) }),
  z.strictObject({ op: z.literal('move'), clip, after }),
  z.strictObject({ op: z.literal('add_text'), clip, text: words(120) }),
  z.strictObject({ op: z.literal('set_text'), text_id: id, text: words(120) }),
  z.strictObject({ op: z.literal('remove_text'), text_id: id }),
  z.strictObject({ op: z.literal('set_music'), music, clip_sound }),
  z.strictObject({ op: z.literal('remove_music') }),
  z.strictObject({ op: z.literal('cut_to_beat') }),
])
export type EditCommand = z.infer<typeof EditCommand>

export const Story = z.strictObject({
  title: words(80),
  hook: words(200).describe('What the first two seconds show, and why a viewer stays.'),
  idea: words(400).describe('The story in one or two sentences.'),
  length_s: z.number().min(5).max(1800),
  moments: z.array(id).min(3).max(6).describe('Moments that this story uses.'),
})
export type Story = z.infer<typeof Story>
export interface StoryView { title: string; hook: string; idea: string; length_s: number; stills: Array<{ media_id: string; src_keyframe_us: number }> }

export const REVIEW_CODES = ['empty', 'gap', 'black', 'poor', 'repeat', 'similar', 'too_short', 'long_shot', 'slow_opening', 'text_fast', 'soft', 'music_short'] as const
export interface ReviewIssue {
  code: (typeof REVIEW_CODES)[number]
  at_us: number
  layer_id: string | null
  /** Seconds, or for `soft` the enlargement. */
  value: number
}

export interface PlanShotView { media_id: string; label: string; src_start_us: number; duration_us: number; text: string | null; why: string }
export interface PlanSceneView { purpose: string; shots: PlanShotView[] }
export type PlanState = 'proposed' | 'applied' | 'declined'

export type NoticeCode = 'stopped' | 'message_limit' | 'month_limit' | 'too_long' | 'refused' | 'cut_off' | 'failed' | 'steps' | 'project_changed'

export type ChatItem =
  | { kind: 'user' | 'assistant'; id: string; text: string }
  | { kind: 'notice'; id: string; code: NoticeCode; detail: string }
  | { kind: 'edit'; id: string; title: string; checkpoint_id: string; changes: EditChanges }
  | { kind: 'stories'; id: string; stories: StoryView[] }
  | { kind: 'review'; id: string; issues: ReviewIssue[] }
  | { kind: 'looked'; id: string; count: number; host: string }
  | { kind: 'watched'; id: string; seconds: number; host: string }
  | { kind: 'plan'; id: string; title: string; concept: string; state: PlanState; duration_us: number; scenes: PlanSceneView[]; music: { label: string; bpm: number | null; on_beat: boolean } | null }

export interface EditChanges { added: number; removed: number; changed: number }

export interface AssistantSettings {
  provider: ProviderId
  model: string
  /** `custom` only. */
  url: string
  /** US dollars for a million tokens. The app knows the Anthropic prices; the user gives the others. */
  input_price: number | null
  output_price: number | null
  message_limit_usd: number
  month_limit_usd: number
}

export type AssistantProblem = 'no_local_model' | 'no_key' | 'no_model' | 'no_price' | 'bad_url' | 'needs_consent' | null

/** `ask`: the user has not decided. */
export type PicturePermission = 'allowed' | 'declined' | 'ask'

export interface AssistantState {
  project_id: string | null
  items: ChatItem[]
  busy: boolean
  /** The tool that runs now, or null while the model writes. */
  step: string | null
  settings: AssistantSettings
  has_key: Record<ProviderId, boolean>
  problem: AssistantProblem
  /** Where a request goes. A loopback host stays on this computer. */
  destination: { host: string; local: boolean } | null
  /** Null while the service is not ready, and for the model on this computer, which reads text only. */
  pictures: PicturePermission | null
  /** The model on this computer that can run the assistant, or null. */
  local_model: string | null
  /** The user allows the video service, which has a cost also when the assistant runs on this computer. */
  videos: boolean
  spent_month_usd: number
  spent_chat_usd: number
}

export const AssistantSettingsInput = z.strictObject({
  provider: z.enum(PROVIDER_IDS),
  model: z.string().trim().max(120),
  url: z.string().trim().max(500),
  input_price: z.number().min(0).max(10_000).nullable(),
  output_price: z.number().min(0).max(10_000).nullable(),
  message_limit_usd: z.number().min(0.01).max(100),
  month_limit_usd: z.number().min(0.01).max(10_000),
})
export const AssistantSendInput = z.strictObject({
  text: words(8000),
  mode: z.enum(ASSISTANT_MODES),
  allow_protected: z.boolean(),
  selection: z.array(z.string().max(64)).max(200),
})
export type AssistantSend = z.infer<typeof AssistantSendInput>

export const ANTHROPIC_MODELS = [
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', input: 4, output: 20 },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', input: 2, output: 10 },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', input: 0.1, output: 0.5 },
] as const
