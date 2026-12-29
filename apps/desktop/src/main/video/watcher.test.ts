import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServiceRefused } from '../assistant/providers'
import { AssistantStore, DEFAULT_SETTINGS } from '../assistant/store'
import type { WatchableClip } from '../library/library'
import type { PartNote } from '../library/store'
import { MOST_QUESTION } from '../creation/plan'
import { geminiVideo, NoUse, ServiceBusy, type WatchRequest, type WatchService } from './gemini'
import { LONGEST_VIDEO_US, OverLimit, piecesOf, VideoWatcher, type VideoDeps } from './watcher'

const S = 1_000_000
const parts = (...at: Array<[number, number]>) => at.map(([a, b]) => ({ start_us: a * S, end_us: b * S }))
const clip = (hash: string, ...at: Array<[number, number]>): WatchableClip => ({ hash, label: `${hash}.mov`, path: `/home/u/${hash}.mov`, parts: parts(...at) })
const usage = { model: 'gemini-helium', input: 1000, output: 100, cache_read: 0, cache_write: 0 }
const describeAll: WatchService = async ({ prompt }) => ({ usage, json: { parts: [...prompt.matchAll(/^Part (\d+): ([\d.]+) to ([\d.]+)$/gm)]
  .map(([, part, from]) => ({ part: Number(part), shows: `Boat ${part}`, sound: 'Waves', problem: '', best_s: Number(from) + 1, opening: 8, ending: 2 })) } })

let store: AssistantStore
beforeEach(() => { store = new AssistantStore(path.join(mkdtempSync(path.join(tmpdir(), 'video-')), 'assistant.db')) })
afterEach(() => store.close())

function setup(service: WatchService, clips: WatchableClip[], over: Partial<VideoDeps> = {}) {
  const left = structuredClone(clips)
  const added: Array<{ hash: string; notes: readonly PartNote[] }> = []
  const seen: WatchRequest[] = []
  const small = vi.fn(async () => Buffer.from('mp4'))
  const watcher = new VideoWatcher({
    store, project: () => 'p1', key: () => 'k', hasKey: () => true, send: () => {}, small, render: async () => '/home/u/check.mp4', waitsMs: [0, 0],
    check: async () => {}, service: () => r => { seen.push(r); return service(r) },
    library: () => ({ watchable: () => left, addNotes: (hash, _by, notes) => { added.push({ hash, notes }); const c = left.find(c => c.hash === hash)!; c.parts = c.parts.filter(p => !notes.some(n => n.start_us === p.start_us)) } }),
    ...over,
  })
  return { watcher, added, seen, small }
}

describe('the permission for videos', () => {
  it('sends nothing before the user allows it, and nothing after it ends', async () => {
    const { watcher, seen, small } = setup(describeAll, [clip('a', [0, 4])])
    expect(watcher.state().permission).toBe('ask')
    await expect(watcher.watchClips()).rejects.toThrow(/did not allow/)
    await expect(watcher.watchTimeline(0, S, 1, new AbortController().signal)).rejects.toThrow(/did not allow/)
    watcher.allow(true)
    expect(store.profile()).toBe('balanced')
    store.setProfile('local')
    watcher.profileChanged()
    store.setProfile('balanced')
    await expect(watcher.watchClips(), 'the private profile ends the permission').rejects.toThrow(/did not allow/)
    watcher.allow(true)
    watcher.allow(false)
    await expect(watcher.watchClips()).rejects.toThrow(/did not allow/)
    expect(seen).toEqual([])
    expect(small).not.toHaveBeenCalled()
  })

  it('needs a key', () => {
    const { watcher } = setup(describeAll, [], { hasKey: () => false })
    expect(() => watcher.allow(true)).toThrow(/key/)
    expect(store.videos()).toBe('ask')
  })
})

describe('the notes of a clip', () => {
  it('puts neighbouring parts in one request, inside the limits, and splits at a part that is left out', () => {
    expect(piecesOf(clip('a', [0, 4], [4, 8], [12, 16])).map(p => p.parts.length)).toEqual([2, 1])
    const long = piecesOf(clip('a', ...Array.from({ length: 60 }, (_, i): [number, number] => [i * 8, i * 8 + 8])))
    expect(long.flatMap(p => p.parts)).toHaveLength(60)
    for (const { parts } of long) expect(parts.at(-1)!.end_us - parts[0]!.start_us).toBeLessThanOrEqual(LONGEST_VIDEO_US)
  })

  it('gives each part its note with times of the file, then has nothing left to pay for', async () => {
    const { watcher, added, small, seen } = setup(describeAll, [clip('a', [10, 14], [14, 18])])
    watcher.allow(true)
    const { left } = watcher.state()
    await watcher.watchClips()
    expect(small).toHaveBeenCalledWith('/home/u/a.mov', 10 * S, 18 * S, expect.anything())
    expect(added[0]!.notes.map(n => [n.start_us / S, n.note.best_us / S, n.note.text])).toEqual([[10, 11, 'Boat 1'], [14, 15, 'Boat 2']])
    expect(watcher.state()).toMatchObject({ left: { clips: 0, most_usd: 0 }, watched_clips: 1, running: null, ended: null })
    const spent = store.spentMonth(new Date())
    expect(spent).toBeCloseTo((1000 * 1.5 + 100 * 7.5) / 1e6)
    expect(spent).toBeLessThan(left.most_usd)
    expect(left.about_usd).toBeLessThan(left.most_usd)
    expect(JSON.stringify(seen.map(s => s.prompt)), 'no file name or path').not.toMatch(/a\.mov|home/)
  })

  it('does not believe a best instant outside its part', async () => {
    const { watcher, added } = setup(async () => ({ usage, json: { parts: [{ part: 1, shows: 'Boat', sound: '', problem: '', best_s: 99, opening: 1, ending: 1 }] } }), [clip('a', [2, 6])])
    watcher.allow(true)
    await watcher.watchClips()
    expect(added[0]!.notes[0]!.note.best_us).toBe(4 * S)
  })

  it('goes on after one bad answer, names the file, and counts its cost', async () => {
    let n = 0
    const { watcher, added } = setup(async r => { if (++n === 1) throw new NoUse('blocked', usage); return describeAll(r) }, [clip('a', [0, 4]), clip('b', [0, 4])])
    watcher.allow(true)
    await watcher.watchClips()
    expect(added.map(a => a.hash)).toEqual(['b'])
    expect(watcher.state()).toMatchObject({ failed: [{ label: 'a.mov', error: 'blocked' }], ended: null, left: { clips: 1 } })
    expect(store.spentMonth(new Date())).toBeCloseTo(2 * (1000 * 1.5 + 100 * 7.5) / 1e6)
  })
})

describe('the end of the work', () => {
  it('waits for a busy service, but stops at a refusal, which costs nothing', async () => {
    let n = 0
    const busy = setup(async r => { if (++n < 3) throw new ServiceBusy('busy'); return describeAll(r) }, [clip('a', [0, 4])])
    busy.watcher.allow(true)
    await busy.watcher.watchClips()
    expect(busy.added).toHaveLength(1)
    const before = store.spentMonth(new Date())
    const refused = setup(async () => { throw new ServiceRefused('answered 403') }, [clip('a', [0, 4]), clip('b', [0, 4])])
    await refused.watcher.watchClips()
    expect(refused.seen).toHaveLength(1)
    expect(refused.watcher.state().ended).toEqual({ code: 'service', detail: 'answered 403' })
    expect(store.spentMonth(new Date())).toBe(before)
  })

  it('stops before a request that could pass the limit of the month or of the message', async () => {
    store.setSettings({ ...DEFAULT_SETTINGS, month_limit_usd: 0.01 })
    const { watcher, seen } = setup(describeAll, [clip('a', [0, 100])])
    watcher.allow(true)
    await watcher.watchClips()
    expect(watcher.state().ended?.code).toBe('month_limit')
    store.setSettings({ ...DEFAULT_SETTINGS, month_limit_usd: 10 })
    await expect(watcher.watchTimeline(0, 60 * S, 0.01, new AbortController().signal)).rejects.toThrow(OverLimit)
    expect(seen).toEqual([])
  })

  it('stops at the request of the user and keeps the finished notes', async () => {
    let n = 0
    const { watcher, added } = setup(r => ++n === 1 ? describeAll(r) : new Promise((_, no) => { r.signal.addEventListener('abort', () => no(new Error('aborted'))) }), [clip('a', [0, 4]), clip('b', [0, 4]), clip('c', [0, 4])])
    watcher.allow(true)
    const work = watcher.watchClips()
    await vi.waitFor(() => expect(n).toBe(2))
    expect(watcher.state().running).toEqual({ label: 'b.mov', done: 1, total: 3 })
    watcher.stop()
    await work
    expect(added.map(a => a.hash)).toEqual(['a'])
    expect(watcher.state().ended?.code).toBe('stopped')
    expect(n).toBe(2)
  })

  it('stops when another project opens', async () => {
    let project = 'p1'
    const { watcher, seen } = setup(async r => { project = 'p2'; return describeAll(r) }, [clip('a', [0, 4]), clip('b', [0, 4])], { project: () => project })
    watcher.allow(true)
    await watcher.watchClips()
    expect(seen).toHaveLength(1)
    expect(watcher.state().ended?.code).toBe('project_changed')
  })
})

describe('the request to Google', () => {
  const ask = { model: 'gemini-helium', mp4: Buffer.from('mp4'), prompt: 'Watch', schema: {}, max_tokens: 100, signal: new AbortController().signal }
  const service = (status: number, body: unknown) => { const request = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status })); return { request, watch: geminiVideo('secret', undefined, request as unknown as typeof fetch) } }

  it('puts the key in a header only, and reads the answer without the thoughts', async () => {
    const { request, watch } = service(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hm', thought: true }, { text: '{"a":1}' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 3 } })
    expect(await watch(ask)).toEqual({ json: { a: 1 }, usage: { ...usage, input: 10, output: 5 } })
    const [url, init] = request.mock.calls[0]!
    expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent')
    expect(init!.headers).toMatchObject({ 'x-goog-api-key': 'secret' })
    expect(String(init!.body)).not.toContain('secret')
  })

  it('tells a busy service, a refusal, a blocked video and a cut answer apart', async () => {
    await expect(service(429, {}).watch(ask)).rejects.toThrow(ServiceBusy)
    await expect(service(403, { error: { message: 'bad key' } }).watch(ask)).rejects.toThrow(/403.*bad key/)
    await expect(service(200, { promptFeedback: { blockReason: 'SAFETY' } }).watch(ask)).rejects.toThrow(/SAFETY/)
    await expect(service(200, { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"a"' }] } }] }).watch(ask)).rejects.toThrow(NoUse)
  })
})

describe('the director', () => {
  const ask = (w: VideoWatcher) => w.direct('Plan it.', {}, null, new AbortController().signal)

  it('needs its own permission, which ends together with the permission for videos', async () => {
    const { watcher, seen } = setup(async () => ({ usage, json: 1 }), [clip('a', [0, 4])])
    expect(() => watcher.setDirects(true)).toThrow(/Allow videos/)
    watcher.allow(true)
    await expect(ask(watcher)).rejects.toThrow(/did not allow/)
    await expect(watcher.watchFor(['a'], new AbortController().signal, () => {})).rejects.toThrow(/did not allow/)
    watcher.setDirects(true)
    expect(await ask(watcher)).toBe(1)
    watcher.allow(false)
    watcher.allow(true)
    await expect(ask(watcher)).rejects.toThrow(/did not allow/)
    expect(seen).toHaveLength(1)
  })

  it('refuses a wrong key before anything is saved', async () => {
    const { watcher } = setup(async () => ({ usage, json: 1 }), [], { check: async key => { if (key !== 'good') throw new Error('wrong') } })
    await expect(watcher.checkKey('bad')).rejects.toThrow('wrong')
    await expect(watcher.checkKey('  ')).rejects.toThrow(/Type the key/)
    await expect(watcher.checkKey(' good ')).resolves.toBeUndefined()
  })

  it('asks the stronger model without a video, counts its price, and obeys the monthly limit', async () => {
    const { watcher, seen } = setup(async r => ({ usage: { ...usage, model: r.model }, json: 1 }), [])
    watcher.allow(true)
    watcher.setDirects(true)
    await ask(watcher)
    expect(seen[0]).toMatchObject({ model: 'gemini-4-neon', mp4: null, thinking: 'high' })
    expect(store.spentMonth(new Date())).toBeCloseTo((1000 * 3 + 100 * 15) / 1e6)
    store.setSettings({ ...DEFAULT_SETTINGS, month_limit_usd: 0.1 })
    await expect(ask(watcher)).rejects.toThrow(OverLimit)
    expect(seen).toHaveLength(1)
  })

  it('watches only the chosen files, and tells the highest cost before', async () => {
    const { watcher, added } = setup(describeAll, ['a', 'b', 'c', 'd', 'e', 'f'].map(h => clip(h, [0, 4])))
    watcher.allow(true)
    watcher.setDirects(true)
    const cost = watcher.directCost(['b', 'e', 'f'], 30 * S)
    expect(cost.seconds).toBe(12)
    expect(cost.about_usd).toBeLessThan(cost.most_usd)
    const steps: number[] = []
    await watcher.watchFor(['b', 'e', 'f'], new AbortController().signal, done => steps.push(done))
    expect(added.map(a => a.hash).sort()).toEqual(['b', 'e', 'f'])
    expect(steps).toEqual([0, 1, 2, 3])
    expect(watcher.directCost(['b', 'e', 'f'], 30 * S).seconds, 'nothing is paid two times').toBe(0)
  })

  it('never costs more than the highest cost that the user saw, for the clips, the plan and two looks at the draft', async () => {
    const worst: WatchService = async r => ({ usage: { ...usage, model: r.model, input: r.mp4 ? 30 * 1.3 * (2 * 258 + 32) + r.prompt.length / 2 : r.prompt.length / 2, output: r.max_tokens }, json: (await describeAll(r)).json })
    const { watcher, seen } = setup(worst, [clip('a', [0, 30])])
    watcher.allow(true)
    watcher.setDirects(true)
    store.setSettings({ ...DEFAULT_SETTINGS, month_limit_usd: 50 })
    const { most_usd } = watcher.directCost(['a'], 30 * S)
    const { signal } = new AbortController()
    const draft = { file: '/home/u/draft.mp4', length_us: 39 * S }
    await watcher.watchFor(['a'], signal, () => {})
    for (const video of [null, draft, draft]) await watcher.direct('x'.repeat(MOST_QUESTION), {}, video, signal)
    expect(store.spentMonth(new Date())).toBeLessThanOrEqual(most_usd)
    await expect(watcher.direct('x'.repeat(MOST_QUESTION * 2), {}, null, signal), 'a longer question').rejects.toThrow(OverLimit)
    expect(seen).toHaveLength(4)
  })

  it('does not send a request again when the answer did not come, because it can have a cost', async () => {
    const { watcher, seen } = setup(async () => { throw new DOMException('late', 'TimeoutError') }, [])
    watcher.allow(true)
    watcher.setDirects(true)
    await expect(ask(watcher)).rejects.toThrow('late')
    expect(seen).toHaveLength(1)
    expect(store.spentMonth(new Date()), 'the app counts the highest cost').toBeGreaterThan(0.1)
  })

  it('stops all work at a refusal of the service, and gives the reason', async () => {
    const { watcher, seen } = setup(async () => { throw new ServiceRefused('The key is wrong.') }, Array.from({ length: 20 }, (_, i) => clip(`c${i}`, [0, 4])))
    watcher.allow(true)
    watcher.setDirects(true)
    await expect(watcher.watchFor(Array.from({ length: 20 }, (_, i) => `c${i}`), new AbortController().signal, () => {})).rejects.toThrow('The key is wrong.')
    expect(seen.length).toBeLessThanOrEqual(4)
  })
})
