import Anthropic from '@anthropic-ai/sdk'
import type { AiProfile } from '../../shared/ai'
import { ANTHROPIC_MODELS, type AssistantProblem, type AssistantSettings, type ProviderId } from '../../shared/assistant'

/** How long the model thinks. Only the Anthropic service uses it. */
export type Effort = 'low' | 'medium' | 'high'
export const EFFORT: Record<AiProfile, Effort> = { local: 'medium', balanced: 'medium', maximum: 'high', fast: 'low' }

export interface ToolCall { id: string; name: string; input: unknown }
/** A still picture for the model. A stored chat has no `jpeg`; the app adds it to a request, as base64. */
export interface Picture { id: string; label: string; width: number; height: number; jpeg?: string }
export interface ToolAnswer { id: string; name: string; content: string; is_error: boolean; pictures?: Picture[] }
export type Turn =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; provider: ProviderId; model: string; text: string; calls: ToolCall[]; raw: unknown }
  | { kind: 'results'; results: ToolAnswer[] }

export interface ToolSpec { name: string; description: string; schema: Record<string, unknown> }
export interface TokenUse { model: string; input: number; output: number; cache_read: number; cache_write: number }
export interface TurnRequest {
  model: string; system: string; tools: ToolSpec[]; history: Turn[]; max_tokens: number; effort: Effort
  signal: AbortSignal; onText(text: string): void
}
export interface TurnReply {
  text: string; calls: ToolCall[]; raw: unknown
  /** Empty when the service did not report it. */
  usage: TokenUse[]
  stop: 'end' | 'tools' | 'length' | 'refused'
}
export interface AIProvider { id: ProviderId; turn(request: TurnRequest): Promise<TurnReply> }

/** US dollars for a million tokens. */
export interface Price { input: number; output: number; cache_read: number; cache_write: number }

const FALLBACK_BETA = 'server-side-fallback-2026-07-01'
/** The models that the API can hand a refused request to, at the highest price in that group. */
const FALLBACK_PRICE: Record<string, Price> = {
  'claude-opus-5-6': { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
  'claude-sonnet-5-6': { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 },
}
const CACHE_READ: Record<string, number> = { 'claude-opus-5-6': 0.2, 'claude-sonnet-5-6': 0.1, 'claude-haiku-5-5': 0.01 }

const BASE_URL: Record<Exclude<ProviderId, 'custom' | 'local'>, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  ollama: 'http://127.0.0.1:11434/v1',
}
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

export interface Destination { url: string; host: string; local: boolean }

/** Null when the address is not safe to send a key and project text to. */
export function destinationOf(s: Pick<AssistantSettings, 'provider' | 'url'>): Destination | null {
  if (s.provider === 'local') return { url: '', host: 'localhost', local: true }
  let url: URL
  try { url = new URL(s.provider === 'custom' ? s.url : BASE_URL[s.provider]) } catch { return null }
  const local = LOOPBACK.has(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) return null
  return { url: url.href.replace(/\/$/, ''), host: url.host, local }
}

export function pricesOf(s: AssistantSettings): { model: Price; fallback: Price | null } | null {
  if (destinationOf(s)?.local) return { model: { input: 0, output: 0, cache_read: 0, cache_write: 0 }, fallback: null }
  const known = s.provider === 'anthropic' ? ANTHROPIC_MODELS.find(m => m.id === s.model) : undefined
  if (known) {
    return { model: { input: known.input, output: known.output, cache_read: CACHE_READ[known.id]!, cache_write: known.input * 1.25 }, fallback: FALLBACK_PRICE[known.id] ?? null }
  }
  if (s.input_price === null || s.output_price === null) return null
  return { model: { input: s.input_price, output: s.output_price, cache_read: s.input_price, cache_write: s.input_price * 1.25 }, fallback: null }
}

export function costOf(use: readonly TokenUse[], model: string, prices: { model: Price; fallback: Price | null }): number {
  return use.reduce((sum, u) => {
    const p = u.model === model ? prices.model : prices.fallback ?? prices.model
    return sum + (u.input * p.input + u.output * p.output + u.cache_read * p.cache_read + u.cache_write * p.cache_write) / 1e6
  }, 0)
}

/** The most a request can cost, with a high guess for its size, and a refused attempt that a second model repeats. */
export function worstCost(inputTokens: number, maxTokens: number, prices: { model: Price; fallback: Price | null }): number {
  return [prices.model, prices.fallback].reduce((sum, p) => sum + (p ? inputTokens * p.cache_write + maxTokens * p.output : 0), 0) / 1e6
}

const NO_CONNECTION = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])

export class ServiceRefused extends Error {}

/** True when the service did no work for this request, so it costs nothing. */
export function neverStarted(e: unknown): boolean {
  if (e instanceof ServiceRefused || (e instanceof Anthropic.APIError && typeof e.status === 'number')) return true
  for (let at = e; at instanceof Error; at = at.cause) if (NO_CONNECTION.has((at as NodeJS.ErrnoException).code ?? '')) return true
  return false
}

/** Anthropic counts blocks of 28 pixels. The others have their own rules, so this is a high guess for them. */
export function pictureTokens(provider: ProviderId, { width, height }: Pick<Picture, 'width' | 'height'>): number {
  const blocks = Math.ceil(width / 28) * Math.ceil(height / 28)
  return provider === 'anthropic' ? blocks : Math.max(1_200, blocks * 2)
}

export const highTokenGuess = (text: string): number => Math.ceil(Buffer.byteLength(text) / 2)

export function problemOf(s: AssistantSettings, hasKey: boolean, consented: readonly string[], profile: AiProfile, localModel: string | null): AssistantProblem {
  if (s.provider === 'local') return localModel ? null : 'no_local_model'
  const to = destinationOf(s)
  if (!to) return 'bad_url'
  if (!s.model) return 'no_model'
  if (!hasKey && s.provider !== 'custom' && s.provider !== 'ollama') return 'no_key'
  if (!pricesOf(s)) return 'no_price'
  return to.local || (profile !== 'local' && consented.includes(to.host)) ? null : 'needs_consent'
}

export function anthropicProvider(apiKey: string, baseURL: string): AIProvider {
  const client = new Anthropic({ apiKey, authToken: null, baseURL })
  return {
    id: 'anthropic',
    async turn({ model, system, tools, history, max_tokens, effort, signal, onText }) {
      const messages = history.map((t): Anthropic.Beta.BetaMessageParam => {
        if (t.kind === 'user') return { role: 'user', content: t.text }
        if (t.kind === 'results') {
          return { role: 'user', content: t.results.map(r => ({ type: 'tool_result' as const, tool_use_id: r.id, is_error: r.is_error,
            content: r.pictures ? [{ type: 'text' as const, text: r.content }, ...r.pictures.flatMap(p => [{ type: 'text' as const, text: p.label },
              { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: p.jpeg! } }])] : r.content })) }
        }
        if (t.provider === 'anthropic' && t.raw) return { role: 'assistant', content: t.raw as Anthropic.Beta.BetaContentBlockParam[] }
        return { role: 'assistant', content: [
          ...(t.text ? [{ type: 'text' as const, text: t.text }] : []),
          ...t.calls.map(c => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input })),
        ] }
      })
      const canFallBack = model in FALLBACK_PRICE
      const stream = client.beta.messages.stream({
        model, max_tokens, system, messages,
        cache_control: { type: 'ephemeral' },
        output_config: { effort },
        tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true })),
        ...(canFallBack ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
      }, { signal })
      stream.on('text', onText)
      const message = await stream.finalMessage()
      const u = message.usage
      const parts = (u.iterations ?? []).flatMap(i => 'input_tokens' in i ? [i] : [])
      return {
        text: message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n\n'),
        calls: message.content.flatMap(b => b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : []),
        raw: message.content,
        usage: (parts.length ? parts : [u]).map(i => ({
          model: ('model' in i && i.model) || message.model, input: i.input_tokens, output: i.output_tokens,
          cache_read: i.cache_read_input_tokens ?? 0, cache_write: i.cache_creation_input_tokens ?? 0,
        })),
        stop: message.stop_reason === 'tool_use' ? 'tools' : message.stop_reason === 'end_turn' || message.stop_reason === 'stop_sequence' ? 'end'
          : message.stop_reason === 'refusal' ? 'refused' : 'length',
      }
    },
  }
}

interface CompatibleCall { index?: number; id?: string; function?: { name?: string; arguments?: string }; [extra: string]: unknown }
interface CompatibleChunk {
  model?: string
  choices?: Array<{ delta?: { content?: string | null; tool_calls?: CompatibleCall[] }; finish_reason?: string | null }>
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
  error?: { message?: string }
}

async function* serverEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    const lines = (rest + decoder.decode(part, { stream: true })).split(/\r?\n/)
    rest = lines.pop()!
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim()
  }
  if (rest.startsWith('data:')) yield rest.slice(5).trim()
}

const parsed = (text: string): unknown => { try { return JSON.parse(text || '{}') } catch { return { INVALID_JSON: text } } }

/** OpenAI, Gemini, Ollama, LM Studio and others answer the same chat request. */
export function compatibleProvider(id: ProviderId, apiKey: string | null, to: Destination, request: typeof fetch = fetch): AIProvider {
  return {
    id,
    async turn({ model, system, tools, history, max_tokens, signal, onText }) {
      const messages: unknown[] = [{ role: 'system', content: system }]
      for (const t of history) {
        if (t.kind === 'user') messages.push({ role: 'user', content: t.text })
        else if (t.kind === 'results') {
          for (const r of t.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.is_error ? `Error: ${r.content}` : r.content })
          const pictures = t.results.flatMap(r => r.pictures ?? [])
          // In this protocol a tool answer holds text only.
          if (pictures.length) messages.push({ role: 'user', content: pictures.flatMap(p => [{ type: 'text', text: p.label }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.jpeg}` } }]) })
        } else {
          const calls = t.provider === id ? t.raw as CompatibleCall[] : t.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } }))
          messages.push({ role: 'assistant', content: t.text || null, ...(calls.length ? { tool_calls: calls } : {}) })
        }
      }
      const answer = await request(`${to.url}/chat/completions`, {
        method: 'POST', signal, redirect: 'error',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model, messages, stream: true, stream_options: { include_usage: true },
          [id === 'openai' ? 'max_completion_tokens' : 'max_tokens']: max_tokens,
          tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })),
        }),
      })
      if (!answer.ok || !answer.body) throw new ServiceRefused(`${to.host} answered ${answer.status}: ${(await answer.text()).slice(0, 400)}`)
      let text = ''
      let finish: string | null = null
      let usage: TokenUse[] = []
      const calls: CompatibleCall[] = []
      for await (const data of serverEvents(answer.body)) {
        if (data === '[DONE]') break
        const chunk = JSON.parse(data) as CompatibleChunk
        if (chunk.error) throw new Error(`${to.host}: ${chunk.error.message ?? 'unknown error'}`)
        if (chunk.usage) usage = [{ model, input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0, cache_read: 0, cache_write: 0 }]
        const choice = chunk.choices?.[0]
        if (choice?.finish_reason) finish = choice.finish_reason
        if (choice?.delta?.content) { text += choice.delta.content; onText(choice.delta.content) }
        for (const { index, function: fn, ...more } of choice?.delta?.tool_calls ?? []) {
          const at = index ?? calls.length
          const call = calls[at] ??= { type: 'function', function: { name: '', arguments: '' } }
          Object.assign(call, more)
          call.function = { name: call.function!.name || fn?.name || '', arguments: call.function!.arguments + (fn?.arguments ?? '') }
        }
      }
      if (finish === null) throw new Error(`${to.host} closed the connection before the answer was complete.`)
      calls.forEach((c, i) => { c.id ||= `call_${Date.now()}_${i}` })
      return {
        text, raw: calls, usage,
        calls: calls.map(c => ({ id: c.id!, name: c.function!.name!, input: parsed(c.function!.arguments!) })),
        stop: finish === 'content_filter' ? 'refused' : finish === 'length' ? 'length' : calls.length ? 'tools' : 'end',
      }
    },
  }
}

export function openProvider(s: AssistantSettings, apiKey: string | null): AIProvider {
  const to = destinationOf(s)
  if (!to || s.provider === 'local') throw new Error('The address of the AI service is not valid.')
  return s.provider === 'anthropic' ? anthropicProvider(apiKey ?? '', to.url) : compatibleProvider(s.provider, apiKey, to)
}
