import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiProfile } from '../../shared/ai'
import type { ModelFamily, ModelProfile } from '../../shared/inference-models'
import { Describer } from './describer'
import { Embedder, type EmbedChild } from './embedder'
import type { EmbedAnswer, EmbedFiles, EmbedRequest } from './embed-protocol'
import { LocalModels, type LocalModelsDeps } from './local-models'
import { NO_SPEECH, parseSpeech, voicedIn } from './speech'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'ai-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('speech', () => {
  const said = (...rows: Array<[number, number, string]>) => ({ result: { language: 'fr' }, transcription: rows.map(([from, to, text]) => ({ offsets: { from, to }, text })) })

  it('keeps spoken phrases, and drops the names of sounds', () => {
    expect(parseSpeech(said([0, 1500, ' Bonjour [rires] à tous '], [1500, 2000, '[Music]'], [2000, 3000, '♪♪ ...'], [3000, 4000, '*laughs*'])))
      .toEqual({ language: 'fr', phrases: [{ start_us: 0, end_us: 1_500_000, text: 'Bonjour à tous' }] })
  })

  it('reports no language for a file without speech', () => expect(parseSpeech(said([0, 900, '(waves)']))).toEqual(NO_SPEECH))

  it('puts words back in the time of the file, and does not hold a phrase over a silence', () => {
    const voiced = voicedIn('whisper_vad: vad_segment_info: orig_start: 5.00, orig_end: 6.00, vad_start: 0.00, vad_end: 1.00\nwhisper_vad: vad_segment_info: orig_start: 90.00, orig_end: 92.00, vad_start: 1.20, vad_end: 3.20\n')
    const token = (text: string, from: number, to: number) => ({ text, offsets: { from, to } })
    const raw = { result: { language: 'en' }, transcription: [{ offsets: { from: 5000, to: 92_000 }, text: ' Come here. Look', tokens: [token(' Come', 0, 400), token(' here', 400, 900), token('.', 1200, 1200), token(' Look', 1300, 1700)] }] }
    expect(parseSpeech(raw, voiced).phrases.map(({ start_us, end_us, text }) => ({ start_us, end_us, text }))).toEqual([
      { start_us: 5_000_000, end_us: 6_000_000, text: 'Come here.' }, { start_us: 90_100_000, end_us: 90_500_000, text: 'Look' },
    ])
  })

  it('refuses an answer in an unknown form', () => expect(() => parseSpeech({ transcription: 'x' })).toThrow())
})

describe('Embedder', () => {
  const files = {} as EmbedFiles
  function worker() {
    const children: Array<{ sent: EmbedRequest[]; answer: (a: EmbedAnswer) => void; exit: () => void; kill: ReturnType<typeof vi.fn> }> = []
    const fork = (): EmbedChild => {
      const child = { sent: [] as EmbedRequest[], answer: (_: EmbedAnswer) => {}, exit: () => {}, kill: vi.fn() }
      children.push(child)
      return { postMessage: m => { child.sent.push(m) }, onMessage: l => { child.answer = l }, onExit: l => { child.exit = l }, kill: child.kill }
    }
    return { children, embedder: new Embedder(fork) }
  }
  const ask = { kind: 'query' as const, texts: ['sea'] }

  it('uses one process, and gives each answer to its own request', async () => {
    const { children, embedder } = worker()
    const [a, b] = [embedder.run(files, ask), embedder.run(files, ask)]
    expect(children).toHaveLength(1)
    const [first, second] = children[0]!.sent
    children[0]!.answer({ id: second!.id, vectors: new Float32Array([2]) })
    children[0]!.answer({ id: first!.id, error: 'bad picture' })
    await expect(a).rejects.toThrow('bad picture')
    expect([...await b]).toEqual([2])
    embedder.unload()
  })

  it('reports a process that ends, and starts a new one', async () => {
    const { children, embedder } = worker()
    const lost = embedder.run(files, ask)
    children[0]!.exit()
    await expect(lost).rejects.toThrow(/stopped/)
    const next = embedder.run(files, ask)
    expect(children).toHaveLength(2)
    embedder.rest()
    expect(children[1]!.kill).not.toHaveBeenCalled()
    children[1]!.answer({ id: children[1]!.sent[0]!.id, vectors: new Float32Array([1]) })
    await next
    embedder.rest()
    expect(children[1]!.kill).toHaveBeenCalled()
  })
})

const good = { text: 'A boat at sunset.', activities: ['sailing'], objects: ['boat'], setting: 'sea', mood: ['calm'], shot: 'wide', opening: 8, ending: 9 }

describe.skipIf(process.platform === 'win32')('Describer', () => {
  /** A stand-in for `llama-server`: it answers with each entry of `replies` in turn, and logs each start. */
  function server(replies: unknown[]) {
    const file = path.join(dir, 'llama-server')
    writeFileSync(file, `#!${process.execPath}
const { createServer } = require('node:http'), { appendFileSync } = require('node:fs')
const port = Number(process.argv[process.argv.indexOf('--port') + 1]), host = process.argv[process.argv.indexOf('--host') + 1]
appendFileSync(${JSON.stringify(path.join(dir, 'starts'))}, host + '\\n')
const replies = ${JSON.stringify(replies.map(r => typeof r === 'string' ? r : JSON.stringify(r)))}
createServer((q, s) => {
  if (q.url === '/health') return s.end('{}')
  if (q.headers.authorization !== 'Bearer ' + process.env.LLAMA_API_KEY) { s.writeHead(401); return s.end() }
  q.resume().on('end', () => { const r = replies.shift(); if (r === 'exit') process.exit(1); s.end(JSON.stringify({ choices: [{ message: { content: r } }] })) })
}).listen(port, host)
`)
    chmodSync(file, 0o755)
    const guard = { hold: vi.fn(), release: vi.fn() }
    return { files: { server: file, model: 'm', projector: 'p' }, guard, describer: new Describer(guard), starts: () => readFileSync(path.join(dir, 'starts'), 'utf8').trim().split('\n') }
  }
  const signal = new AbortController().signal

  it('loads the model once for many shots, only for this computer', async () => {
    const s = server([good, { ...good, text: 'A market.' }])
    expect(await s.describer.describe(s.files, [''], signal)).toEqual(good)
    expect((await s.describer.describe(s.files, [''], signal)).text).toBe('A market.')
    expect(s.starts()).toEqual(['127.0.0.1'])
    s.describer.unload()
    await vi.waitFor(() => expect(s.guard.release).toHaveBeenCalledWith(s.guard.hold.mock.calls[0]![0]))
  })

  it('asks one more time for an answer in a wrong form, then gives up', async () => {
    const s = server(['{"text": "A bo', good, { ...good, opening: 99 }, { ...good, shot: 'strange' }])
    expect(await s.describer.describe(s.files, [''], signal)).toEqual(good)
    await expect(s.describer.describe(s.files, [''], signal)).rejects.toThrow()
    s.describer.unload()
  })

  it('starts one server for two requests at the same time', async () => {
    const s = server([good, good])
    await Promise.all([s.describer.describe(s.files, [''], signal), s.describer.describe(s.files, [''], signal)])
    expect(s.starts()).toHaveLength(1)
    s.describer.unload()
  })

  it('starts again after a stop', async () => {
    const s = server(['exit'])
    await expect(s.describer.describe(s.files, [''], signal)).rejects.toThrow()
    writeFileSync(s.files.server, readFileSync(s.files.server, 'utf8').replace('["exit"]', JSON.stringify([JSON.stringify(good)])))
    await vi.waitFor(async () => expect(await s.describer.describe(s.files, [''], signal)).toEqual(good))
    s.describer.unload()
  })
})

describe('LocalModels', () => {
  const profile = (over: Partial<ModelProfile>): ModelProfile => ({ id: 'x', name: 'X', locality: 'local', backend: 'onnx', family: 'search', artifacts: [], custom: false, ...over } as ModelProfile)
  function models(active: Partial<Record<ModelFamily, ModelProfile>>, over: Partial<LocalModelsDeps> = {}) {
    return new LocalModels({
      active: f => active[f] ?? null, installed: id => `/home/u/${id}`, profile: () => 'balanced' as AiProfile, totalMemoryMiB: 16_384,
      vision: { available: () => true } as LocalModelsDeps['vision'], embedder: {} as Embedder, describer: {} as Describer, chat: {} as LocalModelsDeps['chat'], scratch: dir, use: () => () => {}, ...over,
    })
  }
  const files = () => Object.fromEntries((['binary', 'model', 'mmproj'] as const).map(name => {
    writeFileSync(path.join(dir, name), ''); writeFileSync(path.join(dir, 'llama-server'), ''); writeFileSync(path.join(dir, 'llama-server.exe'), '')
    return [name, path.join(dir, name)]
  })) as { binary: string; model: string; mmproj: string }

  it('never sends footage to an online model', () => {
    const online = profile({ locality: 'online' })
    const m = models({ speech: online, vlm: online })
    expect(m.route('speech')).toMatchObject({ ready: false, off: 'online' })
    expect(m.route('description')).toMatchObject({ ready: false, off: 'online' })
  })

  it('never keeps two large models in memory', async () => {
    const vlm = profile({ family: 'vlm', backend: 'qwen3_vl', local: files() })
    const order: string[] = []
    let finish = () => {}
    const describer = { unload: () => order.push('describer goes'), describe: () => new Promise(done => { order.push('describes'); finish = () => { order.push('described'); done({}) } }) } as unknown as Describer
    const chat = { unload: () => order.push('chat goes'), use: async (_: unknown, work: (s: { url: string; key: string }) => Promise<unknown>) => { order.push('chats'); return work({ url: '', key: '' }) } } as unknown as LocalModelsDeps['chat']
    const m = models({ vlm }, { describer, chat, vision: { available: () => true, resize: async () => ['a'] } as unknown as LocalModelsDeps['vision'] })
    const first = (m as unknown as { alone(o: unknown, j: () => Promise<unknown>): Promise<unknown> }).alone(chat, () => describer.describe({} as never, [], AbortSignal.timeout(5_000)))
    const second = m.chat(async () => 1)
    await vi.waitFor(() => expect(order).toContain('describes'))
    expect(order).not.toContain('chats')
    finish()
    await Promise.all([first, second])
    expect(order).toEqual(['chat goes', 'describes', 'described', 'describer goes', 'chats'])
  })

  it('offers the model for the assistant only when it is here and fits in the memory', () => {
    const vlm = profile({ family: 'vlm', name: 'Small', backend: 'qwen3_vl', local: files(), memoryMiB: 3300 })
    expect(models({ vlm }).chatModel()).toBe('Small')
    expect(models({ vlm }, { totalMemoryMiB: 4096 }).chatModel()).toBeNull()
    expect(models({ vlm: { ...vlm, locality: 'online' } }).chatModel()).toBeNull()
    expect(models({}).chatModel()).toBeNull()
  })

  it('says why a step cannot run', () => {
    expect(models({}).route('pictures')).toMatchObject({ off: 'not_selected' })
    expect(models({ search: profile({}) }, { installed: () => null }).route('pictures')).toMatchObject({ off: 'not_installed' })
    expect(models({ search: profile({ memoryMiB: 1300 }) }, { totalMemoryMiB: 2048 }).route('meaning')).toMatchObject({ off: 'memory' })
    const vlm = profile({ family: 'vlm', backend: 'qwen3_vl', local: files() })
    expect(models({ vlm }, { profile: () => 'fast' }).route('description')).toMatchObject({ off: 'profile' })
    expect(models({ vlm }).route('description')).toMatchObject({ ready: true })
  })

  it('names a result after the model and its files, so a new model makes a new result', () => {
    const made = (fingerprint: string) => {
      const r = models({ speech: profile({ family: 'speech', backend: 'whisper_cpp', local: files(), verificationFingerprint: fingerprint }) }).route('speech')
      return r.ready ? r.maker : null
    }
    expect(made('aaaa')).not.toBeNull()
    expect(made('aaaa')).not.toBe(made('bbbb'))
  })
})
