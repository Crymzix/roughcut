export type ClipTool = 'steady' | 'reframe'
/** Why a clip stays as it is. `own_place`: the user must first allow the app to replace the place or the movement that the clip has. */
export const KEPT_REASONS = ['own_place', 'cropped', 'path', 'too_long', 'changed', 'steady_already', 'too_fast', 'not_sure', 'no_gain', 'fits', 'no_subject', 'no_pictures', 'silent', 'effect_pending', 'level_already'] as const
export type KeptReason = typeof KEPT_REASONS[number]
export type ClipToolAnswer = { kept: KeptReason } | { kept: null }
export type LoudnessAnswer = { kept: KeptReason } | { kept: null; from_lufs: number; to_lufs: number; limited: boolean }
