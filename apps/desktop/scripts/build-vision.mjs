import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
if (process.platform !== 'darwin') {
  console.log('build-vision: skipped, the helper needs macOS')
  process.exit(0)
}
const out = path.join(root, 'out', 'vision')
mkdirSync(out, { recursive: true })
const built = spawnSync('swiftc', ['-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx13.0`, path.join(root, 'vision', 'main.swift'), '-o', path.join(out, 'roughcut-vision')], { stdio: 'inherit' })
if (built.error) console.error(`build-vision: could not run swiftc. Install the Xcode command line tools. ${built.error.message}`)
process.exit(built.status ?? 1)
