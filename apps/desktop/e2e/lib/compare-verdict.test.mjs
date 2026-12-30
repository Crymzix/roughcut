import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { datasetOf, provenanceOf, storedIn } from './compare-verdict.mjs'

const video = { version: 'v2', kind: 'enhanced', directed: false, on_timeline: true, same_file: true, same_length: true }
const layers = ['pictures', 'description'].map(layer => ({ layer, model: 'local-1', files: 2, this_run: 2 }))
const candidates = without => ({ kind: 'candidates', without, events: [{ files: ['aa'] }] })
const local = (without, over = {}) => ({
  requested: { config: 'E', without, cloud: null }, engine: [candidates(without), { kind: 'study', director: false, plan: false, story_asked: true, concept: true, trouble: null }],
  stored: { layers, notes: [], calls: [] }, study: { state: 'ready', trouble: null }, better: 'v2', failed: [], video, ...over,
})
const cloud = (over = {}) => ({
  requested: { config: 'F', without: [], cloud: { watches: 'watch-1', directs: 'direct-1' } },
  engine: [candidates([]), { kind: 'study', director: true, plan: true, story_asked: false, concept: false, trouble: null }, { kind: 'revision', plan: null, trouble: null }],
  stored: { layers, notes: [{ model: 'watch-1', parts: 3, this_run: 3 }], calls: [{ model: 'direct-1', calls: 2, usd: 0.2 }, { model: 'watch-1', calls: 3, usd: 0.1 }] },
  study: { state: 'ready', trouble: null }, better: 'v2', failed: [], video: { ...video, directed: true }, ...over,
})
const verdict = run => provenanceOf(run).verdict

void test('a run with proof of each part is valid', () => {
  assert.equal(verdict(local(['video_director'])).state, 'valid')
  const made = provenanceOf(cloud())
  assert.deepEqual([made.verdict.state, made.fallback, made.enhanced_selected, made.director.revisions, made.director.planned], ['valid', false, true, 1, true])
  assert.equal(verdict(local(['second_look', 'story_model', 'video_director'], { engine: [candidates(['second_look', 'story_model', 'video_director'])], study: null, better: null, stored: { layers: [], notes: [], calls: [] }, video: { ...video, kind: 'draft' } })).state, 'valid')
})

void test('a local story run without an answer of the story model is a fallback', () => {
  const silent = [candidates(['video_director']), { kind: 'study', director: false, plan: false, story_asked: true, concept: false, trouble: null }]
  assert.match(verdict(local(['video_director'], { engine: silent })).reasons[0], /no useful answer/)
  assert.match(verdict(local(['video_director'], { engine: silent.slice(0, 1) })).reasons[0], /did not run/)
  assert.equal(verdict(local(['story_model', 'video_director'], { engine: [candidates(['story_model', 'video_director'])] })).state, 'valid')
})

void test('a replay counts only when the saved plan made the video', () => {
  const study = { kind: 'study', director: false, replayed: true, plan: true, story_asked: false, concept: false, trouble: null }
  const replay = (over = {}) => ({ ...local([], { engine: [candidates([]), study, { kind: 'hybrid' }], video: { ...video, directed: true } }), requested: { config: 'H4', without: [], cloud: null, replay: true }, ...over })
  assert.equal(verdict(replay()).state, 'valid')
  assert.match(verdict(replay()).reasons[0], /old answer/)
  assert.equal(verdict(replay({ engine: [candidates([]), { ...study, plan: false, replayed: false }] })).state, 'fallback')
  assert.equal(verdict(replay({ engine: [candidates([]), study] })).state, 'fallback')
  assert.equal(verdict(replay({ stored: { layers, notes: [], calls: [{ model: 'watch-1', calls: 1, usd: 0.1 }] } })).state, 'not_run')
})

void test('stored analysis can replace the second look only when it is there', () => {
  const without = ['story_model', 'editorial_repairs', 'video_director']
  const warm = this_run => verdict(local(without, { engine: [candidates(without)], study: null, better: null, video: { ...video, kind: 'draft' }, stored: { layers: layers.map(l => ({ ...l, this_run })), notes: [], calls: [] } }))
  assert.equal(warm(0).state, 'valid')
  assert.equal(warm(2).state, 'fallback')
})

void test('a run that the director did not direct is a fallback', () => {
  const failed = { engine: [candidates([]), { kind: 'study', director: true, plan: false, story_asked: true, concept: true, trouble: 'The service is busy.' }], video }
  const made = provenanceOf(cloud(failed))
  assert.equal(made.verdict.state, 'fallback')
  assert.deepEqual(made.provider_errors, ['The service is busy.'])
  assert.equal(verdict(cloud({ study: { state: 'nothing_better', trouble: null }, better: null, video: { ...video, kind: 'draft' } })).state, 'fallback')
  assert.equal(verdict(cloud({ engine: [...cloud().engine, { kind: 'revision', plan: null, trouble: 'The service is busy.' }] })).state, 'fallback')
  assert.match(verdict(cloud({ stored: { ...cloud().stored, notes: [{ model: 'watch-2', parts: 1, this_run: 0 }] } })).reasons[0], /another cloud model/)
})

void test('a run with the wrong parts, the wrong video or a wrong service does not count', () => {
  assert.equal(verdict(local(['video_director'], { engine: [candidates([])] })).state, 'not_run')
  assert.equal(verdict(local(['video_director'], { engine: [] })).state, 'not_run')
  for (const part of ['on_timeline', 'same_file', 'same_length']) assert.equal(verdict(cloud({ video: { ...video, directed: true, [part]: false } })).state, 'not_run')
  assert.equal(verdict(local(['video_director'], { stored: { layers, notes: [], calls: [{ model: 'watch-1', calls: 1, usd: 0 }] } })).state, 'not_run')
  assert.equal(verdict(cloud({ stored: { ...cloud().stored, calls: [{ model: 'other', calls: 1, usd: 0 }] } })).state, 'not_run')
})

void test('the databases say which models worked on this footage, and when', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compare-verdict-'))
  const make = (name, sql) => { mkdirSync(path.join(dir, 'data', name), { recursive: true }); const db = new DatabaseSync(path.join(dir, 'data', name, `${name}.db`)); db.exec(sql); db.close() }
  assert.deepEqual(storedIn(dir, [candidates([])], '2030-01-01T00:00:00.000Z'), { layers: [], notes: [], calls: [] })
  make('library', `CREATE TABLE layers (hash TEXT, layer TEXT, state TEXT, made_by TEXT, made_at TEXT); CREATE TABLE watched (hash TEXT, made_by TEXT, made_at TEXT);
    INSERT INTO layers VALUES ('aa', 'pictures', 'done', 'local-1@x/1', '2030-01-02T00:00:00.000Z'), ('aa', 'speech', 'done', 'local-2@y/1', '2029-01-02T00:00:00.000Z'), ('aa', 'description', 'failed', NULL, NULL), ('zz', 'description', 'done', 'local-3', '2030-01-02T00:00:00.000Z');
    INSERT INTO watched VALUES ('aa', 'watch-1/3', '2030-01-02T00:00:00.000Z')`)
  make('assistant', "CREATE TABLE spending (model TEXT, usd REAL); INSERT INTO spending VALUES ('watch-1', 0.25), ('watch-1', 0.5)")
  assert.deepEqual(storedIn(dir, [candidates([])], '2030-01-01T00:00:00.000Z'), {
    layers: [{ layer: 'pictures', model: 'local-1@x', files: 1, this_run: 1 }, { layer: 'speech', model: 'local-2@y', files: 1, this_run: 0 }],
    notes: [{ model: 'watch-1', parts: 1, this_run: 1 }], calls: [{ model: 'watch-1', calls: 2, usd: 0.75 }],
  })
})

test('footage of moved photos is a technical test, not a creative one', () => {
  const of = (...kinds) => datasetOf([{ kind: 'candidates', content: Object.fromEntries(kinds.map((k, i) => [String(i), k])) }]).kind
  assert.equal(of('animated_photo', 'animated_photo', 'genuine_motion'), 'technical')
  assert.equal(of('genuine_motion', 'static_live_video', 'still_photo'), 'creative')
  assert.equal(of('unknown', 'unknown', 'genuine_motion'), 'unknown')
  assert.equal(datasetOf([]).kind, 'unknown')
})
