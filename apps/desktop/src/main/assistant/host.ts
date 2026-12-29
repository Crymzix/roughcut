import { mkdirSync, promises as fs, rmSync } from 'node:fs'
import path from 'node:path'
import { BRAND } from '../../shared/brand'
import type { ProviderId } from '../../shared/assistant'
import type { VideoModel } from '../../shared/video'
import { hasStoredKey, loadAllKeys, setKey } from '../keys'
import type { FootageLibrary } from '../library/library'
import { checkGeminiKey, geminiVideo, GEMINI_URL } from '../video/gemini'
import { smallVideo } from '../video/small'
import { VideoWatcher } from '../video/watcher'
import type { TsActorHost } from '../state/ts-actor-host'
import { editorAdapter, type EditorAdapter } from './adapter'
import { Assistant, type AssistantDeps } from './assistant'
import type { LocalModels } from '../ai/local-models'
import { compatibleProvider, openProvider } from './providers'
import { cleanStill, readPhoto, stillWidth } from './pictures'
import { AssistantStore } from './store'

const keyTag = (id: ProviderId) => `assistant:${id}`

/** An export that the app needs for itself. It shows no result window. */
export async function renderHidden(host: Pick<TsActorHost, 'exportJobs'>, request: Record<string, unknown>, signal: AbortSignal, progress?: (share: number) => void): Promise<string> {
  const jobs = host.exportJobs!
  const { job_id } = await jobs.start({ preset_id: 'builtin:match', ...request }, true, true)
  const tick = progress && setInterval(() => { try { progress(jobs.status(job_id)?.progress ?? 0) } catch { clearInterval(tick) } }, 400)
  const stop = () => { void jobs.cancel(job_id, { kind: 'app' }).catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  try {
    for (;;) {
      const job = jobs.status(job_id)!
      if (job.state === 'completed') return job.output_path
      if (job.state === 'awaiting_retry') { stop(); throw new Error('The app could not make this video.') }
      if (job.state === 'failed' || job.state === 'cancelled') { signal.throwIfAborted(); throw new Error(job.error?.message ?? 'The export of this video stopped.') }
      await jobs.waitForStateChange(job_id, 60_000)
    }
  } finally { clearInterval(tick); signal.removeEventListener('abort', stop) }
}

/** An export of the timeline in a private folder. */
async function renderTimeline(host: Pick<TsActorHost, 'exportJobs'>, folder: string, start_us: number, end_us: number, signal: AbortSignal): Promise<string> {
  await fs.rm(folder, { recursive: true, force: true })
  await fs.mkdir(folder, { recursive: true })
  return renderHidden(host, { output_path: path.join(folder, `${BRAND.name} check.mp4`), range: { t_start_us: start_us, t_end_us: end_us } }, signal)
}

export function openAssistant({ dir, scratch, refine, videoUrl = GEMINI_URL, director, host, library, local, frame, send }: {
  dir: string
  scratch: string
  refine: AssistantDeps['refine']
  /** Only a test changes it. */
  videoUrl?: string
  /** Only a test changes it. */
  director?: VideoModel['id']
  host: Pick<TsActorHost, 'actor' | 'agent' | 'openedProject' | 'exportJobs'>
  library: () => FootageLibrary | null
  local: () => LocalModels | null
  /** One frame of a media file, as a data URL. */
  frame: (mediaId: string, timeUs: number) => Promise<string>
  send: (event: string, payload: unknown) => void
}): { assistant: Assistant; videos: VideoWatcher; editor: EditorAdapter } {
  mkdirSync(dir, { recursive: true })
  const store = new AssistantStore(path.join(dir, 'assistant.db'))
  const project = () => host.openedProject() ? host.actor.snapshot().project_id : null
  rmSync(scratch, { recursive: true, force: true })
  const key = (id: ProviderId) => loadAllKeys()[keyTag(id)] ?? null
  const videos = new VideoWatcher({
    store, library, send, project, ...(director ? { director } : {}),
    hasKey: () => hasStoredKey(keyTag('gemini')), key: () => key('gemini'),
    service: secret => geminiVideo(secret, videoUrl),
    check: secret => checkGeminiKey(secret, videoUrl),
    small: (file, start, end, signal) => smallVideo(path.join(scratch, 'small'), file, start, end, signal),
    render: (start, end, signal) => renderTimeline(host, path.join(scratch, 'timeline'), start, end, signal),
  })
  const editor = editorAdapter({ actor: () => host.actor, client: BRAND.name, provenance: store })
  const assistant = new Assistant({
    store, library, send, project, videos, editor, refine,
    localModel: () => local()?.chatModel() ?? null,
    provider: (settings, key) => settings.provider !== 'local' ? openProvider(settings, key) : {
      id: 'local',
      turn: request => local()!.chat(server => compatibleProvider('local', server.key, { url: `${server.url}/v1`, host: 'The local model', local: true }).turn(request)),
    },
    pictures: {
      footage: async (mediaId, timeUs) => {
        const item = host.actor.snapshot().media_pool[mediaId]
        return cleanStill(item?.kind === 'Image' ? await readPhoto(item.path_abs) : Buffer.from((await frame(mediaId, timeUs)).split(',')[1]!, 'base64'))
      },
      timeline: async times => {
        const project = host.actor.snapshot()
        const { width, height } = project.compositions[project.root_id]!
        const { frames } = await host.exportJobs!.renderStills({ times_us: [...times], width: stillWidth(width, height), sheet: false })
        const nearest = (t: number) => frames.reduce((best, f) => Math.abs(f.t_us - t) < Math.abs(best.t_us - t) ? f : best)
        return times.map(t => { const f = nearest(t); return { jpeg: f.jpeg!, width: f.width, height: f.height } })
      },
    },
    hasKey: id => hasStoredKey(keyTag(id)),
    key,
    setKey: (id, key) => setKey(keyTag(id), key),
    track: (tool, args, read, work) => host.agent.run('assistant', BRAND.name, tool, args, read, work),
  })
  return { assistant, videos, editor }
}
