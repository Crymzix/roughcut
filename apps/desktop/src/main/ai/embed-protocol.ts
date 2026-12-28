export const SIDE = 224

export interface EmbedFiles { pictures: string; captions: string; captionTokens: string; sentences: string; sentenceTokens: string }
export type EmbedAsk =
  | { kind: 'pictures'; pixels: Uint8Array }
  /** `caption` finds pictures. `query` finds text, and `passage` is the text to find. */
  | { kind: 'caption' | 'query' | 'passage'; texts: string[] }
export interface EmbedRequest { id: number; files: EmbedFiles; ask: EmbedAsk }
export type EmbedAnswer = { id: number; vectors: Float32Array } | { id: number; error: string }

/** The rows of a table of vectors that the worker sent as one array. */
export function rowsOf(vectors: Float32Array, count: number): Float32Array[] {
  if (count === 0) return []
  const size = vectors.length / count
  if (!Number.isInteger(size) || size === 0) throw new Error('The search model gave an incomplete answer.')
  return Array.from({ length: count }, (_, i) => vectors.subarray(i * size, (i + 1) * size))
}
