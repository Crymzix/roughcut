import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryQuery } from '../../shared/library'
import type { MediaItem } from '../state/model'
import { FootageLibrary, splitLong, type LibraryDeps } from './library'
import { queryTerms } from './search'
import { LibraryStore, MAX_ATTEMPTS, type Segment } from './store'
import type { Picture, Vision } from './vision'

const BEACH = 'a'.repeat(64)
const MARKET = 'b'.repeat(64)
let dir: string
const open = () => new LibraryStore(path.join(dir, 'library.db'))
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'library-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const media = (hash: string, label: string, size: [number, number] = [1920, 1080], id = label): MediaItem => ({
  id, label, kind: 'Video', path_abs: `/home/u/${label}`, file_hash_blake3: hash,
  metadata: { duration_us: 4_000_000, video: { width: size[0], height: size[1] } },
} as unknown as MediaItem)

const picture = (over: Partial<Picture> = {}): Picture => ({ labels: [], text: [], faces: 0, score: 0.5, utility: false, ...over })
const segment = (over: Partial<Segment> = {}): Segment => ({
  start_us: 0, end_us: 1, keyframe_us: 0, brightness: null, motion: null, sharpness: null,
  flags: [], tags: [], text: [], faces: 0, quality: 0.5, utility: false, print: null, ...over,
})
const ask = (text: string, over: Partial<LibraryQuery> = {}): LibraryQuery => ({ text, orientation: 'any', usable_only: true, hide_similar: false, ...over })

function setup(items: MediaItem[], pictures: Record<string, Picture> = {}, over: Partial<LibraryDeps> = {}) {
  const pool = Object.fromEntries(items.map(i => [i.id, i]))
  const vision: Vision = {
    available: () => true,
    look: async files => files.map(f => pictures[f] ?? picture()),
    related: async terms => Object.fromEntries(terms.map(t => [t, t === 'sea' ? [{ label: 'ocean', distance: 0.93 }, { label: 'street', distance: 1.1 }] : []])),
  }
  const deps: LibraryDeps = {
    store: open(), vision, pool: () => pool, busy: () => false, send: vi.fn(),
    shots: vi.fn(async () => [{ start_us: 0, end_us: 4_000_000 }]),
    sound: vi.fn(async () => new Float32Array(0)),
    stats: async (_item, spans) => spans.map(() => ({ brightness: 0.5, motion: 0.1, sharpness: 0.02, flags: [] })),
    frames: async item => ({ files: [item.label!], dispose: async () => {} }),
    idleMs: 1, ...over,
  }
  return { library: new FootageLibrary(deps), deps, pool }
}
const settled = (library: FootageLibrary) => vi.waitFor(() => expect(library.status().queued).toBe(0))

describe('the job queue', () => {
  it('continues a job that a stopped app left running', () => {
    const before = open()
    before.enqueue([BEACH])
    expect(before.claim([BEACH])).toBe(BEACH)
    before.close()
    const after = open()
    expect(after.jobs([BEACH])[0]).toMatchObject({ state: 'queued', attempts: 1 })
    after.close()
  })

  it('gives up on a file that stops the app each time', () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const store = open()
      if (i === 0) store.enqueue([BEACH])
      expect(store.claim([BEACH])).toBe(BEACH)
      store.close()
    }
    const store = open()
    expect(store.jobs([BEACH])[0]).toMatchObject({ state: 'failed' })
    expect(store.claim([BEACH])).toBeNull()
    store.close()
  })

  it('claims only files of the open project', () => {
    const store = open()
    store.enqueue([BEACH])
    expect(store.claim([MARKET])).toBeNull()
    store.close()
  })

  it('leaves no partial result when a write fails', () => {
    const store = open()
    store.enqueue([BEACH])
    store.claim([BEACH])
    store.finish(BEACH, [segment()])
    expect(() => store.finish(BEACH, [segment(), segment({ start_us: null as never })])).toThrow()
    expect(store.segments([BEACH])).toHaveLength(1)
    store.close()
  })
})

describe('FootageLibrary', () => {
  it('analyzes one file once, also when another project holds it', async () => {
    const first = setup([media(BEACH, 'beach.mov')])
    first.library.analyze()
    await settled(first.library)
    first.library.close()
    const second = setup([media(BEACH, 'copy.mov', [1920, 1080], 'other-project')])
    expect(second.library.status()).toMatchObject({ total: 1, analyzed: 1 })
    second.library.analyze()
    await settled(second.library)
    expect(second.deps.shots).not.toHaveBeenCalled()
    expect((await second.library.search(ask(''))).moments[0]).toMatchObject({ media_id: 'other-project', label: 'copy.mov' })
    second.library.close()
  })

  it('reports a broken file and continues with the next', async () => {
    const { library } = setup([media(BEACH, 'broken.mov'), media(MARKET, 'market.mov')], {}, {
      shots: async item => { if (item.label === 'broken.mov') throw new Error('no video stream'); return [{ start_us: 0, end_us: 1_000_000 }] },
    })
    library.analyze()
    await settled(library)
    expect(library.status()).toMatchObject({ analyzed: 1, failed: [{ label: 'broken.mov', error: 'no video stream' }] })
    library.close()
  })

  it('keeps no result of a cancelled file, and can start it again', async () => {
    let finish = () => {}
    const gate = new Promise<void>(done => { finish = done })
    const { library } = setup([media(BEACH, 'beach.mov')], {}, { shots: async () => { await gate; return [{ start_us: 0, end_us: 1_000_000 }] } })
    library.analyze()
    await vi.waitFor(() => expect(library.status().running).toBe('beach.mov'))
    library.cancel()
    finish()
    await vi.waitFor(() => expect(library.status().running).toBeNull())
    expect(library.status()).toMatchObject({ analyzed: 0, queued: 0 })
    library.analyze()
    await vi.waitFor(() => expect(library.status().analyzed).toBe(1))
    library.close()
  })

  it('returns a job to the queue on close', async () => {
    const { library } = setup([media(BEACH, 'beach.mov')], {}, { shots: () => new Promise(() => {}) })
    library.analyze()
    await vi.waitFor(() => expect(library.status().running).toBe('beach.mov'))
    library.close()
    const store = open()
    expect(store.jobs([BEACH])[0]).toMatchObject({ state: 'queued', attempts: 0 })
    store.close()
  })

  it('waits while an export runs', async () => {
    let exporting = true
    const busy = vi.fn(() => exporting)
    const { library, deps } = setup([media(BEACH, 'beach.mov')], {}, { busy })
    library.analyze()
    await vi.waitFor(() => expect(busy.mock.calls.length).toBeGreaterThan(2))
    expect(deps.shots).not.toHaveBeenCalled()
    exporting = false
    await settled(library)
    expect(library.status().analyzed).toBe(1)
    library.close()
  })
})

describe('search', () => {
  const beach = picture({ labels: [{ name: 'ocean', confidence: 0.8 }, { name: 'boat', confidence: 0.6 }] })
  const market = picture({ labels: [{ name: 'street', confidence: 0.9 }], text: ['PAD THAI 60 BAHT'] })
  async function ready() {
    const made = setup([media(BEACH, 'one.mov', [1080, 1920]), media(MARKET, 'two.mov')], { 'one.mov': beach, 'two.mov': market })
    made.library.analyze()
    await settled(made.library)
    return made.library
  }
  const labels = async (library: FootageLibrary, query: LibraryQuery) => (await library.search(query)).moments.map(m => m.label)

  it('finds tags, word forms, related words, written text and file names', async () => {
    const library = await ready()
    expect(await labels(library, ask('ocean'))).toEqual(['one.mov'])
    expect(await labels(library, ask('boats'))).toEqual(['one.mov'])
    expect(await labels(library, ask('the sea'))).toEqual(['one.mov'])
    expect(await labels(library, ask('pad thai'))).toEqual(['two.mov'])
    expect(await labels(library, ask('two'))).toEqual(['two.mov'])
    expect(await labels(library, ask('elephant'))).toEqual([])
    library.close()
  })

  it('puts the moment that matches more words first', async () => {
    const library = await ready()
    expect(await labels(library, ask('ocean boat street'))).toEqual(['one.mov', 'two.mov'])
    library.close()
  })

  it('filters by orientation and quality', async () => {
    const library = await ready()
    expect(await labels(library, ask('', { orientation: 'portrait' }))).toEqual(['one.mov'])
    expect(await labels(library, ask('', { orientation: 'landscape' }))).toEqual(['two.mov'])
    library.close()
    const poor = setup([media('c'.repeat(64), 'poor.mov')], { 'poor.mov': picture({ score: -0.8 }) }).library
    poor.analyze()
    await settled(poor)
    expect(await labels(poor, ask(''))).toEqual([])
    expect(await labels(poor, ask('', { usable_only: false }))).toEqual(['poor.mov'])
    poor.close()
  })

  it('keeps a still tripod shot, and hides a black one', async () => {
    const flagged = (flag: string) => setup([media(flag[0]!.replace(/[^a-f]/, 'd').repeat(64), `${flag}.mov`)], {}, {
      stats: async (_i, spans) => spans.map(() => ({ brightness: 0.5, motion: 0, sharpness: 0.02, flags: [flag] })),
    }).library
    for (const [flag, shown] of [['freeze', 1], ['black', 0]] as const) {
      const library = flagged(flag)
      library.analyze()
      await settled(library)
      expect((await library.search(ask(''))).total).toBe(shown)
      library.close()
    }
  })

  it('groups shots with almost the same picture, and can hide all but the best', async () => {
    const print = (first: number) => Buffer.from(Int8Array.from([first, 90, 90, 90])).toString('base64')
    const { library } = setup([media(BEACH, 'take1.mov'), media(MARKET, 'take2.mov'), media('c'.repeat(64), 'market.mov')], {
      'take1.mov': picture({ score: 0.4, print: print(60) }), 'take2.mov': picture({ score: 0.6, print: print(70) }), 'market.mov': picture({ score: 0.2, print: Buffer.from(Int8Array.from([-90, -90, 90, -90])).toString('base64') }),
    })
    library.analyze()
    await settled(library)
    expect((await library.search(ask(''))).moments.map(m => [m.label, m.similar_to])).toEqual([['take2.mov', null], ['take1.mov', 'take2.mov:0'], ['market.mov', null]])
    expect(await library.search(ask('', { hide_similar: true }))).toMatchObject({ total: 2, hidden_similar: 1, moments: [{ label: 'take2.mov' }, { label: 'market.mov' }] })
    library.close()
  })

  it('treats query syntax as plain words', async () => {
    const library = await ready()
    for (const text of ['"', 'tags:ocean OR *', "ocean'; DROP TABLE jobs"]) await expect(library.search(ask(text))).resolves.toBeDefined()
    expect(library.status().analyzed).toBe(2)
    library.close()
  })
})

it('keeps the words that carry meaning', () => {
  expect(queryTerms('Show me the boats at Railay Beach')).toEqual(['boats', 'railay', 'beach'])
})

it('splits a long take without gaps', () => {
  const parts = splitLong([{ start_us: 0, end_us: 20_000_000 }, { start_us: 20_000_000, end_us: 21_000_000 }])
  expect(parts).toHaveLength(4)
  parts.slice(1).forEach((p, i) => expect(p.start_us).toBe(parts[i]!.end_us))
  expect(parts.at(-1)!.end_us).toBe(21_000_000)
})
