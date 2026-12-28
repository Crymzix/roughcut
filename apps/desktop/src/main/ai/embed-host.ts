import { readFileSync } from 'node:fs'
import { Tokenizer } from '@huggingface/tokenizers'
import type { InferenceSession, Tensor } from 'onnxruntime-node'
import type * as Ort from 'onnxruntime-node'
import { SIDE, type EmbedFiles, type EmbedRequest } from './embed-protocol'

const PIXELS = SIDE * SIDE * 3
const CAPTION_TOKENS = 64
const END_OF_CAPTION = 1
const MOST_TOKENS = 512
/** The tokenizer files hold the rules. The library also asks for the class name. */
const CAPTIONS = { tokenizer_class: 'GemmaTokenizer', do_lower_case: true, eos_token: '<eos>', pad_token: '<pad>', unk_token: '<unk>' }
const SENTENCES = { tokenizer_class: 'XLMRobertaTokenizer', bos_token: '<s>', eos_token: '</s>', cls_token: '<s>', sep_token: '</s>', pad_token: '<pad>', unk_token: '<unk>' }

let ort: typeof Ort | null = null
const sessions = new Map<string, Promise<InferenceSession>>()
const tokenizers = new Map<string, Tokenizer>()

async function session(file: string): Promise<InferenceSession> {
  ort ??= (await import('onnxruntime-node')).default as unknown as typeof Ort
  let found = sessions.get(file)
  if (!found) sessions.set(file, found = ort.InferenceSession.create(file, { logSeverityLevel: 3 }))
  return found
}
function tokenizer(file: string, config: object): Tokenizer {
  let found = tokenizers.get(file)
  if (!found) tokenizers.set(file, found = new Tokenizer(JSON.parse(readFileSync(file, 'utf8')), config))
  return found
}
function unit(v: Float32Array): Float32Array {
  const length = Math.hypot(...v)
  return v.map(x => x / length)
}
const joined = (rows: Float32Array[]): Float32Array => {
  const out = new Float32Array(rows.reduce((n, r) => n + r.length, 0))
  rows.reduce((at, r) => { out.set(r, at); return at + r.length }, 0)
  return out
}
const data = (t: Tensor | undefined): Float32Array => {
  if (!(t?.data instanceof Float32Array)) throw new Error('The search model gave an unexpected answer.')
  return t.data
}

async function pictures(files: EmbedFiles, pixels: Uint8Array): Promise<Float32Array> {
  const model = await session(files.pictures)
  const rows: Float32Array[] = []
  for (let at = 0; at < pixels.length; at += PIXELS) {
    const input = new Float32Array(PIXELS)
    for (let i = 0; i < SIDE * SIDE; i++) for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = pixels[at + i * 3 + c]! / 127.5 - 1
    const out = await model.run({ pixel_values: new ort!.Tensor('float32', input, [1, 3, SIDE, SIDE]) })
    rows.push(unit(data(out.pooler_output)))
  }
  return joined(rows)
}

async function captions(files: EmbedFiles, texts: string[]): Promise<Float32Array> {
  const model = await session(files.captions)
  const rows: Float32Array[] = []
  for (const text of texts) {
    const ids = tokenizer(files.captionTokens, CAPTIONS).encode(text.toLowerCase()).ids.slice(0, CAPTION_TOKENS)
    if (ids.at(-1) !== END_OF_CAPTION) ids.splice(Math.min(ids.length, CAPTION_TOKENS - 1), 1, END_OF_CAPTION)
    const input = new BigInt64Array(CAPTION_TOKENS)
    ids.forEach((id, i) => { input[i] = BigInt(id) })
    const out = await model.run({ input_ids: new ort!.Tensor('int64', input, [1, CAPTION_TOKENS]) })
    rows.push(unit(data(out.pooler_output)))
  }
  return joined(rows)
}

async function sentences(files: EmbedFiles, texts: string[], kind: 'query' | 'passage'): Promise<Float32Array> {
  const model = await session(files.sentences)
  const rows: Float32Array[] = []
  for (const text of texts) {
    const ids = tokenizer(files.sentenceTokens, SENTENCES).encode(`${kind}: ${text}`).ids.slice(0, MOST_TOKENS)
    const tensor = (value: (id: number) => number) => new ort!.Tensor('int64', BigInt64Array.from(ids, id => BigInt(value(id))), [1, ids.length])
    const out = await model.run({ input_ids: tensor(id => id), attention_mask: tensor(() => 1), token_type_ids: tensor(() => 0) })
    const hidden = data(out.last_hidden_state)
    const size = hidden.length / ids.length
    const mean = new Float32Array(size)
    for (let i = 0; i < hidden.length; i++) mean[i % size]! += hidden[i]!
    rows.push(unit(mean))
  }
  return joined(rows)
}

const answer = ({ files, ask }: EmbedRequest): Promise<Float32Array> =>
  ask.kind === 'pictures' ? pictures(files, ask.pixels) : ask.kind === 'caption' ? captions(files, ask.texts) : sentences(files, ask.texts, ask.kind)

let last: Promise<unknown> = Promise.resolve()
process.parentPort.on('message', ({ data: request }: { data: EmbedRequest }) => {
  last = last.then(() => answer(request)).then(
    vectors => process.parentPort.postMessage({ id: request.id, vectors }),
    (e: unknown) => process.parentPort.postMessage({ id: request.id, error: e instanceof Error ? e.message : String(e) }),
  )
})
