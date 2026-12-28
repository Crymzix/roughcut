import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { makeViewer, SCORECARD, total } from './compare-viewer.mjs'

const all = n => Object.fromEntries(SCORECARD.map(([key]) => [key, n]))

void test('the weights add up to 100, and a missing answer gives no points', () => {
  assert.equal(SCORECARD.reduce((n, [, , weight]) => n + weight, 0), 100)
  assert.deepEqual([total(all(1)), total(all(5)), total({ ...all(5), share: 1 })], [0, 100, 75])
  assert.equal(total({ ...all(5), ending: undefined }), null)
})

void test('the page does not tell which configuration made a video', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compare-'))
  for (const [id, config] of [['aa11', 'Alpha config'], ['bb22', 'Beta config']]) {
    mkdirSync(path.join(dir, id))
    writeFileSync(path.join(dir, id, 'video.mp4'), '')
    writeFileSync(path.join(dir, id, 'run.json'), JSON.stringify({ id, config, engine: [{ kind: 'repair' }], notes: ['</script>'] }))
  }
  const html = readFileSync(makeViewer(dir), 'utf8')
  assert.ok(html.includes('aa11') && html.includes('bb22'))
  assert.ok(!/Alpha config|Beta config/.test(html))
  const key = readFileSync(path.join(dir, 'key.js'), 'utf8')
  assert.ok(key.includes('Alpha config') && !key.includes('</script>'))
})
