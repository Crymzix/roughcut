import type { EmbedAnswer, EmbedAsk, EmbedFiles, EmbedRequest } from './embed-protocol'

export interface EmbedChild {
  postMessage(message: EmbedRequest): void
  onMessage(listener: (answer: EmbedAnswer) => void): void
  onExit(listener: () => void): void
  kill(): void
}

/** Keeps the search models in one separate process, and ends it after a time without work. */
export class Embedder {
  private child: EmbedChild | null = null
  private next = 1
  private readonly waiting = new Map<number, { resolve: (v: Float32Array) => void; reject: (e: Error) => void }>()
  private idle: NodeJS.Timeout | null = null

  constructor(private readonly fork: () => EmbedChild, private readonly idleMs = 300_000) {}

  run(files: EmbedFiles, ask: EmbedAsk): Promise<Float32Array> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    const child = this.child ??= this.start()
    const id = this.next++
    return new Promise<Float32Array>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      child.postMessage({ id, files, ask })
    }).finally(() => { if (this.child && this.waiting.size === 0) this.idle = setTimeout(() => this.unload(), this.idleMs).unref() })
  }

  /** Free the memory, but never under a request that waits. */
  rest(): void { if (this.waiting.size === 0) this.unload() }

  /** Free the memory. The next request starts a new process. */
  unload(): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    const child = this.child
    this.end(new Error('The search model stopped.'))
    child?.kill()
  }

  private start(): EmbedChild {
    const child = this.fork()
    child.onMessage(answer => {
      const wait = this.waiting.get(answer.id)
      this.waiting.delete(answer.id)
      if ('error' in answer) wait?.reject(new Error(answer.error))
      else wait?.resolve(answer.vectors)
    })
    child.onExit(() => { if (this.child === child) this.end(new Error('The search model stopped. It can be out of memory.')) })
    return child
  }

  private end(reason: Error): void {
    this.child = null
    const waiting = [...this.waiting.values()]
    this.waiting.clear()
    for (const { reject } of waiting) reject(reason)
  }
}
