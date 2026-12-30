import { test, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, summary, tmpDir } from './helpers/driver'
import { ffmpeg, makeFootage } from './helpers/footage'

const OUT = process.env.ROUGHCUT_SHOTS_DIR

// The microphone is the test tone of Chromium. The recording, the cleaning of the sound, the cut and the preview are real.
test('a story in the words of the user, with a recorded voice over the video', async () => {
  test.setTimeout(300_000)
  if (OUT) mkdirSync(OUT, { recursive: true })
  const { app, page } = await launchApp({ fakeMedia: true, env: { ROUGHCUT_E2E_DOCUMENTS: tmpDir('roughcut-documents-') } })
  const shoot = async (name: string) => { if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) }) }
  const state = () => invokeCmd<CreationState>(page, 'creation_state')
  const ready = async () => {
    await expect.poll(async () => (await state()).job?.state, { timeout: 200_000 }).toBe('ready')
    return state()
  }
  try {
    await invokeCmd(page, 'creation_start', { paths: [path.dirname(makeFootage({ clips: 6, seconds: 6 })[0]!)] })
    const before = await ready()
    const story = page.getByRole('region', { name: 'Your story' })
    await story.getByRole('textbox', { name: 'Sentence 1' }).fill('It starts with a quiet morning.\nThen the colors come.\nThat was the day.')
    await expect(story.getByRole('textbox', { name: 'Sentence 3' })).toHaveValue('That was the day.')

    const first = story.getByRole('group', { name: 'Your voice for sentence 1' })
    await first.getByRole('button', { name: 'Record' }).click()
    await first.getByRole('button', { name: 'Stop (3 s)' }).click({ timeout: 20_000 })
    const spoken = path.join(tmpDir('roughcut-story-'), 'spoken.wav')
    ffmpeg('-f', 'lavfi', '-i', 'sine=f=200:d=2:r=48000', '-af', 'adelay=1500,apad=pad_dur=1.5', spoken)
    await expect(story.getByText(/^Voice: /)).toHaveCount(1)
    await story.getByRole('group', { name: 'Your voice for sentence 2' }).locator('input[type=file]').setInputFiles(spoken)
    await expect(story.getByText(/^Voice: /)).toHaveCount(2)
    const { story_lines } = await state()
    expect(story_lines[1]!.voice!.length_us, 'the app cuts the quiet off').toBeLessThan(2_500_000)
    await story.scrollIntoViewIfNeeded()
    await shoot('story')

    await story.getByRole('button', { name: 'Make the video from my story' }).click()
    await expect.poll(async () => (await state()).versions.length, { timeout: 200_000 }).toBeGreaterThan(before.versions.length)
    const after = await ready()
    expect(after.options.told).toHaveLength(3)
    const root = await summary(page)
    const layers = root.compositions[root.root_id]!.tracks.flatMap(t => t.layers)
    const voices = layers.filter(l => l.params.kind === 'Audio' && l.params.role === 'voiceover')
    expect(voices).toHaveLength(2)
    expect(voices[1]!.t_start_us).toBeGreaterThanOrEqual(voices[0]!.t_end_us)
    expect(layers.flatMap(l => l.params.kind === 'Text' ? [l.params.content] : []).join(' ')).toContain('That was the day.')
    await expect(page.locator('.creation-stage video')).toBeVisible()
    await shoot('story-video')
    if (OUT) await page.getByRole('region', { name: 'Your story' }).screenshot({ path: path.join(OUT, 'story-part.png') })
  } finally {
    await app.close()
  }
})
