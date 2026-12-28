import type { Layer } from './ai'
import type { WatchedNote } from './video'

export const LIBRARY_CHANGED_EVENT = 'library:changed'
export const LIBRARY_SEARCH_LIMIT = 60

export type LibraryOrientation = 'any' | 'portrait' | 'landscape'

export type LibrarySpeech = 'any' | 'with' | 'without'

/** Why a moment is a result. `picture` and `meaning` compare the sense, not the words. */
export type FoundBy = 'label' | 'text' | 'name' | 'picture' | 'speech' | 'description' | 'meaning'

export interface LibraryQuery {
  text: string
  orientation: LibraryOrientation
  /** Leave out black and low-quality moments. A still tripod shot stays. */
  usable_only: boolean
  /** Show one of the moments that look almost the same. */
  hide_similar: boolean
  /** Moments with speech, or without it. A file with no speech analysis counts as without. */
  speech?: LibrarySpeech
}

export interface LibraryMoment {
  media_id: string
  label: string
  kind: 'Video' | 'Image'
  src_start_us: number
  src_end_us: number
  src_keyframe_us: number
  tags: string[]
  text: string[]
  faces: number
  /** Apple's picture score, -1 to 1; null when the helper is not available. */
  quality: number | null
  flags: string[]
  score: number
  /** The best moment with almost the same picture, as `media_id:src_start_us`; null for that one itself. */
  similar_to: string | null
  /** What the query matched: a tag, a word in the picture, or the file name. */
  matched: string[]
  found_by: FoundBy[]
  /** What a local model saw, or null without that analysis. The model can be wrong. */
  shows: { text: string; shot: string; opening: number; ending: number } | null
  /** What an online video model saw and heard, or null when the user did not send this clip. */
  watched: WatchedNote | null
  /** The words that a person says in this moment, or null. */
  says: string | null
}

export interface LibrarySearchResult { total: number; hidden_similar: number; moments: LibraryMoment[] }

export interface LibraryStatus {
  /** Video and image items of the open project. */
  total: number
  analyzed: number
  queued: number
  /** One step is the first analysis of a file, or one more layer for it. */
  steps_done: number
  steps_left: number
  running: { label: string; layer: Layer | null } | null
  failed: Array<{ label: string; layer: Layer | null; error: string }>
  /** Analyzed files that the installed models can add more to. */
  improvable: number
  /** False where this system has no picture labels; search then uses names and measurements only. */
  labels_available: boolean
}
