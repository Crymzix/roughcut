import { test, expect } from '@playwright/test'
import path from 'node:path'
import type { CreationState } from '../../src/shared/creation'
import { invokeCmd, launchApp, tmpDir } from './helpers/driver'
import { ffmpeg, makeFootage } from './helpers/footage'

const SIZES = (process.env.ROUGHCUT_BENCH ?? '').split(',').map(Number).filter(n => n > 0)
test.skip(!SIZES.length, 'runs only on request: ROUGHCUT_BENCH=10,50')

for (const count of SIZES) test(`time for ${count} files`, async () => {
  const limit = 300_000 + count * 4_000
  test.setTimeout(limit + 300_000)
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const views = makeFootage({ clips: 9, seconds: 6, size: '1920x1080' })
  const dir = tmpDir('roughcut-bench-')
  const files = Array.from({ length: count }, (_, i) => {
    const file = path.join(dir, `clip-${i}.mp4`)
    ffmpeg('-i', views[i % views.length]!, '-c', 'copy', '-metadata', `title=${i}`, '-metadata', `creation_time=2024-01-${String(1 + Math.floor(i / 12)).padStart(2, '0')}T10:${String(i % 60).padStart(2, '0')}:00Z`, file)
    return file
  })
  const userDataDir = tmpDir('roughcut-bench-profile-')
  const { app, page } = await launchApp({ userDataDir })
  try {
    await app.evaluate(({ app: a }, folder) => { a.setPath('documents', folder) }, tmpDir('roughcut-documents-'))
    const began = Date.now()
    await invokeCmd(page, 'creation_start', { paths: files })
    let memory = 0
    await expect.poll(async () => {
      memory = Math.max(memory, await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((n, m) => n + m.memory.workingSetSize, 0)))
      return (await invokeCmd<CreationState>(page, 'creation_state')).job?.state
    }, { timeout: limit, intervals: [500] }).toBe('ready')
    const seconds = (Date.now() - began) / 1000
    const root = await app.evaluate(({ app: a }) => a.getPath('userData'))
    const { readdirSync } = await import('node:fs')
    const db = readdirSync(root, { recursive: true, encoding: 'utf8' }).find(f => f.endsWith('creation.db'))!
    const { body } = new DatabaseSync(path.join(root, db), { readOnly: true }).prepare('SELECT body FROM jobs').get() as { body: string }
    const { versions } = await invokeCmd<CreationState>(page, 'creation_state')
    console.log('BENCH', JSON.stringify({ count, seconds, memory_mb: Math.round(memory / 1024), stages_ms: JSON.parse(body).took_ms, clips: versions[0]!.clips, length_s: versions[0]!.length_us / 1e6, issues: versions[0]!.review!.issues.map(i => i.code), lufs: versions[0]!.review!.lufs, peak: versions[0]!.review!.peak_db }))
  } finally { await app.close() }
})
