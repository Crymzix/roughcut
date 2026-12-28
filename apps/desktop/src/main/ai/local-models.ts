import { randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { LAYER_FAMILY, type AiProfile, type Layer, type LayerOff } from '../../shared/ai'
import { CONTENT_CATALOG } from '../../shared/content-catalog'
import type { ModelFamily, ModelProfile } from '../../shared/inference-models'
import type { Vision } from '../library/vision'
import { DESCRIBE_PROMPT_VERSION, type Describer, type Description } from './describer'
import type { LlamaFiles, LlamaServer } from './llama-server'
import { rowsOf, SIDE, type EmbedFiles } from './embed-protocol'
import type { Embedder } from './embedder'
import { transcribe, type Speech, type SpeechFiles } from './speech'

/** Raise the number of a layer when its stored form or its method changes. */
const PIPELINE: Record<Layer, number> = { pictures: 1, speech: 1, description: DESCRIBE_PROMPT_VERSION, meaning: 1 }
const DESCRIBE_SIDE = 640
const ANSWER_LIMIT_MS = 180_000
/** A blue square, for a test of the description model. */
const TEST_PICTURE = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMgD/2wBDAAg+Pkk+SVVVVVVVVWRdZGhoaGRkZGRoaGhwcHCDg4NwcHBoaHBwfHyDg4+Tj4eHg4eTk5ubm7q6srLZ2eD/////xABMAAEBAAAAAAAAAAAAAAAAAAAABQEBAQAAAAAAAAAAAAAAAAAAAAYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCABAAEADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCeArUiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//2Q=='
/** The other half stays free for the editor and the system. */
export const MOST_MEMORY = 0.5

export type Route =
  | { ready: true; model: string; name: string; maker: string }
  | { ready: false; model: string | null; off: LayerOff }

export interface LibraryAi {
  route(layer: Layer): Route
  /** The pictures for one description: more of them show more of the movement. */
  picturesPerDescription(): number
  /** Free the models that this layer does not use. Null frees all. */
  settle(layer: Layer | null): void
  pictures(files: readonly string[]): Promise<Float32Array[]>
  texts(kind: 'caption' | 'query' | 'passage', texts: readonly string[]): Promise<Float32Array[]>
  speech(media: string, signal: AbortSignal): Promise<Speech>
  describe(files: readonly string[], signal: AbortSignal): Promise<Description>
}

export interface LocalModelsDeps {
  active: (family: ModelFamily) => ModelProfile | null
  /** Where a catalog item is, or null when it is not installed. */
  installed: (id: string) => string | null
  profile: () => AiProfile
  totalMemoryMiB: number
  vision: Vision
  embedder: Embedder
  describer: Describer
  /** The same model with a longer context, for the assistant. */
  chat: LlamaServer
  scratch: string
  /** Hold the model files, so the user cannot remove them during the work. */
  use: () => () => void
}

const SEARCH_ITEMS = { pictures: 'siglip2-vision', captions: 'siglip2-text', captionTokens: 'siglip2-tokenizer', sentences: 'e5-small-text', sentenceTokens: 'e5-small-tokenizer' } as const

/** A catalog model by its file versions, and another model by its verified files. */
function versionOf(p: ModelProfile): string {
  if (p.custom || p.local) return (p.verificationFingerprint ?? 'custom').slice(0, 12)
  return p.artifacts.map(id => CONTENT_CATALOG.find(c => c.id === id)?.version.slice(0, 8) ?? '').join('.')
}

/** Chooses the local model for each analysis step, and runs it. It has no way to an online service. */
export class LocalModels implements LibraryAi {
  private large: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LocalModelsDeps) {}

  route(layer: Layer): Route {
    const p = this.deps.active(LAYER_FAMILY[layer])
    if (!p) return { ready: false, model: null, off: 'not_selected' }
    const no = (off: LayerOff): Route => ({ ready: false, model: p.name, off })
    if (p.locality === 'online') return no('online')
    if (p.backend === 'funasr' || (layer !== 'speech' && !this.deps.vision.available())) return no('not_supported')
    if (!this.filesOf(p)) return no('not_installed')
    if ((p.memoryMiB ?? 0) > this.deps.totalMemoryMiB * MOST_MEMORY) return no('memory')
    if (layer === 'description' && this.deps.profile() === 'fast') return no('profile')
    return { ready: true, model: p.id, name: p.name, maker: `${p.id}@${versionOf(p)}/${PIPELINE[layer]}` }
  }

  picturesPerDescription(): number { return this.deps.profile() === 'maximum' ? 3 : 1 }

  settle(layer: Layer | null): void {
    if (layer !== 'description') this.deps.describer.unload()
    if (layer === 'description') this.deps.chat.unload()
    if (layer === null || layer === 'description') this.deps.embedder.rest()
  }

  async pictures(files: readonly string[]): Promise<Float32Array[]> {
    if (files.length === 0) return []
    const pixels = await this.deps.vision.pixels(files, SIDE)
    return rowsOf(await this.work(() => this.deps.embedder.run(this.search(), { kind: 'pictures', pixels })), files.length)
  }

  async texts(kind: 'caption' | 'query' | 'passage', texts: readonly string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return []
    return rowsOf(await this.work(() => this.deps.embedder.run(this.search(), { kind, texts: [...texts] })), texts.length)
  }

  async speech(media: string, signal: AbortSignal): Promise<Speech> {
    const folder = path.join(this.deps.scratch, randomUUID())
    await fs.mkdir(folder, { recursive: true })
    try { return await this.work(() => transcribe(this.need('speech') as SpeechFiles, media, folder, signal)) }
    finally { await fs.rm(folder, { recursive: true, force: true }) }
  }

  async describe(files: readonly string[], signal: AbortSignal): Promise<Description> {
    const pictures = await this.deps.vision.jpeg(files, DESCRIBE_SIDE)
    return this.alone(this.deps.chat, () => this.deps.describer.describe(this.need('vlm') as LlamaFiles, pictures, signal))
  }

  /** The model that can run the assistant on this computer. */
  chatModel(): string | null {
    const p = this.deps.active('vlm')
    return p && p.locality === 'local' && this.filesOf(p) && (p.memoryMiB ?? 0) <= this.deps.totalMemoryMiB * MOST_MEMORY ? p.name : null
  }

  chat<T>(work: (server: { url: string; key: string }) => Promise<T>): Promise<T> {
    return this.alone(this.deps.describer, () => this.deps.chat.use({ ...this.need('vlm') as LlamaFiles, projector: null }, work))
  }

  /** One answer in a fixed form from the language model on this computer. */
  answer(prompt: string, schema: object, signal: AbortSignal): Promise<unknown> {
    return this.chat(async server => {
      const reply = await fetch(`${server.url}/v1/chat/completions`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_LIMIT_MS)]),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${server.key}` },
        body: JSON.stringify({ temperature: 0.2, seed: 1, max_tokens: 600, chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } }, messages: [{ role: 'user', content: prompt }] }),
      })
      if (!reply.ok) throw new Error(`The language model answered ${reply.status}: ${(await reply.text()).slice(0, 300)}`)
      const body = await reply.json() as { choices?: Array<{ message?: { content?: string } }> }
      return JSON.parse(body.choices?.[0]?.message?.content ?? 'null') as unknown
    })
  }

  /** Two large models at the same time can fill the memory, so one waits and the other goes. */
  private alone<T>(other: { unload(): void }, job: () => Promise<T>): Promise<T> {
    const next = this.large.then(() => { other.unload(); return this.work(job) })
    this.large = next.catch(() => {})
    return next
  }

  /** A test before the app uses a model. False when the footage analysis cannot run this kind of model. */
  async verify(p: ModelProfile, signal: AbortSignal): Promise<boolean> {
    if (p.family === 'search') await this.verifySearch()
    else {
      const files = p.family === 'vlm' && this.deps.vision.available() ? this.filesOf(p) : null
      if (!files) return false
      this.deps.embedder.rest()
      await this.alone(this.deps.chat, () => this.deps.describer.describe(files as LlamaFiles, [TEST_PICTURE], signal))
    }
    return true
  }

  private async verifySearch(): Promise<void> {
    const files = this.filesOf({ family: 'search' } as ModelProfile) as EmbedFiles | null
    if (!files) throw new Error('The model files are not complete.')
    const asks = [{ kind: 'pictures', pixels: new Uint8Array(SIDE * SIDE * 3).fill(128) }, { kind: 'caption', texts: ['a beach'] }, { kind: 'query', texts: ['a beach'] }] as const
    const sizes: number[] = []
    for (const ask of asks) {
      const vector = await this.work(() => this.deps.embedder.run(files, ask.kind === 'pictures' ? ask : { kind: ask.kind, texts: [...ask.texts] }))
      if (!vector.length || !vector.every(Number.isFinite)) throw new Error('The search model gave an unusable answer.')
      sizes.push(vector.length)
    }
    if (sizes[0] !== sizes[1]) throw new Error('The picture model and the text model do not fit together.')
  }

  private async work<T>(job: () => Promise<T>): Promise<T> {
    const release = this.deps.use()
    try { return await job() } finally { release() }
  }

  private search(): EmbedFiles { return this.need('search') as EmbedFiles }

  private need(family: ModelFamily) {
    const p = this.deps.active(family)
    const files = p && this.filesOf(p)
    if (!files) throw new Error('The model for this step is not installed.')
    return files
  }

  private filesOf(p: ModelProfile): EmbedFiles | SpeechFiles | LlamaFiles | null {
    if (p.family === 'search') {
      const found = Object.entries(SEARCH_ITEMS).map(([field, id]) => [field, this.deps.installed(id)] as const)
      return found.every(([, file]) => file) ? Object.fromEntries(found) as unknown as EmbedFiles : null
    }
    const { binary, model, mmproj } = p.local ?? {}
    if (!binary || !model || !existsSync(binary) || !existsSync(model)) return null
    if (p.family === 'speech') return { binary, model, vad: this.deps.installed('silero-vad') }
    const server = path.join(path.dirname(binary), process.platform === 'win32' ? 'llama-server.exe' : 'llama-server')
    return mmproj && existsSync(mmproj) && existsSync(server) ? { server, model, projector: mmproj } : null
  }
}
