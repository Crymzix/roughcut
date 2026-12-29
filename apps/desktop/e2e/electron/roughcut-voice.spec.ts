import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { launchApp, newProject, tmpDir } from './helpers/driver'

const OUT = process.env.ROUGHCUT_SHOTS_DIR
const FFMPEG = process.env.FFMPEG || 'ffmpeg'

function tone(file: string, secs: number): string {
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${secs}:sample_rate=48000`, file], { timeout: 30_000 })
  return file
}

// The service is a stand-in, so nothing leaves the computer. The dialog, the
// microphone recording and the calls to main are real.
test('a voice service from the dialog, a sample to hear, and a cloned voice from the microphone', async () => {
  test.setTimeout(120_000)
  if (OUT) mkdirSync(OUT, { recursive: true })
  const dir = tmpDir('roughcut-voice-')
  const { app, page } = await launchApp({ fakeMedia: true })
  const shoot = async (name: string) => { if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) }) }
  const openDialog = async () => {
    await page.keyboard.press('ControlOrMeta+K')
    await page.locator('.search-palette-input input').fill('Voiceover')
    await page.locator('.search-palette').getByText('Voiceover…').first().click()
    await expect(page.getByRole('dialog', { name: 'Voiceover' })).toBeVisible()
  }
  try {
    await newProject(page, { parentFolder: tmpDir('roughcut-voice-projects-'), name: 'Voice', canvas: { width: 1280, height: 720, fpsNum: 30, fpsDen: 1 } })
    await openDialog()
    await page.getByLabel('Script').fill('Hello from the studio.')
    await shoot('voiceover-no-service')
    await page.getByRole('button', { name: 'Choose a voice service' }).click()
    await expect(page.getByText('No provider selected')).toBeVisible()
    await page.getByRole('combobox', { name: 'Current provider' }).or(page.getByRole('button', { name: 'Current provider' })).click()
    await page.getByRole('menuitemradio', { name: /Google Gemini/ }).click()
    await expect(page.getByText(/voice cloning/)).toBeVisible()
    await shoot('voiceover-settings')
    await page.keyboard.press('Escape')

    await app.evaluate(({ ipcMain }, sample) => {
      const g = globalThis as unknown as { __voice: Record<string, unknown>[] }
      g.__voice = []
      const answer = (value: unknown) => ({ value, publication: null })
      const handler = ipcMain._invokeHandlers.get('backend:invokePublished')!
      ipcMain._invokeHandlers.set('backend:invokePublished', async (event, request) => {
        const { channel, args } = request as { channel: string; args: Record<string, unknown> }
        if (channel === 'list_voices') return answer({
          provider: 'gemini', model: 'gemini-3.8-flash-tts', max_chars: 3000, format: 'wav', max_style_chars: 200, usd_per_million_chars: 30,
          voices: [{ id: 'Sulafat', name: 'Sulafat', labels: { character: 'Warm' }, preview_url: null, cloned: false }],
          clone: { min_secs: 10, max_secs: 30, host: 'Google Gemini', languages: [], consent_statements: [['en-US', 'I consent to a model of this voice.']] },
        })
        if (channel === 'preview_voice') { g.__voice.push({ channel, ...args }); return answer({ audio: new Uint8Array(Buffer.from(sample, 'base64')), cached: false }) }
        if (channel === 'clone_voice') {
          g.__voice.push({ channel, ...args, sample: Buffer.from(args.sample as Uint8Array).toString('base64'), consent: Buffer.from(args.consent as Uint8Array).toString('base64') })
          return answer({ id: 'voice_a', name: args.name, labels: {}, preview_url: null, cloned: true })
        }
        return handler(event, request)
      })
    }, execFileSync('base64', ['-i', tone(path.join(dir, 'spoken.wav'), 20)], { encoding: 'utf8', maxBuffer: 1 << 26 }))

    await openDialog()
    await expect(page.getByLabel('Script')).toHaveValue('Hello from the studio.')
    await expect(page.getByText('Voice service: Google Gemini · Gemini 3.8 Flash TTS')).toBeVisible()
    await page.getByLabel('Delivery (optional)').fill('Calm and slow')
    await page.getByRole('button', { name: 'Listen' }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await shoot('voiceover')
    await page.getByRole('button', { name: 'Stop', exact: true }).click()

    await page.getByRole('button', { name: 'Clone a voice…' }).click()
    const clone = page.getByRole('dialog', { name: 'Clone a voice' })
    await clone.getByLabel('Name of the voice').fill('Narrator')
    const make = clone.getByRole('button', { name: 'Make the voice' })
    for (const group of ['Recording of the voice', "Permission in the speaker's own voice"]) {
      const row = clone.getByRole('group', { name: group })
      await row.getByRole('button', { name: 'Record' }).click()
      await expect(row.getByRole('button', { name: 'Stop (2 s)' })).toBeVisible({ timeout: 15_000 })
      await row.getByRole('button', { name: /^Stop/ }).click()
      await expect(row.getByRole('button', { name: 'Record again' })).toBeVisible()
    }
    await expect(make).toBeDisabled()
    await clone.getByRole('checkbox').click()
    await expect(make).toBeEnabled()
    await shoot('voice-clone')
    await make.click()
    await expect(clone).toBeHidden()
    await expect(page.getByRole('combobox', { name: 'Voice' })).toContainText('Narrator · My voice')

    const calls = await app.evaluate(() => (globalThis as unknown as { __voice: Record<string, string>[] }).__voice)
    expect(calls[0]).toMatchObject({ channel: 'preview_voice', text: 'Hello from the studio.', voice: 'Sulafat', style: 'Calm and slow' })
    expect(calls[1]).toMatchObject({ channel: 'clone_voice', name: 'Narrator', language: 'en', allowed: true })
    // The app's own ffmpeg reads what the microphone recorded, as sound and not as silence.
    for (const part of ['sample', 'consent']) {
      const file = path.join(dir, part)
      writeFileSync(file, Buffer.from(calls[1]![part]!, 'base64'))
      const pcm = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '24000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 })
      expect(pcm.length).toBeGreaterThan(24_000 * 2)
      let peak = 0
      for (let i = 0; i + 1 < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)))
      expect(peak).toBeGreaterThan(1_000)
    }
  } finally {
    await app.close()
  }
})
