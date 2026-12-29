import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { continuityOf, faultsOf, manifestOf, measure } from './compare-export.mjs'

const FFMPEG = process.env.FFMPEG || 'ffmpeg'
const none = spawnSync(FFMPEG, ['-version']).status !== 0 && 'ffmpeg is not here'
const shot = (n, at_us, length_us, over = {}) => ({ n, kind: 'VideoClip', content: `c${n}`, at_us, length_us, src_in_us: 0, src_out_us: length_us, fade_in_us: 0, fade_out_us: 0, ...over })
const shots = [shot(1, 0, 1_000_000), shot(2, 1_000_000, 1_000_000)]
/** Two shots of ten pictures, each with its own gray. */
const film = (values, over = {}) => ({ width: 1080, height: 1920, fps: 10, length_us: values.length * 1e5, sound: true, frames: values.length, gray: Buffer.concat(values.map(v => Buffer.alloc(1024, v))), errors: '', ...over })
const cut = [...Array(10).fill(80), ...Array(10).fill(160)]
const facts = over => ({ exported: film(cut), preview: film(cut, { width: 540, height: 960 }), sound: { exported: { lufs: -14, peak_db: -1.2 }, preview: { lufs: -14.2 } }, wanted: { width: 1080, height: 1920, fps: 10, length_us: 2_000_000 }, shots, ...over })

void test('an export that shows the edit of the preview has no fault', () => { assert.deepEqual(faultsOf(facts()), []) })

void test('each fault of an export is named', () => {
  const late = [...Array(11).fill(80), ...Array(9).fill(160)]
  for (const [over, fault] of [
    [{ exported: film(cut, { errors: 'invalid data' }) }, /decode/],
    [{ exported: film(cut, { width: 540 }) }, /size/],
    [{ exported: film(cut, { fps: 25 }) }, /pictures per second/],
    [{ exported: film(cut.slice(1)) }, /19 pictures, not 20/],
    [{ exported: film(cut, { length_us: 2_300_000 }) }, /length/],
    [{ exported: film([0, ...cut.slice(1)]) }, /first picture is black/],
    [{ exported: film([...cut.slice(1), 0]) }, /last picture/],
    [{ exported: film(late) }, /different pictures at 1\.00 s/],
    [{ sound: { exported: { lufs: -14, peak_db: 0.3 }, preview: { lufs: -14 } } }, /true peak/],
    [{ sound: { exported: { lufs: -20, peak_db: -3 }, preview: { lufs: -14 } } }, /loudness/],
    [{ exported: film(cut, { sound: false }) }, /has sound/],
  ]) assert.ok(faultsOf(facts(over)).some(f => fault.test(f)), String(fault))
})

void test('the silence of a file is measured, and a preview with another silence is a fault', () => {
  const levels = [...Array(10).fill(-20), ...Array(20).fill(-90), ...Array(9).fill(-20), -80]
  const heard = continuityOf(levels, 4_000_000)
  assert.deepEqual([heard.silent_us, heard.longest_silence_us, heard.audible_share], [2_100_000, 2_000_000, 0.475])
  assert.deepEqual(heard.silences, [{ start_us: 1_000_000, end_us: 3_000_000 }])
  assert.equal(continuityOf(null, 3_000_000).audible_share, 0)
  assert.deepEqual(faultsOf(facts({ continuity: { exported: heard, preview: heard } })), [])
  assert.match(faultsOf(facts({ continuity: { exported: heard, preview: continuityOf(Array(40).fill(-20), 4_000_000) } }))[0], /silent/)
})

void test('a fade to black at the end is not a fault', () => {
  const faded = [...cut.slice(0, 17), 100, 50, 0]
  const over = { exported: film(faded), preview: film(faded) }
  assert.equal(faultsOf(facts(over)).length, 1)
  assert.deepEqual(faultsOf(facts({ ...over, shots: [shots[0], shot(2, 1_000_000, 1_000_000, { fade_out_us: 300_000 })] })), [])
})

void test('the manifest names content, and no path or file name', () => {
  const root = { media: [{ id: 'm1', content_hash: 'ab', label: 'invented.mp4', path: '/home/u/invented.mp4' }], tracks: [{ layers: [
    { kind: 'VideoClip', t_start_us: 5, t_end_us: 9, params: { media_id: 'm1', media_label: 'invented.mp4', src_in_us: 100, src_out_us: 104 } }, { kind: 'Audio', t_start_us: 0, t_end_us: 9, params: { media_id: 'm1', src_in_us: 0, src_out_us: 9 } }] }] }
  const manifest = manifestOf(root)
  assert.deepEqual(manifest.shots, [{ n: 1, kind: 'VideoClip', content: 'ab', at_us: 5, length_us: 4, src_in_us: 100, src_out_us: 104, fade_in_us: 0, fade_out_us: 0 }])
  assert.equal(manifest.sounds.length, 1)
  assert.ok(!JSON.stringify(manifest).includes('invented'))
})

void test('a real file is measured, and a damaged file gives an error', { skip: none }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compare-export-'))
  const make = (name, size) => { const file = path.join(dir, name); execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=${size}:r=10:d=2`, '-f', 'lavfi', '-i', 'sine=d=2', '-pix_fmt', 'yuv420p', file]); return file }
  const [large, small] = [await measure(make('large.mp4', '320x240')), await measure(make('small.mp4', '160x120'))]
  assert.deepEqual([large.width, large.height, large.fps, large.frames, large.sound, large.errors], [320, 240, 10, 20, true, ''])
  assert.deepEqual(faultsOf(facts({ exported: large, preview: small, wanted: { width: 320, height: 240, fps: 10, length_us: 2_000_000 } })), [])
  const cutOff = path.join(dir, 'damaged.mkv')
  execFileSync(FFMPEG, ['-v', 'error', '-i', path.join(dir, 'large.mp4'), '-c', 'copy', '-bsf:v', 'noise=amount=20', cutOff])
  assert.notEqual((await measure(cutOff)).errors, '')
})
