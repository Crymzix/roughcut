import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { measureVideo } from '../creation/signals'
import { cutStrip } from '../library/host'
import { HDR_TRANSFERS, normalRange } from './normalRange'

let dir: string
const file = (name: string) => path.join(dir, `${name}.mov`)
const make = (name: string, filter: string, ...tags: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=8:d=1', '-vf', `scale=out_color_matrix=bt709:out_range=tv,format=yuv444p12le,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv${filter}`, '-c:v', 'prores_ks', '-pix_fmt', 'yuv444p10le', ...tags, file(name)])
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'range-'))
  make('normal', '')
  for (const t of HDR_TRANSFERS) make(t, `,zscale=t=${t}:p=bt2020:m=bt2020nc:npl=203`, '-color_trc', t, '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const light = async (name: string) => (await measureVideo(file(name), null, new AbortController().signal)).light
const off = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))

it('measures the light of an HDR video as the light of the same normal video', async () => {
  const normal = await light('normal')
  for (const t of HDR_TRANSFERS) expect(off(await light(t), normal), t).toBeLessThan(0.03 * Math.max(...normal))
})

it('cuts pictures of an HDR video, and changes nothing for a normal one', async () => {
  const folder = path.join(dir, 'strip')
  execFileSync('mkdir', [folder])
  expect((await cutStrip(file('smpte2084'), folder, 0, 1_000_000)).files.length).toBeGreaterThan(0)
  expect(readdirSync(folder).length).toBeGreaterThan(0)
  expect(await normalRange(file('normal'))).toBe('')
  expect(await normalRange(path.join(dir, 'none.mov'))).toBe('')
})
