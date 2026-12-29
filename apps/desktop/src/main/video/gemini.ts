import { z } from 'zod'
import { ServiceRefused, type TokenUse } from '../assistant/providers'

export const GEMINI_URL = 'https://generativelanguage.googleapis.com'
/** Two pictures for each second show a movement, and cost about 60% more than one. */
export const PICTURES_PER_SECOND = 2
/** The service takes 20 MB for a whole request. */
const MOST_BASE64 = 19_000_000
const ANSWER_LIMIT_MS = 240_000

/** The service has too many requests now, or it is not available. */
export class ServiceBusy extends ServiceRefused {}
/** The service answered, and the answer has a cost, but it is of no use. */
export class NoUse extends Error { constructor(message: string, readonly usage: TokenUse | null) { super(message) } }

const Answer = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).default([]) }).optional(),
    finishReason: z.string().optional(),
  })).default([]),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().default(0), candidatesTokenCount: z.number().default(0),
    thoughtsTokenCount: z.number().default(0), toolUsePromptTokenCount: z.number().default(0),
  }).optional(),
})

export interface WatchRequest { model: string; /** Null for a question without a video. */ mp4: Buffer | null; thinking?: 'low' | 'high'; prompt: string; schema: Record<string, unknown>; max_tokens: number; signal: AbortSignal }
export interface WatchReply { json: unknown; usage: TokenUse | null }
export type WatchService = (request: WatchRequest) => Promise<WatchReply>

/** Asks for the list of models, which is free and sends nothing of the user. */
export async function checkGeminiKey(key: string, base = GEMINI_URL, request: typeof fetch = fetch): Promise<void> {
  const answer = await request(`${base}/v1beta/models?pageSize=1`, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'x-goog-api-key': key } })
    .catch(() => { throw new Error('The app cannot reach Google. Check the internet connection.') })
  if ([400, 401, 403].includes(answer.status)) throw new Error('Google did not accept this key. Check that you copied all of it.')
}

/** One video in the request itself, so the service gets no file that it stores under an address. */
export function geminiVideo(key: string, base = GEMINI_URL, request: typeof fetch = fetch): WatchService {
  const { host } = new URL(base)
  return async ({ model, mp4, thinking = 'low', prompt, schema, max_tokens, signal }) => {
    const data = mp4?.toString('base64') ?? ''
    if (data.length > MOST_BASE64) throw new Error('This part of the video is too large to send.')
    const answer = await request(`${base}/v1beta/models/${model}:generateContent`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_LIMIT_MS)]),
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [
          ...(mp4 ? [{ inlineData: { mimeType: 'video/mp4', data }, videoMetadata: { fps: PICTURES_PER_SECOND }, mediaProcessing: 'STATIC' }] : []),
          { text: prompt },
        ] }],
        generationConfig: { maxOutputTokens: max_tokens, thinkingConfig: { thinkingLevel: thinking.toUpperCase() }, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } },
      }),
    })
    if (!answer.ok) {
      const Kind = answer.status === 429 || answer.status === 503 ? ServiceBusy : ServiceRefused
      throw new Kind(`${host} answered ${answer.status}: ${(await answer.text()).replace(/\s+/g, ' ').slice(0, 300)}`)
    }
    const { candidates, promptFeedback, usageMetadata: u } = Answer.parse(await answer.json())
    const usage = u ? { model, input: u.promptTokenCount + u.toolUsePromptTokenCount, output: u.candidatesTokenCount + u.thoughtsTokenCount, cache_read: 0, cache_write: 0 } : null
    const first = candidates[0]
    const reason = promptFeedback?.blockReason ?? (first?.finishReason === 'STOP' ? null : first?.finishReason ?? 'no answer')
    if (reason) throw new NoUse(`${host} gave no answer: ${reason}`, usage)
    const text = (first!.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('')
    try { return { json: JSON.parse(text) as unknown, usage } } catch { throw new NoUse(`${host} gave an answer in a wrong form.`, usage) }
  }
}
