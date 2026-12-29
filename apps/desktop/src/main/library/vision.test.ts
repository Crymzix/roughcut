import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { visionHelper } from './vision'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'vision-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const program = (body: string) => {
  const file = path.join(dir, 'helper')
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return file
}
const fails = { detector: 'object', code: 'NSOSStatusErrorDomain:-6662', message: 'no memory' }
const face = { kind: 'face', confidence: 0.9, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }

describe.skipIf(process.platform === 'win32')('the answers of the picture helper', () => {
  const says = (answer: unknown) => visionHelper(program(`cat > /dev/null; cat <<'END'\n${JSON.stringify(answer)}\nEND`))

  it('tells an empty picture from a failure, and keeps what the other detectors found', async () => {
    const helper = says([
      { subjects: [], unreadable: false, failures: [] },
      { subjects: [], unreadable: false, failures: [fails] },
      { subjects: [face], unreadable: false, failures: [fails] },
      { subjects: [], unreadable: true, failures: [] },
    ])
    expect(await helper.subjects(['a', 'b', 'c', 'd'])).toEqual([
      { status: 'success', subjects: [] },
      { status: 'unknown', code: 'detector', message: expect.stringContaining('-6662') },
      { status: 'success', subjects: [face] },
      { status: 'unknown', code: 'unreadable', message: expect.any(String) },
    ])
  })

  it('fails when no picture has a point because of a failure', async () => {
    await expect(says([{ unreadable: false, failures: [fails] }]).focus(['a'])).rejects.toMatchObject({ code: 'detector' })
    expect(await says([{ unreadable: false, failures: [] }]).focus(['a'])).toEqual([null])
    expect(await says([{ unreadable: true, failures: [] }, { unreadable: false, failures: [], point: { x: 0.5, y: 0.5 } }]).focus(['a', 'b'])).toEqual([null, { x: 0.5, y: 0.5 }])
  })

  it('names a helper that is absent or stops', async () => {
    await expect(visionHelper(path.join(dir, 'none')).subjects(['a'])).rejects.toMatchObject({ code: 'cannot_start' })
    await expect(visionHelper(program('exit 3')).subjects(['a'])).rejects.toMatchObject({ code: 'stopped' })
  })
})

const HELPER = path.resolve(import.meta.dirname, '../../../out/vision/roughcut-vision')
describe.skipIf(!existsSync(HELPER))('the real picture helper in a sandbox', () => {
  const inside = (denied: string) => visionHelper(program(`exec /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny ${denied})' '${HELPER}' "$@"`))
  /** A gray BMP file with a red square. */
  const drawing = () => {
    const [w, h] = [640, 360]
    const file = path.join(dir, 'square.bmp')
    const bytes = Buffer.alloc(54 + w * h * 3, 0xb0)
    bytes.fill(0, 0, 54)
    bytes.write('BM')
    bytes.writeUInt32LE(bytes.length, 2)
    for (const [at, value] of [[10, 54], [14, 40], [18, w], [22, h]] as const) bytes.writeUInt32LE(value, at)
    bytes.writeUInt16LE(1, 26)
    bytes.writeUInt16LE(24, 28)
    for (let y = 120; y < 240; y++) for (let x = 200; x < 320; x++) bytes.set([0x20, 0x30, 0xd0], 54 + (y * w + x) * 3)
    writeFileSync(file, bytes)
    return file
  }

  it('reports a graphics device that it cannot use', async () => {
    expect(await inside('iokit-open').subjects([drawing()])).toMatchObject([{ status: 'unknown', code: 'detector' }])
  })

  it('works on the processor when the system refuses the faster devices', async () => {
    expect(await inside('mach-lookup').subjects([drawing()])).toMatchObject([{ status: 'success', subjects: [{ kind: 'object' }] }])
  })
})
