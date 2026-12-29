import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replayOf } from './replay-from-run.mjs'

const [a, b] = ['a'.repeat(64), 'b'.repeat(64)]
const plan = { title: 't', story: 's', look: 'natural', shots: [{}, {}] }
const run = over => ({ id: 'r1', cloud: { watches: 'w', directs: 'd' }, provenance: { verdict: { state: 'valid' } }, engine: [{ kind: 'plan', plan: { ...plan, shots: [{}, {}, {}] } }, { kind: 'revision', plan }, { kind: 'revision', plan: null }], ...over })
const manifest = { shots: [{ content: a, src_in_us: 5, length_us: 10 }, { content: b, src_in_us: 0, length_us: 20 }] }

void test('the last cut of the director, by content', () => {
  const made = replayOf(run(), manifest)
  assert.deepEqual(made.shots, [{ hash: a, from_us: 5, length_us: 10 }, { hash: b, from_us: 0, length_us: 20 }])
  assert.deepEqual([made.kind, made.from_run, made.missing.length], ['replayed-plan', 'r1', 1])
})

void test('no file for a run that proves nothing', () => {
  assert.throws(() => replayOf(run({ cloud: undefined }), manifest), /no valid cut/)
  assert.throws(() => replayOf(run({ provenance: { verdict: { state: 'fallback' } } }), manifest), /no valid cut/)
  assert.throws(() => replayOf(run(), { shots: manifest.shots.slice(1) }), /same number/)
  assert.throws(() => replayOf(run(), { shots: [{ ...manifest.shots[0], content: null }, manifest.shots[1]] }), /no hash/)
})
