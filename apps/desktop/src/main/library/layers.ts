import { createHash } from 'node:crypto'
import type { Layer } from '../../shared/ai'
import type { LibraryAi } from '../ai/local-models'
import type { Description } from '../ai/describer'
import { NO_SPEECH, type Speech } from '../ai/speech'
import type { MediaItem } from '../state/model'
import type { LibraryDeps } from './library'
import { alike, vectorOf } from './similar'
import { ANALYSIS_VERSION, type LayerJob, type LayerRow, type StoredSegment } from './store'
import { isUsable } from './usable'

/** The search needs a picture for about each three seconds; a longer moment changes more. */
const SAMPLE_US = 3_000_000
const MOST_SAMPLES = 3
const FRAMES_IN_ONE_STEP = 24

export interface PicturesBody { at: number[] }
/** `shows` is null for a moment that is too poor to describe. Equal views in one file share one description. */
export interface DescriptionBody { moments: Array<{ start_us: number; end_us: number; shows: Description | null }> }
export interface MeaningBody { of: Array<{ start_us: number; end_us: number; from: 'speech' | 'description'; text: string }> }

export const samplesOf = ({ start_us, end_us }: { start_us: number; end_us: number }, most = MOST_SAMPLES): number[] => {
  const count = Math.max(1, Math.min(most, Math.ceil((end_us - start_us) / SAMPLE_US)))
  return Array.from({ length: count }, (_, i) => Math.round(start_us + ((end_us - start_us) * (2 * i + 1)) / (2 * count)))
}

const words = (d: Description): string => [d.text, d.setting, ...d.activities, ...d.objects].filter(Boolean).join('. ')

type Maker = Pick<LayerRow, 'layer' | 'made_by' | 'made_at'>

/** The name of the result that the current models make for one file, or null when this step cannot run. */
export function wantedMaker(ai: Pick<LibraryAi, 'route' | 'picturesPerDescription'>, layer: Layer, rows: readonly Maker[]): string | null {
  const route = ai.route(layer)
  if (!route.ready) return null
  if (layer === 'speech') return route.maker
  if (layer === 'pictures') return `${route.maker}/a${ANALYSIS_VERSION}`
  if (layer === 'meaning') {
    const input = rows.filter(r => r.layer === 'speech' || r.layer === 'description').map(r => `${r.made_by}@${r.made_at}`).sort()
    return input.length ? `${route.maker}/${createHash('sha256').update(input.join('\n')).digest('hex').slice(0, 12)}` : null
  }
  const maker = `${route.maker}/a${ANALYSIS_VERSION}/p`
  const have = rows.find(r => r.layer === 'description')?.made_by
  const pictures = ai.picturesPerDescription()
  return have?.startsWith(maker) && Number(have.slice(maker.length)) >= pictures ? have : maker + pictures
}

export async function makeLayer(
  { ai, frames }: Pick<LibraryDeps, 'frames'> & { ai: LibraryAi }, { layer }: LayerJob, item: MediaItem,
  segments: readonly StoredSegment[], rows: readonly LayerRow[], check: () => void, signal: AbortSignal,
): Promise<{ body: unknown; vectors: Float32Array[] | null }> {
  const withFrames = async <T>(times: number[], look: (files: string[]) => Promise<T>): Promise<T> => {
    const { files, dispose } = await frames(item, times)
    try { check(); return await look(files) } finally { await dispose() }
  }
  switch (layer) {
    case 'pictures': {
      const at = item.kind === 'Image' ? [0] : segments.flatMap(s => samplesOf(s))
      const vectors: Float32Array[] = []
      for (let i = 0; i < at.length; i += FRAMES_IN_ONE_STEP) {
        vectors.push(...await withFrames(at.slice(i, i + FRAMES_IN_ONE_STEP), files => ai.pictures(files)))
        check()
      }
      return { body: { at } satisfies PicturesBody, vectors }
    }
    case 'speech':
      return { body: item.kind === 'Video' && item.metadata.audio ? await ai.speech(item.path_abs, signal) : NO_SPEECH, vectors: null }
    case 'description': {
      const leaders: Array<{ print: Int8Array | null; shows: Description }> = []
      const moments: DescriptionBody['moments'] = []
      for (const s of segments) {
        let shows: Description | null = null
        if (isUsable(s)) {
          const print = vectorOf(s.print)
          const same = leaders.find(l => alike(l.print, print))
          if (same) shows = same.shows
          else {
            const most = ai.picturesPerDescription()
            const times = item.kind === 'Image' ? [0] : most === 1 ? [s.keyframe_us] : samplesOf(s, most)
            shows = await withFrames(times, files => ai.describe(files, signal))
            check()
            leaders.push({ print, shows })
          }
        }
        moments.push({ start_us: s.start_us, end_us: s.end_us, shows })
      }
      return { body: { moments } satisfies DescriptionBody, vectors: null }
    }
    case 'meaning': {
      const speech = rows.find(r => r.layer === 'speech')?.body as Speech | undefined
      const description = rows.find(r => r.layer === 'description')?.body as DescriptionBody | undefined
      const of: MeaningBody['of'] = [
        ...(speech?.phrases ?? []).map(p => ({ ...p, from: 'speech' as const })),
        ...(description?.moments ?? []).flatMap(m => m.shows ? [{ start_us: m.start_us, end_us: m.end_us, from: 'description' as const, text: words(m.shows) }] : []),
      ]
      return { body: { of } satisfies MeaningBody, vectors: await ai.texts('passage', of.map(o => o.text)) }
    }
  }
}
