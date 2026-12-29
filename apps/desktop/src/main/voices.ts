import { readFile } from 'node:fs/promises'
import { VOICE_SAMPLE_MAX_BYTES } from '../shared/voiceSample.js'

interface VoiceBackend {
  previewVoiceCompute(argsJson: string): Promise<string>
  cloneVoiceCompute(argsJson: string, sample: Buffer, consent?: Buffer | null): Promise<string>
  deleteVoiceCompute(argsJson: string): Promise<void>
}

function recording(value: unknown, what: string): Buffer {
  if (!(value instanceof Uint8Array) || value.byteLength === 0) throw new Error(`${what} is missing`)
  if (value.byteLength > VOICE_SAMPLE_MAX_BYTES) throw new Error(`${what} is larger than 100 MB`)
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The Voiceover dialog's actions (`VOICE_CHANNELS`). `provider` is the selected
 *  one and its key, which the renderer never holds. */
export async function voiceAction(
  backend: VoiceBackend, channel: string, args: Record<string, unknown>, provider: object,
): Promise<unknown> {
  if (channel === 'preview_voice') {
    const { path, cached } = JSON.parse(await backend.previewVoiceCompute(JSON.stringify({
      text: text(args.text), voice: text(args.voice), ...(args.style ? { style: text(args.style) } : {}), ...provider,
    }))) as { path: string; cached: boolean }
    return { audio: new Uint8Array(await readFile(path)), cached }
  }
  if (channel === 'delete_voice') {
    await backend.deleteVoiceCompute(JSON.stringify({ voice: text(args.voice), ...provider }))
    return null
  }
  if (args.allowed !== true) throw new Error('Confirm that you may use this voice')
  const consent = args.consent === undefined ? null : recording(args.consent, 'The consent recording')
  return JSON.parse(await backend.cloneVoiceCompute(
    JSON.stringify({ name: text(args.name), ...(args.language ? { language: text(args.language) } : {}), ...provider }),
    recording(args.sample, 'The recording'), consent,
  ))
}
