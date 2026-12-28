import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { summarizeRecents, type SummaryFs } from './recentSummaries'

const HASH = 'ab'.repeat(32)
const DIR = path.join(path.sep, 'p', 'Trip')
const entry = { path: DIR, name: 'Trip', last_opened: '2026-01-01T00:00:00.000Z' }

function fsWith(project: string | null, frames: Record<string, string[]> = {}): SummaryFs {
  return {
    readText: async () => { if (project === null) throw new Error('ENOENT'); return project },
    list: async dir => { const found = frames[dir]; if (!found) throw new Error('ENOENT'); return found },
  }
}

const project = (hash: string) => JSON.stringify({
  root_id: 'r', compositions: { r: { width: 1080, height: 1920 } },
  media_pool: { a: { kind: 'Audio', file_hash_blake3: HASH }, v: { kind: 'Video', file_hash_blake3: hash } },
})

describe('recent project summaries', () => {
  it('reads the canvas, the media count and a frame from the middle of the clip', async () => {
    const folder = path.join(DIR, 'Cache', 'thumbnails', HASH)
    const [summary] = await summarizeRecents(fsWith(project(HASH), { [folder]: ['002.jpg', '000.jpg', '001.jpg', 'x.tmp'] }), [entry])
    expect(summary).toEqual({ path: DIR, available: true, width: 1080, height: 1920, clips: 2, poster: path.join(folder, '001.jpg') })
  })

  it('never builds a path from a hash that is not one', async () => {
    const asked: string[] = []
    const fs = { ...fsWith(project('../../../secrets')), list: async (dir: string) => { asked.push(dir); return ['000.jpg'] } }
    const [summary] = await summarizeRecents(fs, [entry])
    expect(summary!.poster).toBeNull()
    expect(asked).toEqual([])
  })

  it('reports a moved project as unavailable and a damaged one without facts', async () => {
    expect((await summarizeRecents(fsWith(null), [entry]))[0]!.available).toBe(false)
    expect((await summarizeRecents(fsWith('{oops'), [entry]))[0]).toMatchObject({ available: true, width: null, clips: 0, poster: null })
  })
})
