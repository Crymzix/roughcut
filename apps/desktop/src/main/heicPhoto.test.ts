import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { capturedAt } from './creation/capture'
import { mediaIn } from './creation/files'
import { convertHeic } from './heicPhoto'
import { createActor } from './state/actor'
import { seededGen } from './state/ids'
import { createMediaImporter, type MediaImportDeps } from './state/mediaImport'
import { blankProject } from './state/model'
import { mediaItemTemplate } from './state/mutations/media'

let root = ''
beforeAll(() => { root = mkdtempSync(path.join(tmpdir(), 'heic-')) })
afterAll(() => rmSync(root, { recursive: true, force: true }))

const hashOf = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

function importerFor(project: string, convert?: MediaImportDeps['convertHeic']) {
  const idGen = seededGen()
  const actor = createActor({ initial: blankProject(idGen, 'Photos'), idGen })
  const copy = vi.fn(async () => {})
  const importer = createMediaImporter({
    actor, enqueueDerivatives: async () => {}, enqueueWorkspaceCopy: copy, workspaceDir: () => project, linkOriginals: () => true,
    compute: {
      probeMedia: async file => { const id = idGen(); return JSON.stringify({ ...mediaItemTemplate(id, 'Image', null), path_abs: file, file_hash_blake3: `pending-${id}`, file_size: readFileSync(file).length }) },
      hashMediaSource: async file => hashOf(file),
    },
    statPath: () => ({ kind: 'file', readable: true }), ...(convert ? { convertHeic: convert } : {}),
  })
  return { actor, copy, importer }
}

it('counts a HEIC photo as a picture of the footage', async () => {
  const photo = path.join(root, 'listed.HEIC')
  writeFileSync(photo, 'x')
  expect(await mediaIn([photo])).toEqual({ files: [photo], pictures: 1, unsupported: [] })
})

it('says that it cannot open a HEIC where nothing can convert it, and imports nothing', async () => {
  const { actor, importer } = importerFor(root)
  await expect(importer.ensureImported('/photos/one.heic')).rejects.toThrow(/cannot open \/photos\/one\.heic: .*cannot read HEIC/)
  expect(actor.snapshot().media_pool).toEqual({})
})

it.skipIf(process.platform === 'darwin')('gives the reason on a system other than a Mac', async () => {
  const photo = path.join(root, 'other.heic')
  writeFileSync(photo, 'x')
  await expect(convertHeic(photo, path.join(root, 'other'))).rejects.toThrow(/only a Mac/)
})

describe.skipIf(process.platform !== 'darwin')('HEIC photos on a Mac', () => {
  const WIDE = [4032, 3024] as const
  /** Red, with a blue mark in the top left corner and a green mark in the top right corner. */
  function heic(name: string, [width, height]: readonly [number, number], orientation: number): string {
    const jpeg = path.join(root, `${name}.source.jpg`)
    const mark = `${width / 4}:${height / 4}`
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=red:s=${width}x${height},drawbox=0:0:${mark}:blue:fill,drawbox=${width * 3 / 4}:0:${mark}:lime:fill`,
      '-frames:v', '1', '-q:v', '2', '-pix_fmt', 'yuvj444p', jpeg])
    const tiff = Buffer.alloc(76)
    tiff.write('MM\0*', 'latin1')
    tiff.writeUInt32BE(8, 4)
    tiff.writeUInt16BE(2, 8)
    tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18)
    tiff.writeUInt16BE(0x8769, 22); tiff.writeUInt16BE(4, 24); tiff.writeUInt32BE(1, 26); tiff.writeUInt32BE(38, 30)
    tiff.writeUInt16BE(1, 38)
    tiff.writeUInt16BE(0x9003, 40); tiff.writeUInt16BE(2, 42); tiff.writeUInt32BE(20, 44); tiff.writeUInt32BE(56, 48)
    tiff.write('2023:07:14 09:30:00\0', 56, 'latin1')
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
    const head = Buffer.from([0xff, 0xe1, 0, 0])
    head.writeUInt16BE(exif.length + 2, 2)
    const plain = readFileSync(jpeg)
    writeFileSync(jpeg, Buffer.concat([plain.subarray(0, 2), head, exif, plain.subarray(2)]))
    const out = path.join(root, `${name}.heic`)
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', '-m', '/System/Library/ColorSync/Profiles/Display P3.icc', jpeg, '--out', out], { stdio: 'ignore' })
    return out
  }
  /** The corners as a reader sees them that knows nothing of EXIF, and the size. */
  function seen(file: string) {
    const [width, height] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',').map(Number)
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-noautorotate', '-i', file, '-frames:v', '1', '-vf', 'scale=8:8:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    const at = (x: number, y: number) => { const p = [...rgb.subarray((y * 8 + x) * 3, (y * 8 + x) * 3 + 3)]; return 'RGB'[p.indexOf(Math.max(...p))] }
    return { size: [width, height], corners: at(0, 0)! + at(7, 0)! + at(7, 7)! + at(0, 7)! }
  }

  it.each([
    ['landscape', WIDE, 1, WIDE, 'BGRR'],
    ['portrait', [3024, 4032], 1, [3024, 4032], 'BGRR'],
    ['mirrored', WIDE, 2, WIDE, 'GBRR'],
    ['upside down', WIDE, 3, WIDE, 'RRBG'],
    ['flipped', WIDE, 4, WIDE, 'RRGB'],
    ['mirrored on its side', WIDE, 5, [3024, 4032], 'BRRG'],
    ['turned right', WIDE, 6, [3024, 4032], 'RBGR'],
    ['mirrored on its other side', WIDE, 7, [3024, 4032], 'RGBR'],
    ['turned left', WIDE, 8, [3024, 4032], 'GRRB'],
  ] as const)('makes an upright JPEG of a %s photo and keeps its color profile, its date and the original', async (name, stored, orientation, size, corners) => {
    const photo = heic(name, stored, orientation)
    const before = hashOf(photo)
    const jpeg = await convertHeic(photo, path.join(root, 'media'))
    expect(seen(jpeg)).toEqual({ size: [...size], corners })
    const profile = (file: string) => execFileSync('/usr/bin/sips', ['-g', 'profile', file], { encoding: 'utf8' }).split('profile:')[1]!.trim()
    expect(profile(jpeg)).toBe(profile(photo))
    expect(profile(jpeg)).toBe('Display P3')
    expect(await capturedAt(photo, true)).toBe(Date.UTC(2023, 6, 14, 9, 30))
    expect(await capturedAt(jpeg, true)).toBe(Date.UTC(2023, 6, 14, 9, 30))
    expect(hashOf(photo)).toBe(before)
  }, 30_000)

  it('puts one JPEG in the project for one photo, also when originals are linked', async () => {
    const project = path.join(root, 'project')
    mkdirSync(path.join(project, 'Media'), { recursive: true })
    const photo = heic('once', WIDE, 6)
    const renamed = path.join(root, 'the same photo.HEIC')
    writeFileSync(renamed, readFileSync(photo))
    const { actor, copy, importer } = importerFor(project, (p, dir) => convertHeic(p, path.join(dir!, 'Media')))
    const imports = [photo, photo, renamed].map(file => importer.ensureImported(file, { mayLink: true }))
    const ids = new Set((await Promise.all(imports)).map(o => o.mediaId))
    ids.add((await importer.ensureImported(photo, { mayLink: true })).mediaId)
    expect(ids.size).toBe(1)
    const [item] = Object.values(actor.snapshot().media_pool)
    const files = readdirSync(path.join(project, 'Media'))
    expect(files).toHaveLength(1)
    expect(item).toMatchObject({ kind: 'Image', path_rel: `Media/${files[0]}` })
    expect(item!.linked).toBeUndefined()
    expect(copy).not.toHaveBeenCalled()
  }, 30_000)

  it('names a damaged photo, imports nothing and leaves no file', async () => {
    const project = path.join(root, 'damaged')
    mkdirSync(path.join(project, 'Media'), { recursive: true })
    const photo = path.join(root, 'damaged.heic')
    writeFileSync(photo, 'not a photo')
    const { actor, importer } = importerFor(project, (p, dir) => convertHeic(p, path.join(dir!, 'Media')))
    await expect(importer.ensureImported(photo)).rejects.toThrow(/cannot open .*damaged\.heic: macOS cannot decode/)
    expect(actor.snapshot().media_pool).toEqual({})
    expect(readdirSync(path.join(project, 'Media'))).toEqual([])
  })
})
