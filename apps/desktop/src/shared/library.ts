export const LIBRARY_CHANGED_EVENT = 'library:changed'
export const LIBRARY_SEARCH_LIMIT = 60

export type LibraryOrientation = 'any' | 'portrait' | 'landscape'

export interface LibraryQuery {
  text: string
  orientation: LibraryOrientation
  /** Leave out black and low-quality moments. A still tripod shot stays. */
  usable_only: boolean
  /** Show one of the moments that look almost the same. */
  hide_similar: boolean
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
}

export interface LibrarySearchResult { total: number; hidden_similar: number; moments: LibraryMoment[] }

export interface LibraryStatus {
  /** Video and image items of the open project. */
  total: number
  analyzed: number
  queued: number
  running: string | null
  failed: Array<{ label: string; error: string }>
  /** False where this system has no picture labels; search then uses names and measurements only. */
  labels_available: boolean
}
