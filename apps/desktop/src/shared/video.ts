import { z } from 'zod'
import type { PicturePermission } from './assistant'

export const VIDEO_CHANGED_EVENT = 'video:changed'

/** US dollars for a million tokens. The output price includes the thoughts of the model. */
export const VIDEO_MODELS = [
  { id: 'gemini-helium', name: 'Gemini Helium', input: 1.5, output: 7.5 },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', input: 0.3, output: 2.5 },
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', input: 3, output: 15 },
] as const
export type VideoModel = (typeof VIDEO_MODELS)[number]
export const VideoModelId = z.enum(VIDEO_MODELS.map(m => m.id) as [VideoModel['id'], ...VideoModel['id'][]])

/** The model that plans the cut and watches the draft. */
export const DIRECTOR_MODEL = 'gemini-4-neon' satisfies VideoModel['id']

/** What the video model saw and heard in one moment. It can be wrong. */
export interface WatchedNote {
  text: string
  sound: string
  /** A fault such as a shake or a finger on the lens, or empty. */
  problem: string
  best_us: number
  opening: number
  ending: number
}

export type WatchEnd = 'stopped' | 'month_limit' | 'project_changed' | 'service' | 'failed'

export interface VideoState {
  host: string
  permission: PicturePermission
  has_key: boolean
  model: VideoModel['id']
  /** The service directs each new automatic video. */
  directs: boolean
  /** The cost of a video of 30 seconds from 10 minutes of new footage. */
  example: { about_usd: number; most_usd: number }
  /** Analyzed clips that the model has not watched. */
  left: { clips: number; seconds: number; about_usd: number; most_usd: number }
  watched_clips: number
  running: { label: string; done: number; total: number } | null
  /** Why the last run ended early, or null. */
  ended: { code: WatchEnd; detail: string } | null
  failed: Array<{ label: string; error: string }>
}
