import type { ModelFamily } from './inference-models'

/** How much work the app does, and where. `local` sends nothing to a cloud service. */
export const AI_PROFILES = ['local', 'balanced', 'maximum', 'fast'] as const
export type AiProfile = (typeof AI_PROFILES)[number]

/** The stored results of the footage analysis that need a model, in the order that they run. */
export const LAYERS = ['pictures', 'speech', 'description', 'meaning'] as const
export type Layer = (typeof LAYERS)[number]
export const LAYER_FAMILY: Record<Layer, ModelFamily> = { pictures: 'search', speech: 'speech', description: 'vlm', meaning: 'search' }

export type LayerOff = 'not_selected' | 'not_installed' | 'online' | 'not_supported' | 'memory' | 'profile'

export interface LayerView {
  layer: Layer
  /** The model that runs this layer now, or null with the cause in `off`. */
  model: string | null
  off: LayerOff | null
  files: number
  average_ms: number | null
}
export interface AiOverview {
  profile: AiProfile
  computer: { chip: string; memory_gib: number; free_disk_gib: number | null }
  layers: LayerView[]
  /** The model ids for this computer that are not in use, and the size of their downloads. */
  recommended: { ids: string[]; bytes: number }
}
