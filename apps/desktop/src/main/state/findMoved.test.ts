import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findMoved } from './findMoved'
import type { MediaItem } from './model'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'find-moved-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const put = (name: string, text: string) => { const at = path.join(dir, name); mkdirSync(path.dirname(at), { recursive: true }); writeFileSync(at, text); return at }
const item = (id: string, name: string, text: string, more: Partial<MediaItem> = {}) => ({ id, path_abs: `/gone/${name}`, file_size: text.length, file_hash_blake3: `hash of ${text}`, ...more }) as MediaItem
const pool = (...items: MediaItem[]) => Object.fromEntries(items.map(m => [m.id, m]))
const deps = (hashFile = async (file: string) => `hash of ${readFileSync(file, 'utf8')}`) => ({ exists: (f: string) => !f.startsWith('/gone/'), hashFile })

describe('findMoved', () => {
  it('finds each lost file by its content, in folders below and with a new name', async () => {
    const a = put('one/clip.mp4', 'first'), b = put('one/two/renamed.mp4', 'other clip')
    const { found, missing } = await findMoved(pool(item('a', 'clip.mp4', 'first'), item('b', 'old.mp4', 'other clip')), dir, deps())
    expect(new Map(found.map(f => [f.media, f.path]))).toEqual(new Map([['a', a], ['b', b]]))
    expect(missing).toBe(0)
  })

  it('refuses a file with the same name and size and another content', async () => {
    put('clip.mp4', 'wrong')
    expect(await findMoved(pool(item('a', 'clip.mp4', 'first')), dir, deps())).toEqual({ found: [], missing: 1 })
  })

  it('reads only files of the right size, and nothing when no file is lost', async () => {
    put('clip.mp4', 'first'); put('large.mov', 'a much longer file')
    const hash = vi.fn(async () => 'hash of first')
    await findMoved(pool(item('a', 'clip.mp4', 'first')), dir, deps(hash))
    expect(hash).toHaveBeenCalledTimes(1)
    hash.mockClear()
    const here = put('here.mp4', 'first')
    expect(await findMoved(pool(item('a', 'clip.mp4', 'first', { path_abs: here })), dir, deps(hash))).toEqual({ found: [], missing: 0 })
    expect(hash).not.toHaveBeenCalled()
  })

  it('leaves a file without a known content, or that it cannot read, as missing', async () => {
    put('clip.mp4', 'first')
    expect((await findMoved(pool(item('a', 'clip.mp4', 'first', { file_hash_blake3: 'pending-a' })), dir, deps())).missing).toBe(1)
    expect((await findMoved(pool(item('a', 'clip.mp4', 'first')), dir, deps(async () => { throw new Error('unreadable') }))).missing).toBe(1)
  })
})
