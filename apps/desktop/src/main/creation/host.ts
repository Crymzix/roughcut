import { appendFileSync, existsSync, mkdirSync, readFileSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { effectiveChain } from '../../shared/audioEffects/catalog'
import type { AudioFxSnapshot } from '../../shared/audioEffects/status'
import type { EditorAdapter } from '../assistant/adapter'
import { createNodeAudioFxFs } from '../audioFx/fxPaths'
import { renderHidden } from '../assistant/host'
import { BEAT_RATE, decodeMono, findBeats } from '../library/beats'
import { withSmallCopy } from '../library/small-copy'
import { findShots, type ShotScanner } from '../library/host'
import type { FootageLibrary } from '../library/library'
import type { SoundKinds } from '../library/vision'
import type { MediaItem } from '../state/model'
import type { TsActorHost } from '../state/ts-actor-host'
import { capturedAt } from './capture'
import type { VideoWatcher } from '../video/watcher'
import { measureCamera, remembered } from './camera-motion'
import type { Think } from './director'
import { CreationEngine, ENGINE_PARTS } from './engine'
import { ClipTools, measureLoudness } from './clip-tools'
import { isSound, mediaIn } from './files'
import { measureReference } from './reference'
import { ReplayedPlan } from './replay'
import { measurePreview } from './review'
import { measureVideo } from './signals'
import { sungIn } from './audioRegions'
import { joinSong } from './soundtrack'
import { soundKinds } from './soundKinds'
import { CreationStore } from './store'
import { cleanVoice } from './voice'

const SHORTEST_REFERENCE_SHOT_US = 200_000

type Pool = Parameters<typeof withSmallCopy>[1]
const smallCopyIn = (pool: Pool) => async (item: MediaItem, signal: AbortSignal) => {
  const { path_abs, metadata, decode_route: r } = await withSmallCopy(item, pool, signal)
  const small = r.route === 'bypass' ? null : r.quick_proxy
  return { path_abs, metadata, picture: small && existsSync(small) ? small : path_abs }
}
const cameraIn = (pool: Pool) => {
  const smallOf = smallCopyIn(pool)
  return remembered(async (item, size, start_us, length_us, fps, signal) => measureCamera((await smallOf(item, signal)).picture, size, start_us, length_us, fps, signal))
}

export function openClipTools({ host, editor, library, effects }: {
  host: Pick<TsActorHost, 'actor' | 'openedProject'>
  editor: EditorAdapter
  library: () => FootageLibrary | null
  effects: () => AudioFxSnapshot
}): ClipTools {
  const disk = createNodeAudioFxFs()
  return new ClipTools({
    actor: () => host.actor, editor, loudness: measureLoudness,
    camera: cameraIn(() => host.openedProject() ? host.actor.snapshot().media_pool : null),
    subjects: async (id, start, length) => library()?.subjects(id, start, length) ?? null,
    focus: async (id, times) => library()?.focus(id, times) ?? [],
    heard: (project, layer) => {
      const item = layer.params.kind === 'Audio' ? project.media_pool[layer.params.media] : undefined
      if (!item) return null
      if (!effectiveChain(layer, { duration_us: item.metadata.duration_us }).length) return { file: item.path_abs }
      const state = effects()[layer.id]
      const head = state?.ready && state.ready.sig === state.desired_sig ? disk.readHeader(state.ready.audio_path) : null
      return head ? { file: state!.ready!.audio_path, channels: new DataView(head.buffer, head.byteOffset).getUint32(16, true) } : null
    },
  })
}

export function openCreation({ dir, previews, documents, host, library, editor, send, think, videos, evaluate, holdFullCopies, hear, backend }: {
  dir: string
  previews: string
  documents: () => string
  host: Pick<TsActorHost, 'actor' | 'openedProject' | 'exportJobs' | 'projects' | 'projectStatus' | 'mediaImporter' | 'projectOperationPending'>
  library: () => FootageLibrary | null
  editor: EditorAdapter
  send: (event: string, payload: unknown) => void
  think: () => Think | null
  videos: () => Pick<VideoWatcher, 'mayWatch' | 'mostForVideo' | 'watchVideo' | 'mayDirect' | 'directCost' | 'watchFor' | 'direct'> | null
  /** Only a test build gives it. */
  evaluate?: { log: string; without: string[]; replay?: string } | null
  holdFullCopies: (hold: boolean) => void
  hear: (file: string) => Promise<SoundKinds>
  backend: ShotScanner & { probeMedia(file: string): Promise<string>; hashMediaSource(file: string): Promise<string> }
}): CreationEngine {
  mkdirSync(dir, { recursive: true })
  mkdirSync(previews, { recursive: true })
  const pool = () => host.openedProject() ? host.actor.snapshot().media_pool : null
  const smallOf = smallCopyIn(pool)
  const locked = () => host.exportJobs!.isActive() || !!host.projectOperationPending?.()
  return new CreationEngine({
    store: new CreationStore(path.join(dir, 'creation.db')), library, editor, send, previews, locked, holdFullCopies, think,
    watch: () => {
      const v = videos()
      return v?.mayWatch() ? { most_usd: us => v.mostForVideo(us), look: (us, mark, known, signal) => v.watchVideo(us, mark, known, signal) } : null
    },
    director: () => {
      const v = videos()
      return v?.mayDirect() ? { watch: (hashes, signal, progress) => v.watchFor(hashes, signal, progress), ask: (prompt, schema, video, signal) => v.direct(prompt, schema, video, signal) } : null
    },
    directorCost: (hashes, length_us) => { const v = videos(); return v && { on: v.mayDirect(), ...v.directCost(hashes, length_us) } },
    ...(evaluate?.replay ? { replay: ReplayedPlan.parse(JSON.parse(readFileSync(evaluate.replay, 'utf8'))) } : {}),
    ...(evaluate ? { without: new Set(ENGINE_PARTS.filter(p => evaluate.without.includes(p))), record: (entry: Record<string, unknown>) => { appendFileSync(evaluate.log, `${JSON.stringify(entry)}\n`) } } : {}),
    project: () => host.openedProject() ? host.actor.snapshot() : null,
    dir: () => host.openedProject()?.dir ?? null,
    parentFolder: () => host.projectStatus().default_parent_folder ?? documents(),
    createProject: args => host.projects.create(args),
    setCanvas: patch => {
      const answer = host.actor.mcpCall('update_composition', JSON.stringify({ patch }))
      if (!answer.ok) throw new Error(answer.error.message)
    },
    joinSong: (item, parts, signal) => joinSong({ file: item.path_abs, label: item.label ?? path.basename(item.path_abs) }, parts, path.join(previews, 'music'), signal),
    cleanVoice: (sound, signal) => cleanVoice(sound, path.join(previews, 'voices'), signal),
    importFile: async file => (await host.mediaImporter.ensureImported(file, { mayLink: !['music', 'voices'].some(d => file.startsWith(path.join(previews, d))) })).mediaId,
    measure: async (item, signal) => {
      const { path_abs, metadata, picture } = await smallOf(item, signal)
      const [signals, kinds] = await Promise.all([measureVideo(picture, metadata.audio ? path_abs : null, signal), metadata.audio ? soundKinds(path_abs, hear, signal) : null])
      return { ...signals, kinds }
    },
    camera: cameraIn(pool),
    measureReference: (file, signal) => measureReference(file, {
      probe: async f => JSON.parse(await backend.probeMedia(f)) as MediaItem, hash: f => backend.hashMediaSource(f), shots: item => findShots(backend, item, SHORTEST_REFERENCE_SHOT_US),
    }, signal),
    captured: capturedAt, sound: item => decodeMono(item.path_abs),
    songs: { files: async folder => (await mediaIn([folder])).files.filter(isSound), hash: f => backend.hashMediaSource(f), samples: decodeMono, beats: findBeats, rate: BEAT_RATE,
      sung: async file => sungIn(await soundKinds(file, hear, new AbortController().signal)) },
    check: async (file, signal) => { const facts = await measurePreview(file, signal); return { ...facts, kinds: facts.lufs === null ? null : await soundKinds(file, hear, signal) } },
    render: async (file, height, signal, progress) => {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await renderHidden(host, { output_path: file, settings: { resolution_height: height } }, signal, progress)
    },
    exists: existsSync,
    removeFile: file => fs.rm(file, { force: true }),
  })
}
