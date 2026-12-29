import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import type { MediaSummary, PortabilityReport } from '../../src/renderer/ipc'
import { importAndPlaceMedia, invokeCmd, launchApp, newProject, summary, tmpDir } from './helpers/driver'
import { ffmpeg, hashOf, makeFootage } from './helpers/footage'

const mediaOf = async (page: Page, id: string): Promise<MediaSummary> => (await summary(page)).media.find(m => m.id === id)!
/** What the app does when its window gets the focus after a drive comes or goes. */
const refocus = (app: Awaited<ReturnType<typeof launchApp>>['app']) => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.emit('focus') })
const copiesIn = (project: string) => { const dir = path.join(project, 'Media'); return existsSync(dir) ? readdirSync(dir) : [] }

test('a linked original stays on its drive, reads as missing without it, and relinks by content', async () => {
  test.setTimeout(180_000)
  const [clip] = makeFootage({ clips: 1 })
  const before = hashOf(clip!)
  const drive = path.dirname(clip!)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-linked-') })
  try {
    await newProject(page, { parentFolder: tmpDir('roughcut-linked-project-'), name: 'Linked', canvas: { width: 1280, height: 720, fpsNum: 30, fpsDen: 1 } })
    const project = await invokeCmd<string>(page, 'workspace_dir')
    await invokeCmd(page, 'app_settings_set', { patch: { link_originals: true } })
    const { mediaId, layerId } = await importAndPlaceMedia(page, { mediaAbsPath: clip! })
    expect(await mediaOf(page, mediaId)).toMatchObject({ path: clip, available: true })
    const report = await invokeCmd<PortabilityReport>(page, 'project_portability')
    expect(report.media.outside.map(m => m.media_id)).toEqual([mediaId])

    await invokeCmd(page, 'app_settings_set', { patch: { link_originals: false } })
    await invokeCmd(page, 'project_save')
    await invokeCmd(page, 'project_open', { path: project })
    expect(await mediaOf(page, mediaId), 'an open copies no linked file, also with the setting off').toMatchObject({ path: clip })
    expect(copiesIn(project)).toEqual([])

    const away = `${drive}-moved`
    renameSync(drive, away)
    await refocus(app)
    await expect.poll(async () => (await mediaOf(page, mediaId)).available).toBe(false)
    expect(JSON.stringify(await summary(page)), 'the timeline keeps the clip').toContain(layerId)
    const output = path.join(tmpDir('roughcut-linked-out-'), 'video.mp4')
    const refused = await invokeCmd<{ state: string; error: { error: string } }>(page, 'export_job_start', { output_path: output })
    expect(refused).toMatchObject({ state: 'failed', error: { error: 'MediaUnavailable' } })
    expect(existsSync(output)).toBe(false)

    const moved = path.join(away, path.basename(clip!))
    expect(await invokeCmd<string>(page, 'import_media', { path: moved })).toBe(mediaId)
    await expect.poll(() => mediaOf(page, mediaId)).toMatchObject({ path: moved, available: true })
    expect(copiesIn(project)).toEqual([])
    expect(hashOf(moved), 'the original stays the same').toBe(before)
  } finally {
    await app.close()
  }
})

test('one search in a folder connects all moved originals again', async () => {
  test.setTimeout(180_000)
  const clips = makeFootage({ clips: 2 })
  const before = clips.map(hashOf)
  const drive = path.dirname(clips[0]!)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-moved-') })
  try {
    await newProject(page, { parentFolder: tmpDir('roughcut-moved-project-'), name: 'Moved', canvas: { width: 1280, height: 720, fpsNum: 30, fpsDen: 1 } })
    const project = await invokeCmd<string>(page, 'workspace_dir')
    await invokeCmd(page, 'app_settings_set', { patch: { link_originals: true } })
    const ids: string[] = []
    for (const mediaAbsPath of clips) ids.push((await importAndPlaceMedia(page, { mediaAbsPath })).mediaId)
    await expect(page.locator('.media-pool-lost')).toHaveCount(0)

    const away = path.join(tmpDir('roughcut-moved-to-'), 'archive', 'day')
    mkdirSync(path.dirname(away), { recursive: true })
    renameSync(drive, away)
    await refocus(app)
    const notice = page.locator('.media-pool-lost')
    await expect(notice).toContainText('2 files')
    if (process.env.ROUGHCUT_SHOTS_DIR) await page.screenshot({ path: path.join(process.env.ROUGHCUT_SHOTS_DIR, 'media-lost.png') })
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, path.dirname(path.dirname(away)))
    await notice.getByRole('button').click()
    await expect(notice).toHaveCount(0)
    for (const [i, id] of ids.entries()) expect(await mediaOf(page, id)).toMatchObject({ path: path.join(away, path.basename(clips[i]!)), available: true })
    expect((await summary(page)).media).toHaveLength(2)
    expect(copiesIn(project)).toEqual([])
    expect(clips.map(c => hashOf(path.join(away, path.basename(c)))), 'the originals stay the same').toEqual(before)
  } finally {
    await app.close()
  }
})

test('the automatic video uses a HEIC photo and linked clips', async () => {
  test.skip(process.platform !== 'darwin', 'only a Mac can make and read a HEIC')
  test.setTimeout(300_000)
  const files = makeFootage({ clips: 4 })
  const dir = path.dirname(files[0]!)
  const picture = path.join(tmpDir('roughcut-heic-'), 'photo.jpg')
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=3024x4032', '-frames:v', '1', picture)
  const photo = path.join(dir, 'photo.heic')
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', picture, '--out', photo], { stdio: 'ignore' })
  const all = [...files, photo]
  const before = all.map(hashOf)
  const { app, page } = await launchApp({ userDataDir: tmpDir('roughcut-linked-create-') })
  try {
    const documents = tmpDir('roughcut-documents-')
    mkdirSync(documents, { recursive: true })
    await app.evaluate(({ app: a }, folder) => { a.setPath('documents', folder) }, documents)
    await invokeCmd(page, 'app_settings_set', { patch: { link_originals: true } })
    await invokeCmd(page, 'creation_start', { paths: all })
    await expect.poll(async () => { const { job } = await invokeCmd<CreationState>(page, 'creation_state'); return job?.state === 'failed' ? job.error : job?.state }, { timeout: 240_000 }).toBe('ready')
    expect((await invokeCmd<CreationState>(page, 'creation_state')).job!.skipped).toEqual([])
    const project = await invokeCmd<string>(page, 'workspace_dir')
    const { media } = await summary(page)
    expect(media.filter(m => m.kind === 'Video').map(m => m.path).sort()).toEqual([...files].sort())
    expect(copiesIn(project)).toEqual([expect.stringMatching(/^photo-.*\.jpg$/)])
    expect(all.map(hashOf), 'the originals stay the same').toEqual(before)
  } finally {
    await app.close()
  }
})
