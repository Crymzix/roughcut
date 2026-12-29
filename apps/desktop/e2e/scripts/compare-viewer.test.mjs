import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chanceOf, readRatings, reportOf, textOf } from './compare-report.mjs'
import { makeViewer, SCORECARD, SHARING, total } from './compare-viewer.mjs'

const all = n => Object.fromEntries(SCORECARD.map(([key]) => [key, n]))
const proof = (state = 'valid', reasons = []) => ({ provenance: { verdict: { state, reasons } } })
const run = (config, over = {}) => ({ config, footage: 'project-one', mode: 'planning', asked: {}, engine: [], ...proof(), ...over })
function results(runs) {
  const dir = mkdtempSync(path.join(tmpdir(), 'compare-'))
  for (const [id, { exported, ...made }] of Object.entries(runs)) {
    mkdirSync(path.join(dir, id))
    writeFileSync(path.join(dir, id, 'video.mp4'), `preview ${id}`)
    if (exported) writeFileSync(path.join(dir, id, 'export.mp4'), `export ${id}`)
    writeFileSync(path.join(dir, id, 'run.json'), JSON.stringify({ id, ...made }))
  }
  return dir
}
const keyOf = dir => JSON.parse(readFileSync(path.join(dir, 'key.json'), 'utf8'))
const groupsIn = dir => JSON.parse(/const GROUPS=(.*?),CARD=/.exec(readFileSync(path.join(dir, 'compare.html'), 'utf8'))[1])
const report = dir => reportOf(...readRatings([dir]), { card: SCORECARD, sharing: SHARING, total })

/** The answers of an invented person: points for each configuration, and the better one of each pair. */
function rate(dir, rater, scores, better, over = {}) {
  const { videos } = keyOf(dir)
  const groups = groupsIn(dir).map(g => ({
    id: g.id, order: g.videos, videos: Object.fromEntries(g.videos.map(v => [v, { scores: all(scores[videos[v].config]), share: 'small', notes: [], remarks: {} }])),
    choices: Object.fromEntries(g.videos.flatMap((a, i) => g.videos.slice(i + 1).map(b => [`${a} ${b}`, [a, b].find(v => videos[v].config === better) ?? 'same']))),
  }))
  writeFileSync(path.join(dir, `ratings-${rater}${over.made ?? ''}.json`), JSON.stringify({ version: 2, scale: 10, rater, made: '1', groups, ...over }))
}

void test('the weights add up to 100, and a missing answer gives no points', () => {
  assert.equal(SCORECARD.reduce((n, [, , weight]) => n + weight, 0), 100)
  assert.deepEqual([total(all(1)), total(all(10)), total({ ...all(10), share: 1 })], [0, 100, 75])
  assert.equal(total({ ...all(10), ending: undefined }), null)
  assert.equal(total({ ...all(10), ending: 11 }), null)
})

void test('neither the page nor a name of a video file tells what made a video', () => {
  const dir = results({ 'cut-by-a-person': run('Alpha config', { notes: ['</script>'] }), bb22: run('Beta config', { mode: 'planning' }) })
  makeViewer(dir)
  const html = readFileSync(path.join(dir, 'compare.html'), 'utf8')
  for (const word of ['Alpha config', 'Beta config', 'cut-by-a-person', 'bb22', 'project-one', 'planning', 'key.json']) assert.ok(!html.includes(word), word)
  assert.ok(!/https?:|fetch\(|import\(/.test(html))
  const names = readdirSync(path.join(dir, 'blind'))
  assert.equal(names.length, 2)
  for (const name of names) assert.match(name, /^[0-9a-f]{16}\.mp4$/)
  assert.deepEqual(Object.values(keyOf(dir).videos).map(v => v.config).sort(), ['Alpha config', 'Beta config'])
})

void test('the script of the page is valid', () => {
  const dir = results({ a: run('A'), b: run('B') })
  makeViewer(dir)
  const script = /<script>\n([\s\S]*)<\/script>/.exec(readFileSync(path.join(dir, 'compare.html'), 'utf8'))[1]
  assert.doesNotThrow(() => new Function(script))
})

void test('a second page keeps the names, so saved ratings still count', () => {
  const dir = results({ a: run('A'), b: run('B') })
  makeViewer(dir)
  rate(dir, 'one', { A: 2, B: 8 }, 'B')
  const before = keyOf(dir).videos
  makeViewer(dir)
  assert.deepEqual(keyOf(dir).videos, before)
  assert.equal(report(dir).ratings, 1)
})

void test('runs of another mode, footage or length never share a comparison', () => {
  const dir = results({ a: run('A'), b: run('B'), c: run('A', { mode: 'cold' }), d: run('B', { mode: 'cold' }), e: run('A', { footage: 'project-two' }), f: run('B', { asked: { length_s: 30 } }) })
  assert.equal(makeViewer(dir).comparisons, 2)
  const { videos, left_out } = keyOf(dir)
  for (const g of groupsIn(dir)) assert.equal(new Set(g.videos.map(v => videos[v].mode)).size, 1)
  assert.deepEqual(left_out.map(l => [l.run, l.state]).sort(), [['e', 'alone'], ['f', 'alone']])
  rate(dir, 'one', { A: 2, B: 8 }, 'B')
  assert.deepEqual(report(dir).tables.filter(t => t.title.startsWith('All')).map(t => [t.title, t.pairs[0].votes]).sort(), [['All projects, mode cold', 1], ['All projects, mode planning', 1]])
})

void test('an invalid run is not in the page, and the report names it', () => {
  const dir = results({ a: run('A'), b: run('B'), c: run('F', proof('fallback', ['The director gave no plan.'])) })
  assert.equal(makeViewer(dir).left_out, 1)
  assert.deepEqual(Object.values(keyOf(dir).videos).map(v => v.config).sort(), ['A', 'B'])
  assert.match(textOf(report(dir)), /Configuration F \(c\), fallback: The director gave no plan\./)
  assert.throws(() => makeViewer(results({ a: run('A'), c: run('F', proof('fallback', ['The director gave no plan.'])) })), /at least two valid results[\s\S]*no plan/)
})

void test('a comparison uses the full exports only when each run has a good one', () => {
  const good = { exported: true, export: { faults: [] } }
  const shown = dir => { makeViewer(dir); return groupsIn(dir)[0].videos.map(v => readFileSync(path.join(dir, 'blind', `${v}.mp4`), 'utf8').split(' ')[0]) }
  assert.deepEqual(shown(results({ a: run('A', good), b: run('B', good) })), ['export', 'export'])
  assert.deepEqual(shown(results({ a: run('A', good), b: run('B', { ...good, export: { faults: ['The first picture is black.'] } }) })), ['preview', 'preview'])
})

void test('results of an older test open, and a cloud run without a director stays out', () => {
  const old = (config, cloud) => ({ config, engine: [], ...(cloud ? { cloud } : {}) })
  const dir = results({ a: old('A'), f: old('F', { trouble: null, idea: 'An invented idea' }), f2: old('F2', { trouble: 'busy', idea: null }) })
  makeViewer(dir)
  assert.match(textOf(report(dir)), /no proof of the models that made them: .*A \(a\)/)
  assert.deepEqual(keyOf(dir).left_out.map(l => l.config), ['F2'])
})

void test('the report counts preferences with ties, and keeps only the last answer of a person', () => {
  const dir = results({ a: run('A'), b: run('B') })
  makeViewer(dir)
  assert.match(textOf(report(dir)), /no ratings, so there is no result/)
  rate(dir, 'one', { A: 1, B: 1 }, 'A', { made: '0' })
  rate(dir, 'one', { A: 5, B: 10 }, 'B', { made: '2' })
  rate(dir, 'two', { A: 5, B: 5 }, null)
  const [table] = report(dir).tables
  const [pair] = table.pairs
  assert.deepEqual([table.people, pair.wins_a, pair.wins_b, pair.ties, pair.disagreement], [2, 0, 1, 1, 0.5])
  assert.equal(pair.categories.story, -2.5)
  const b = table.configurations.find(c => c.config === 'B')
  assert.deepEqual([b.ratings, b.lowest, b.highest], [2, total(all(5)), 100])
  assert.match(pair.warning, /2 of at least 5 people/)
})

void test('a result that chance can explain gets a warning, and a clear one does not', () => {
  assert.equal(chanceOf(0, 0), 1)
  assert.equal(chanceOf(3, 3), 1)
  assert.equal(chanceOf(0, 5), 0.0625)
  assert.equal(chanceOf(5, 0), chanceOf(0, 5))
  const dir = results({ a: run('A'), b: run('B') })
  makeViewer(dir)
  for (const n of [1, 2, 3, 4, 5]) rate(dir, `p${n}`, { A: 3, B: 8 }, 'B')
  assert.match(report(dir).tables[0].pairs[0].warning, /chance/)
  rate(dir, 'p6', { A: 3, B: 8 }, 'B')
  assert.equal(report(dir).tables[0].pairs[0].warning, null)
})

void test('old ratings and folders without a key are refused with a reason', () => {
  const dir = results({ a: run('A'), b: run('B') })
  assert.throws(() => readRatings([dir]), /no key\.json/)
  makeViewer(dir)
  writeFileSync(path.join(dir, 'ratings.json'), JSON.stringify({ made: '1', order: [], answers: {}, points: {} }))
  const done = spawnSync(process.execPath, [fileURLToPath(new URL('./compare-viewer.mjs', import.meta.url)), 'report', dir], { encoding: 'utf8' })
  assert.equal(done.status, 1)
  assert.match(done.stderr, /old scale of 1 to 5/)
  assert.ok(existsSync(path.join(dir, 'compare.html')))
})

void test('the picture experiment asks nothing about the sound, and its report stands alone', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, () => {
  const dir = results({ a: run('A'), b: run('B') })
  for (const id of ['a', 'b']) spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=1', '-f', 'lavfi', '-i', 'sine=d=1', path.join(dir, id, 'video.mp4')])
  makeViewer(dir)
  const full = Object.keys(keyOf(dir).videos)
  const { file } = makeViewer(dir, { experiment: 'picture' })
  const html = readFileSync(file, 'utf8')
  assert.ok(!html.includes('Is the sound good?'))
  assert.ok(readFileSync(path.join(dir, 'compare.html'), 'utf8').includes('Is the sound good?'))
  const { videos } = keyOf(dir)
  const silent = Object.keys(videos).filter(id => videos[id].experiment === 'picture')
  assert.equal(silent.length, 2)
  assert.ok(full.every(id => videos[id] && !silent.includes(id)))
  for (const id of silent) assert.equal(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', path.join(dir, 'blind', `${id}.mp4`)], { encoding: 'utf8' }).stdout.trim(), '')
  const { audio, ...seen } = all(10)
  assert.equal(audio, 10)
  writeFileSync(path.join(dir, 'ratings-p.json'), JSON.stringify({ version: 2, scale: 10, rater: 'p', made: '1', groups: [{ id: 'x', order: silent, videos: Object.fromEntries(silent.map(id => [id, { scores: seen, share: 'now', notes: [], remarks: {} }])), choices: { [silent.join(' ')]: 'same' } }] }))
  const r = report(dir)
  assert.ok(r.tables.every(t => t.title.endsWith('picture only')))
  assert.equal(r.tables[0].configurations[0].mean, 100)
})

void test('a page can show the results of an older folder, and does not change that folder', () => {
  const dir = results({ a: run('A') })
  const old = results({ z: run('Z') })
  const before = readdirSync(old)
  makeViewer(dir, { references: [old] })
  assert.deepEqual(Object.values(keyOf(dir).videos).map(v => v.config).sort(), ['A', 'Z'])
  assert.deepEqual(readdirSync(old), before)
})
