import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { ExportJobs } from '../exportJobs'
import { createActor } from './actor'
import { seededGen } from './ids'
import { createMediaImporter, type MediaImportDeps } from './mediaImport'
import { blankProject, rootComposition, type MediaItem } from './model'
import { mediaItemTemplate } from './mutations/media'
import { loadProjectFromJson, serializeProjectToJson } from './persistence'
import { createPoolFiles } from './poolFiles'
import type { TsActorHost } from './ts-actor-host'

const roots: string[] = []
afterEach(() => { for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')
const mtimeOf = (file: string) => Math.floor(statSync(file).mtimeMs / 1000)

/** A project folder and a drive on the real disk. */
function setup() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'linked-')))
  roots.push(root)
  const project = path.join(root, 'project')
  const drive = path.join(root, 'drive')
  mkdirSync(path.join(project, 'Media'), { recursive: true })
  mkdirSync(drive)
  const clip = path.join(drive, 'clip.mp4')
  writeFileSync(clip, 'the original bytes')
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'Linked'), idGen })
  const copy = vi.fn(async () => {})
  let link = true
  const deps: MediaImportDeps = {
    actor, enqueueDerivatives: async () => {}, enqueueWorkspaceCopy: copy, workspaceDir: () => project, linkOriginals: () => link,
    compute: {
      probeMedia: async file => {
        const id = idGen()
        return JSON.stringify({ ...mediaItemTemplate(id, 'Video', 4_000_000), path_abs: file, file_hash_blake3: `pending-${id}`,
          file_size: statSync(file).size, file_mtime: mtimeOf(file) })
      },
      hashMediaSource: async file => hashOf(file),
    },
    statPath: p => existsSync(p) ? { kind: statSync(p).isFile() ? 'file' : 'directory', readable: true } : null,
    realPath: p => existsSync(p) ? realpathSync(p) : p,
    fileKey: p => existsSync(p) ? String(statSync(p).ino) : null,
    platform: process.platform,
  }
  const importer = createMediaImporter(deps)
  const item = (id: string): MediaItem => actor.snapshot().media_pool[id]!
  const add = async (file: string, mayLink = true) => item((await importer.ensureImported(file, { mayLink })).mediaId)
  return { root, project, drive, clip, actor, copy, add, item, importer, choose: (on: boolean) => { link = on } }
}

it('links only when the user chose it, and leaves the items of the project as they are', async () => {
  const s = setup()
  s.choose(false)
  const copied = await s.add(s.clip)
  expect(copied.linked).toBeUndefined()
  expect(s.copy).toHaveBeenCalledExactlyOnceWith(copied.id, s.clip)
  s.choose(true)
  expect(await s.add(s.clip)).toEqual(copied)
  const other = path.join(s.drive, 'other.mp4')
  writeFileSync(other, 'another original')
  expect(await s.add(other)).toMatchObject({ linked: true, path_abs: other, path_rel: null })
  expect(s.copy).toHaveBeenCalledOnce()
})

it('copies a file that the user did not choose, and a file that already lies in the project folder', async () => {
  const s = setup()
  expect((await s.add(s.clip, false)).linked).toBeUndefined()
  const inside = path.join(s.project, 'notes', 'inside.mp4')
  mkdirSync(path.dirname(inside))
  writeFileSync(inside, 'a file next to the project')
  expect((await s.add(inside)).linked).toBeUndefined()
  expect(s.copy).toHaveBeenCalledTimes(2)
})

it('keeps the link through save and open', async () => {
  const s = setup()
  const linked = await s.add(s.clip)
  const { project, upgradedFrom } = loadProjectFromJson(serializeProjectToJson(s.actor.snapshot()), { dir: s.project, platform: process.platform })
  expect(upgradedFrom).toBeNull()
  expect(project.media_pool[linked.id]).toMatchObject({ linked: true, path_abs: s.clip, path_rel: null })
})

it('reads a disconnected original as missing, and relinks only a file with the same bytes', async () => {
  const s = setup()
  const linked = await s.add(s.clip)
  const files = createPoolFiles({
    stat: p => existsSync(p) ? { size: statSync(p).size, mtimeSecs: mtimeOf(p) } : null,
    statAsync: async p => existsSync(p) ? { size: statSync(p).size, mtimeSecs: mtimeOf(p) } : null,
    hash: async p => hashOf(p), confirmed: () => {}, changed: () => {},
  })
  expect(await files.settle(s.item(linked.id))).toBe('present')
  const away = path.join(s.root, 'moved')
  renameSync(s.drive, away)
  expect(await files.settle(s.item(linked.id))).toBe('missing')

  const lookalike = path.join(away, 'same-size.mp4')
  writeFileSync(lookalike, 'THE ORIGINAL BYTES')
  expect((await s.add(lookalike)).id).not.toBe(linked.id)

  const moved = path.join(away, 'clip.mp4')
  const found = await s.importer.ensureImported(moved, { mayLink: true })
  expect(found).toMatchObject({ mediaId: linked.id, disposition: 'relinked' })
  expect(s.item(linked.id)).toMatchObject({ linked: true, path_abs: moved, path_rel: null })
  expect(await files.settle(s.item(linked.id))).toBe('present')
  expect(s.copy).not.toHaveBeenCalled()
})

it('removes a linked item from the project and leaves its file', async () => {
  const s = setup()
  const linked = await s.add(s.clip)
  expect(s.actor.dispatch('remove_media', { media: linked.id, force: true }).ok).toBe(true)
  expect(readFileSync(s.clip, 'utf8')).toBe('the original bytes')
})

it('refuses an export over a linked original, also when the user agreed to overwrite', async () => {
  const s = setup()
  await s.add(s.clip)
  const project = structuredClone(s.actor.snapshot())
  rootComposition(project).duration_us = 1_000_000
  s.actor.replaceState(project)
  const native = vi.fn(async () => null)
  const host = { actor: s.actor, openedProject: () => ({ dir: s.project }), handleInvoke: async () => null } as unknown as TsActorHost
  const jobs = new ExportJobs({ host: () => host, send: vi.fn(), native })
  const job = await jobs.start({ output_path: s.clip, on_conflict: 'overwrite' }, false)
  expect(job).toMatchObject({ state: 'failed', error: { detail: expect.stringContaining('original file') } })
  expect(native).not.toHaveBeenCalledWith('export_prepare_output', expect.anything())
  expect(readFileSync(s.clip, 'utf8')).toBe('the original bytes')
})
