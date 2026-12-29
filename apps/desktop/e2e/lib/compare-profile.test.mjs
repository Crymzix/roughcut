import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { copyGeminiKey, copyProfile, modeOf } from './compare-profile.mjs'

const folder = () => mkdtempSync(path.join(tmpdir(), 'compare-profile-'))
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name))).sort()
const prints = dir => files(dir).map(f => [f, createHash('sha256').update(readFileSync(path.join(dir, f))).digest('hex')])

function invented() {
  const dir = folder()
  const put = (name, text = 'x') => { mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); writeFileSync(path.join(dir, name), text) }
  const db = (name, sql) => { put(name, ''); const d = new DatabaseSync(path.join(dir, name)); d.exec(sql); d.close() }
  for (const name of ['cloud_keys.json', 'mcp_auth.json', 'companion_key.json', 'window_geometry.json', 'workspaces.json', 'recents.json', 'update-resume.json', 'Local Storage/a', 'projects/One/project.json', 'new-secret.json',
    'data/cache/creation/preview.mp4', 'data/cache/shots/a', 'data/cache/content-queue.json', 'data/downloads/model/1/model.bin', 'data/motifs/mine/a']) put(name)
  put('decode_capability.json', '{}')
  put('app_settings.json', JSON.stringify({ decode_engine: 'native', export_presets: ['mine'], data_root: '' }))
  put('model_settings.json', JSON.stringify({ version: 1, profiles: [{ id: 'here', locality: 'local' }, { id: 'there', locality: 'online' }], active: { vlm: 'here', speech: 'there', search: null } }))
  db('data/assistant/assistant.db', "CREATE TABLE facts (name TEXT, body TEXT); INSERT INTO facts VALUES ('videos', '\"allowed\"')")
  db('data/library/library.db', `CREATE TABLE layers (hash TEXT, layer TEXT); INSERT INTO layers VALUES ('a', 'speech'), ('a', 'pictures'), ('a', 'description'), ('a', 'meaning');
    CREATE TABLE watched (hash TEXT); INSERT INTO watched VALUES ('a')`)
  db('data/creation/creation.db', ['jobs', 'versions', 'signals', 'captured', 'facts', 'styles', 'evidence'].map(t => `CREATE TABLE ${t} (body TEXT); INSERT INTO ${t} VALUES ('invented')`).join(';'))
  return dir
}
const rows = (dir, file, table) => { const db = new DatabaseSync(path.join(dir, file)); try { return db.prepare(`SELECT * FROM ${table}`).all().map(r => ({ ...r })) } finally { db.close() } }
const copied = (from, options) => { const to = folder(); copyProfile(from, to, options); return to }

void test('the copy holds only the allowed parts, and the source stays the same', () => {
  const from = invented()
  const before = prints(from)
  const to = copied(from)
  assert.deepEqual(files(to), ['app_settings.json', 'data/cache/shots/a', 'data/downloads/model/1/model.bin', 'data/library/library.db', 'decode_capability.json', 'model_settings.json'].map(path.normalize))
  assert.deepEqual(JSON.parse(readFileSync(path.join(to, 'app_settings.json'), 'utf8')), { decode_engine: 'native' })
  assert.deepEqual(JSON.parse(readFileSync(path.join(to, 'model_settings.json'), 'utf8')).active, { vlm: 'here', speech: null, search: null })
  for (const options of [{ mode: 'cold' }, { mode: 'warm', learned: true, cloud: true }]) copied(from, options)
  assert.deepEqual(prints(from), before)
})

void test('each mode keeps its own part of the analysis', () => {
  const from = invented()
  const layers = to => rows(to, 'data/library/library.db', 'layers').map(r => r.layer)
  const cold = copied(from, { mode: 'cold' })
  assert.ok(!existsSync(path.join(cold, 'data/library')) && !existsSync(path.join(cold, 'data/cache')) && existsSync(path.join(cold, 'data/downloads')))
  assert.deepEqual(layers(copied(from)), ['speech'])
  const warm = copied(from, { mode: 'warm' })
  assert.deepEqual(layers(warm), ['speech', 'pictures', 'description', 'meaning'])
  const left = ['jobs', 'versions', 'signals', 'captured', 'facts', 'styles', 'evidence'].filter(t => rows(warm, 'data/creation/creation.db', t).length)
  assert.deepEqual(left, ['signals', 'captured'])
  assert.throws(() => modeOf('hot'), /cold, warm, planning/)
  assert.equal(modeOf(undefined), 'planning')
})

void test('learned preferences come only on purpose, and notes of a cloud model only to a cloud run', () => {
  const from = invented()
  assert.ok(!existsSync(path.join(copied(from), 'data/creation')))
  const to = copied(from, { learned: true })
  assert.deepEqual(['versions', 'signals', 'styles', 'facts', 'evidence'].filter(t => rows(to, 'data/creation/creation.db', t).length), ['facts', 'evidence'])
  assert.equal(rows(to, 'data/library/library.db', 'watched').length, 0)
  assert.equal(rows(copied(from, { cloud: true }), 'data/library/library.db', 'watched').length, 1)
})

void test('the data folder that the settings name is copied, and the copy does not point back to it', () => {
  const from = invented()
  const other = invented()
  writeFileSync(path.join(other, 'data/downloads/model/1/other.bin'), 'x')
  writeFileSync(path.join(from, 'app_settings.json'), JSON.stringify({ data_root: path.join(other, 'data') }))
  const to = copied(from)
  assert.ok(existsSync(path.join(to, 'data/downloads/model/1/other.bin')))
  assert.ok(!readFileSync(path.join(to, 'app_settings.json'), 'utf8').includes('data_root'))
})

void test('only the Gemini key goes into a cloud copy', () => {
  const dir = folder()
  const [from, to] = [path.join(dir, 'all.json'), path.join(dir, 'cloud_keys.json')]
  writeFileSync(from, JSON.stringify({ 'assistant:gemini': 'invented-a', 'assistant:openai': 'invented-b' }))
  copyGeminiKey(from, to)
  assert.deepEqual(JSON.parse(readFileSync(to, 'utf8')), { 'assistant:gemini': 'invented-a' })
  assert.throws(() => copyGeminiKey('', to), /ROUGHCUT_EVAL_KEYS/)
})
