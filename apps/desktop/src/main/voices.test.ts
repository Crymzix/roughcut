import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { voiceAction } from './voices'

const provider = { speech_config: { a: { kind: 'api_key', key: 'k' } }, voiceover_backend: 'a', voiceover_model: null }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true }) })
const backend = () => ({
  previewVoiceCompute: vi.fn(async (_args: string) => '{}'),
  cloneVoiceCompute: vi.fn(async (_args: string, _sample: Buffer, _consent?: Buffer | null) => '{"id":"v"}'),
  deleteVoiceCompute: vi.fn(async (_args: string) => {}),
})
const bytes = new Uint8Array([1, 2, 3])

describe('voiceAction', () => {
  it('makes no voice before the user confirms the permission', async () => {
    const b = backend()
    await expect(voiceAction(b, 'clone_voice', { name: 'Mine', sample: bytes }, provider)).rejects.toThrow(/Confirm/)
    expect(b.cloneVoiceCompute).not.toHaveBeenCalled()
  })
  it('sends the bytes, never a path, and the provider that main selected', async () => {
    const b = backend()
    const args = { name: 'Mine', allowed: true, sample: bytes, consent: bytes, voiceover_backend: 'b' }
    await expect(voiceAction(b, 'clone_voice', args, provider)).resolves.toEqual({ id: 'v' })
    const [json, sample, consent] = b.cloneVoiceCompute.mock.calls[0]!
    expect(JSON.parse(json)).toEqual({ name: 'Mine', ...provider })
    expect([...sample]).toEqual([1, 2, 3])
    expect([...consent!]).toEqual([1, 2, 3])
    await expect(voiceAction(b, 'clone_voice', { ...args, sample: '/home/u/voice.wav' }, provider)).rejects.toThrow(/missing/)
  })
  it('returns the spoken audio for the ear only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'voices-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'a.wav'), bytes)
    const b = backend()
    b.previewVoiceCompute.mockResolvedValue(JSON.stringify({ path: join(dir, 'a.wav'), cached: true }))
    await expect(voiceAction(b, 'preview_voice', { text: 'Hi', voice: 'v' }, provider)).resolves.toEqual({ audio: bytes, cached: true })
    expect(JSON.parse(b.previewVoiceCompute.mock.calls[0]![0])).toEqual({ text: 'Hi', voice: 'v', ...provider })
  })
})
