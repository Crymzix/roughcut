import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { LibraryStatus } from '../../src/shared/library'
import { invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'
import { connectMcp } from './helpers/motif'

const COUNTS = (process.env.ROUGHCUT_BENCH ?? '').split(',').filter(Boolean).map(Number)

for (const count of COUNTS) {
  test(`import ${count} clips`, async () => {
    test.setTimeout(600_000)
    const dir = tmpDir('roughcut-bench-src-')
    const ffmpeg = (args: string[]) => execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', ...args])
    const base = path.join(dir, 'base.mp4')
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=5', '-f', 'lavfi', '-i', 'sine=d=5:r=48000',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '12M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', base])
    const paths = Array.from({ length: count }, (_, i) => {
      const file = path.join(dir, `clip-${i}.mp4`)
      ffmpeg(['-i', base, '-c', 'copy', '-metadata', `title=clip ${i}`, file])
      return file
    })
    const { app, page } = await launchApp()
    try {
      await newProject(page, { parentFolder: tmpDir('roughcut-bench-project-'), name: 'Bench', canvas: { width: 1080, height: 1920, fpsNum: 30, fpsDen: 1 } })
      const client = await connectMcp(page, 'roughcut-bench')
      const started = performance.now()
      const result = await client.callTool({ name: 'import_media', arguments: { paths } }, undefined, { timeout: 300_000 })
      expect(result.isError, JSON.stringify(result.content).slice(0, 500)).toBeFalsy()
      expect((result.structuredContent as { media: unknown[] }).media).toHaveLength(count)
      const imported = performance.now()
      await expect(page.locator('.media-optimizing-dot')).toHaveCount(0, { timeout: 300_000 })
      await expect(page.locator('.status-bar')).not.toContainText('in progress', { timeout: 300_000 })
      const settled = performance.now()
      const memory = await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((sum, p) => sum + p.memory.workingSetSize, 0))
      console.log(`BENCH clips=${count} import_s=${((imported - started) / 1000).toFixed(1)} settled_s=${((settled - started) / 1000).toFixed(1)} memory_mb=${Math.round(memory / 1024)}`)
      const analysis = performance.now()
      await invokeCmd(page, 'library_analyze')
      const status = () => invokeCmd<LibraryStatus>(page, 'library_status')
      await expect.poll(async () => (await status()).queued, { timeout: 400_000 }).toBe(0)
      expect(await status()).toMatchObject({ analyzed: count, failed: [] })
      const analyzed = performance.now()
      await client.callTool({ name: 'search_footage', arguments: { query: 'boat sea' } })
      console.log(`BENCH clips=${count} analyze_s=${((analyzed - analysis) / 1000).toFixed(1)} search_ms=${Math.round(performance.now() - analyzed)}`)
      await client.close()
    } finally { await app.close() }
  })
}
