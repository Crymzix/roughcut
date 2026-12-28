import { rmSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { utilityProcess } from 'electron'
import type { AiOverview, AiProfile } from '../../shared/ai'
import type { FootageLibrary } from '../library/library'
import type { ModelManager } from '../model-manager'
import { beginModelUse } from '../model-usage'
import { Describer } from './describer'
import { Embedder } from './embedder'
import { LlamaServer } from './llama-server'
import { LocalModels, MOST_MEMORY, type LocalModelsDeps } from './local-models'

export function openLocalModels({ guard, ...deps }: Omit<LocalModelsDeps, 'embedder' | 'describer' | 'chat' | 'use' | 'totalMemoryMiB'> & { guard: ConstructorParameters<typeof Describer>[0] }): LocalModels {
  rmSync(deps.scratch, { recursive: true, force: true })
  return new LocalModels({
    ...deps, use: beginModelUse, totalMemoryMiB: os.totalmem() / 1024 ** 2, describer: new Describer(guard),
    chat: new LlamaServer(guard, ['--jinja', '-c', '24576', '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0'], 180_000),
    embedder: new Embedder(() => {
      const child = utilityProcess.fork(path.join(import.meta.dirname, 'embed.js'), [], { serviceName: 'Footage search model', stdio: 'ignore' })
      return {
        postMessage: message => { child.postMessage(message) },
        onMessage: listener => { child.on('message', listener) },
        onExit: listener => { child.once('exit', listener) },
        kill: () => { child.kill() },
      }
    }),
  })
}

/** The download order: the smallest and most useful first. */
const RECOMMENDED = ['footage-search', 'whisper-large-v3-turbo', 'qwen3-vl-4b'] as const
/** The small speech model gets foreign names wrong, so a better one stays recommended. */
const WEAK = new Set(['whisper-base'])

export async function overviewOf(models: ModelManager, library: FootageLibrary, profile: AiProfile, folder: string): Promise<AiOverview> {
  const view = models.view()
  const memory = os.totalmem()
  const ids = RECOMMENDED.flatMap(id => view.models.find(m => m.id === id) ?? []).filter(m => m.supported && !m.active
    && (m.memoryMiB ?? 0) <= memory / 1024 ** 2 * MOST_MEMORY && (view.active[m.family] === null || WEAK.has(view.active[m.family]!)))
  const disk = await statfs(folder).catch(() => null)
  return {
    profile, layers: library.layers(),
    computer: { chip: os.cpus()[0]?.model ?? '', memory_gib: Math.round(memory / 1024 ** 3), free_disk_gib: disk && Math.round(disk.bavail * disk.bsize / 1024 ** 3) },
    recommended: { ids: ids.map(m => m.id), bytes: ids.reduce((n, m) => n + m.missingBytes, 0) },
  }
}
