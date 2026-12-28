import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'

export interface LlamaFiles { server: string; model: string; projector: string | null }
export interface Guard { hold: (pid: number) => void; release: (pid: number) => void }

const START_LIMIT_MS = 120_000

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = createServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

interface Running { child: ChildProcess; url: string; key: string; files: string; ready: Promise<void> }

/** Keeps one model in memory behind a server that only this app can use, and ends it after a time without work. */
export class LlamaServer {
  private running: Running | null = null
  private idle: NodeJS.Timeout | null = null
  private users = 0
  private gate: Promise<unknown> = Promise.resolve()

  constructor(private readonly guard: Guard, private readonly args: readonly string[], private readonly idleMs = 60_000) {}

  async use<T>(files: LlamaFiles, work: (server: { url: string; key: string }) => Promise<T>): Promise<T> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    this.users++
    try { return await work(await this.server(files)) }
    finally { if (--this.users === 0 && this.running) this.idle = setTimeout(() => this.unload(), this.idleMs).unref() }
  }

  unload(): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null }
    this.running?.child.kill('SIGKILL')
    this.running = null
  }

  /** One start at a time, so two requests never load the model twice. */
  private server(files: LlamaFiles): Promise<Running> {
    const next = this.gate.then(() => this.open(files))
    this.gate = next.catch(() => {})
    return next
  }

  private async open(files: LlamaFiles): Promise<Running> {
    const wanted = JSON.stringify(files)
    if (this.running && this.running.files !== wanted) this.unload()
    if (!this.running) {
      const port = await freePort()
      const key = randomBytes(24).toString('hex')
      const child = spawn(files.server, ['-m', files.model, ...(files.projector ? ['--mmproj', files.projector] : []), '--host', '127.0.0.1', '--port', String(port), '-ngl', '999', '--parallel', '1', '--no-webui', ...this.args],
        { stdio: 'ignore', env: { ...process.env, LLAMA_API_KEY: key } })
      const started: Running = this.running = { child, key, files: wanted, url: `http://127.0.0.1:${port}`, ready: Promise.resolve() }
      const ended = new Promise<never>((_, reject) => {
        child.once('error', reject)
        child.once('exit', code => reject(new Error(`The local model stopped (${code ?? 'killed'}). It can be out of memory.`)))
      })
      ended.catch(() => { if (this.running === started) this.running = null })
      child.once('spawn', () => { this.guard.hold(child.pid!) })
      child.once('exit', () => { if (child.pid) this.guard.release(child.pid) })
      started.ready = Promise.race([ended, this.healthy(started)])
    }
    const running = this.running
    try { await running.ready } catch (e) { if (this.running === running) this.unload(); throw e }
    return running
  }

  private async healthy(server: Running): Promise<void> {
    const until = Date.now() + START_LIMIT_MS
    while (Date.now() < until && server.child.exitCode === null && server.child.signalCode === null) {
      const ok = await fetch(`${server.url}/health`).then(r => r.ok, () => false)
      if (ok) return
      await new Promise(done => setTimeout(done, 200))
    }
    throw new Error('The local model did not start.')
  }
}
