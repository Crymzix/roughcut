import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { BRAND } from '../../shared/brand'
import type { ProviderId } from '../../shared/assistant'
import { hasStoredKey, loadAllKeys, setKey } from '../keys'
import type { FootageLibrary } from '../library/library'
import type { TsActorHost } from '../state/ts-actor-host'
import { editorAdapter } from './adapter'
import { Assistant } from './assistant'
import { openProvider } from './providers'
import { AssistantStore } from './store'

const keyTag = (id: ProviderId) => `assistant:${id}`

export function openAssistant({ dir, host, library, send }: {
  dir: string
  host: Pick<TsActorHost, 'actor' | 'agent' | 'openedProject'>
  library: () => FootageLibrary | null
  send: (event: string, payload: unknown) => void
}): Assistant {
  mkdirSync(dir, { recursive: true })
  const store = new AssistantStore(path.join(dir, 'assistant.db'))
  return new Assistant({
    store, library, send,
    editor: editorAdapter({ actor: () => host.actor, client: BRAND.name, provenance: store }),
    project: () => host.openedProject() ? host.actor.snapshot().project_id : null,
    provider: openProvider,
    hasKey: id => hasStoredKey(keyTag(id)),
    key: id => loadAllKeys()[keyTag(id)] ?? null,
    setKey: (id, key) => setKey(keyTag(id), key),
    track: (tool, args, read, work) => host.agent.run('assistant', BRAND.name, tool, args, read, work),
  })
}
