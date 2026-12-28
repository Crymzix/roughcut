import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { BRAND } from '../../shared/brand'
import type { ProviderId } from '../../shared/assistant'
import { hasStoredKey, loadAllKeys, setKey } from '../keys'
import type { FootageLibrary } from '../library/library'
import type { TsActorHost } from '../state/ts-actor-host'
import { editorAdapter } from './adapter'
import { Assistant } from './assistant'
import type { LocalModels } from '../ai/local-models'
import { compatibleProvider, openProvider } from './providers'
import { cleanStill, readPhoto, stillWidth } from './pictures'
import { AssistantStore } from './store'

const keyTag = (id: ProviderId) => `assistant:${id}`

export function openAssistant({ dir, host, library, local, frame, send }: {
  dir: string
  host: Pick<TsActorHost, 'actor' | 'agent' | 'openedProject' | 'exportJobs'>
  library: () => FootageLibrary | null
  local: () => LocalModels | null
  /** One frame of a media file, as a data URL. */
  frame: (mediaId: string, timeUs: number) => Promise<string>
  send: (event: string, payload: unknown) => void
}): Assistant {
  mkdirSync(dir, { recursive: true })
  const store = new AssistantStore(path.join(dir, 'assistant.db'))
  return new Assistant({
    store, library, send,
    editor: editorAdapter({ actor: () => host.actor, client: BRAND.name, provenance: store }),
    project: () => host.openedProject() ? host.actor.snapshot().project_id : null,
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
    key: id => loadAllKeys()[keyTag(id)] ?? null,
    setKey: (id, key) => setKey(keyTag(id), key),
    track: (tool, args, read, work) => host.agent.run('assistant', BRAND.name, tool, args, read, work),
  })
}
