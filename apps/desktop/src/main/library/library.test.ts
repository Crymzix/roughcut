import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryQuery } from '../../shared/library'
import type { LibraryAi } from '../ai/local-models'
import type { MediaItem } from '../state/model'
import { FootageLibrary, splitLong, type LibraryDeps } from './library'
import { queryTerms } from './search'
import { LibraryStore, MAX_ATTEMPTS, type Segment } from './store'
import type { Detection, Picture, Vision } from './vision'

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

const noModels: LibraryAi = {
  route: () => ({ ready: false, model: null, off: 'not_selected' }), picturesPerDescription: () => 1, settle: () => {},
  pictures: async () => { throw new Error('off') }, texts: async () => { throw new Error('off') }, speech: async () => { throw new Error('off') }, describe: async () => { throw new Error('off') },
}

function setup(items: MediaItem[], pictures: Record<string, Picture> = {}, over: Partial<LibraryDeps> = {}) {
  const pool = Object.fromEntries(items.map(i => [i.id, i]))
  const vision: Vision = {
    available: () => true, sounds: async () => ({ speech: [], singing: [], music: [], crowd: [] }),
    pixels: async files => new Uint8Array(files.length), jpeg: async files => files.map(() => ''),
    focus: async files => files.map(() => null), subjects: async files => files.map(() => ({ status: 'success', subjects: [] })),
    look: async files => files.map(f => pictures[f] ?? picture()),
    related: async terms => Object.fromEntries(terms.map(t => [t, t === 'sea' ? [{ label: 'ocean', distance: 0.93 }, { label: 'street', distance: 1.1 }] : []])),
  }
  const deps: LibraryDeps = {
    store: open(), vision, ai: noModels, pool: () => pool, busy: () => false, send: vi.fn(),
    shots: vi.fn(async () => [{ start_us: 0, end_us: 4_000_000 }]),
    sound: vi.fn(async () => new Float32Array(0)),
    stats: async (_item, spans) => spans.map(() => ({ brightness: 0.5, motion: 0.1, sharpness: 0.02, flags: [] })),
    frames: async (item, times) => ({ files: times.map(() => item.label!), dispose: async () => {} }),
    strip: async (item, start) => ({ files: [item.label!], timesUs: [start], dispose: async () => {} }),
    idleMs: 1, ...over,
  }
  return { library: new FootageLibrary(deps), deps, pool }
}
const settled = (library: FootageLibrary) => vi.waitFor(() => expect(library.status().queued).toBe(0))

describe('subjects over time', () => {
  it('looks once at each part, removes the pictures, and knows nothing without the picture helper', async () => {
    const dispose = vi.fn(async () => {})
    const strip = vi.fn(async (_: MediaItem, start: number) => ({ files: ['1', '2'], timesUs: [start, start + 200_000], dispose }))
    const { library, deps } = setup([media(BEACH, 'beach')], {}, { strip })
    const seen = await library.subjects('beach', 1_000_000, 400_000)
    expect(seen!.map(f => f.t_us)).toEqual([1_000_000, 1_200_000])
    expect(await library.subjects('beach', 1_000_000, 400_000)).toEqual(seen)
    expect([strip.mock.calls.length, dispose.mock.calls.length]).toEqual([1, 1])
    deps.vision.available = () => false
    expect(await library.subjects('beach', 0, 400_000)).toBeNull()
    library.close()
  })
})

describe('a picture helper that fails', () => {
  const strip = async (_: MediaItem, start: number) => ({ files: ['1', '2', '3'], timesUs: [start, start + 200_000, start + 400_000], dispose: async () => {} })
  const bad: Detection = { status: 'unknown', code: 'detector', message: 'object: no memory' }
  const good: Detection = { status: 'success', subjects: [] }

  it('does not report a failure as a picture without a subject, and looks again the next time', async () => {
    const { library, deps } = setup([media(BEACH, 'beach')], {}, { strip })
    deps.vision.subjects = async () => [bad, bad, good]
    await expect(library.subjects('beach', 0, 600_000)).rejects.toMatchObject({ code: 'detector' })
    deps.vision.subjects = async () => [good, good, good]
    expect(await library.subjects('beach', 0, 600_000)).toHaveLength(3)
    library.close()
  })

  it('uses the times that have an answer, but does not keep the result', async () => {
    const { library, deps } = setup([media(BEACH, 'beach')], {}, { strip })
    deps.vision.subjects = async () => [good, bad, good]
    expect((await library.subjects('beach', 0, 600_000))!.map(f => f.t_us)).toEqual([0, 400_000])
    deps.vision.subjects = async () => [good, good, good]
    expect(await library.subjects('beach', 0, 600_000)).toHaveLength(3)
    library.close()
  })
})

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
    await vi.waitFor(() => expect(library.status().running?.label).toBe('beach.mov'))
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
    await vi.waitFor(() => expect(library.status().running?.label).toBe('beach.mov'))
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

describe('the layers of the models', () => {
  const sea = [1, 0], food = [0, 1]
  const shows = (text: string) => ({ text, activities: [], objects: [], setting: '', mood: [], shot: 'wide' as const, opening: 5, ending: 5 })
  /** Models with two directions of meaning: the sea and the food. */
  function models(over: Partial<LibraryAi> = {}, version: Record<string, string> = {}): LibraryAi & { [K in keyof LibraryAi]: LibraryAi[K] } {
    const towards = (t: string) => new Float32Array(/sea|boat|mer/i.test(t) ? sea : /food|soup/i.test(t) ? food : [0, 0])
    return {
      route: layer => ({ ready: true, model: layer, name: layer, maker: `${layer}@${version[layer] ?? '1'}` }),
      picturesPerDescription: () => 1, settle: vi.fn(),
      pictures: vi.fn(async (files: readonly string[]) => files.map(f => new Float32Array(f.startsWith('beach') ? sea : food))),
      texts: vi.fn(async (_kind: string, texts: readonly string[]) => texts.map(towards)),
      speech: vi.fn(async () => ({ language: 'fr', phrases: [{ start_us: 0, end_us: 2_000_000, text: 'Regardez la mer' }] })),
      describe: vi.fn(async (files: readonly string[]) => shows(files[0]!.startsWith('beach') ? 'A long shore.' : 'A bowl of soup.')),
      ...over,
    }
  }
  const spoken = (hash: string, label: string): MediaItem => { const m = media(hash, label); return { ...m, metadata: { ...m.metadata, audio: {} } } as MediaItem }
  const done = (library: FootageLibrary) => vi.waitFor(() => expect(library.status().steps_left).toBe(0))

  it('offers usable video parts one time, and finds them by what the video model saw and heard', async () => {
    const photo = { ...media('c'.repeat(64), 'photo.jpg'), kind: 'Image' as const }
    const { library } = setup([media(BEACH, 'beach.mov'), media(MARKET, 'black.mov'), photo], { 'black.mov': picture({ utility: true }) })
    expect(library.watchable()).toEqual([])
    library.analyze()
    await done(library)
    const part = { start_us: 0, end_us: 4_000_000 }
    expect(library.watchable()).toEqual([{ hash: BEACH, label: 'beach.mov', path: '/home/u/beach.mov', parts: [part] }])
    expect((await library.search(ask('dolphin'))).moments).toEqual([])
    library.addNotes(BEACH, 'model/1', [{ ...part, note: { text: 'A dolphin jumps.', sound: 'People cheer', problem: '', best_us: 1_000_000, opening: 9, ending: 2 } }])
    expect(library.watchable()[0]!.parts).toEqual([])
    for (const word of ['dolphin', 'cheer']) expect((await library.search(ask(word))).moments[0]).toMatchObject({ label: 'beach.mov', src_keyframe_us: 1_000_000, watched: { text: 'A dolphin jumps.' }, found_by: ['description'] })
    library.close()
  })

  const labels = async (library: FootageLibrary, q: LibraryQuery) => (await library.search(q)).moments.map(m => m.label)

  it('adds each layer once, and uses it again after a restart', async () => {
    const ai = models()
    const first = setup([spoken(BEACH, 'beach.mov')], {}, { ai })
    first.library.analyze()
    await done(first.library)
    expect(first.library.status()).toMatchObject({ steps_done: 5, improvable: 0, failed: [] })
    first.library.close()
    const again = models()
    const second = setup([spoken(BEACH, 'beach.mov')], {}, { ai: again })
    second.library.analyze()
    await done(second.library)
    for (const job of ['pictures', 'speech', 'describe'] as const) expect(again[job]).not.toHaveBeenCalled()
    expect((await second.library.search(ask('sea'))).moments[0]).toMatchObject({ label: 'beach.mov', shows: { text: 'A long shore.' }, says: 'Regardez la mer' })
    second.library.close()
  })

  it('finds a moment by the picture, by a sentence in another language and by the description', async () => {
    const { library } = setup([spoken(BEACH, 'beach.mov'), media(MARKET, 'market.mov')], {}, { ai: models() })
    library.analyze()
    await done(library)
    const found = (await library.search(ask('boat'))).moments
    expect(found.map(m => m.label)).toEqual(['beach.mov'])
    expect(found[0]!.found_by).toEqual(expect.arrayContaining(['picture', 'meaning']))
    expect(found[0]!.says).toBe('Regardez la mer')
    expect((await library.search(ask('soup'))).moments[0]).toMatchObject({ label: 'market.mov', found_by: expect.arrayContaining(['description']) })
    expect(await labels(library, ask('snow'))).toEqual([])
    expect(await labels(library, ask('', { speech: 'with' }))).toEqual(['beach.mov'])
    expect(await labels(library, ask('', { speech: 'without' }))).toEqual(['market.mov'])
    library.close()
  })

  it('keeps old results, offers new ones after a model change, and makes only the changed layers', async () => {
    const first = setup([spoken(BEACH, 'beach.mov')], {}, { ai: models() })
    first.library.analyze()
    await done(first.library)
    first.library.close()
    const ai = models({}, { speech: '2' })
    const { library } = setup([spoken(BEACH, 'beach.mov')], {}, { ai })
    expect(library.status()).toMatchObject({ improvable: 1, steps_left: 0 })
    expect((await library.search(ask('mer'))).moments[0]!.says).toBe('Regardez la mer')
    library.analyze()
    await done(library)
    expect(ai.speech).toHaveBeenCalledTimes(1)
    expect(ai.pictures).not.toHaveBeenCalled()
    expect(ai.describe).not.toHaveBeenCalled()
    library.close()
  })

  it('keeps the other layers when one model fails', async () => {
    const { library } = setup([spoken(BEACH, 'beach.mov')], {}, { ai: models({ speech: async () => { throw new Error('no sound') } }) })
    library.analyze()
    await done(library)
    expect(library.status()).toMatchObject({ analyzed: 1, improvable: 0, failed: [{ label: 'beach.mov', layer: 'speech', error: 'no sound' }] })
    expect((await library.search(ask('sea'))).moments).toHaveLength(1)
    library.close()
  })

  it('stops a model at the request of the user, and continues later', async () => {
    let stopped = false
    const hang = (_: unknown, signal: AbortSignal) => new Promise<never>((_ok, no) => signal.addEventListener('abort', () => { stopped = true; no(new Error('aborted')) }))
    const { library } = setup([spoken(BEACH, 'beach.mov')], {}, { ai: models({ describe: hang }) })
    library.analyze()
    await vi.waitFor(() => expect(library.status().running?.layer).toBe('description'))
    library.cancel()
    await done(library)
    expect(stopped).toBe(true)
    expect(library.status()).toMatchObject({ failed: [], improvable: 1 })
    library.close()
  })

  it('still searches with words when a model cannot answer', async () => {
    const { library } = setup([media(BEACH, 'beach.mov')], { 'beach.mov': picture({ labels: [{ name: 'ocean', confidence: 0.9 }] }) }, { ai: models({ texts: async (kind, t) => { if (kind !== 'passage') throw new Error('stopped'); return t.map(() => new Float32Array(sea)) } }) })
    library.analyze()
    await done(library)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await labels(library, ask('ocean'))).toEqual(['beach.mov'])
    vi.restoreAllMocks()
    library.close()
  })
})
