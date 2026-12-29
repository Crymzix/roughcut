// Makes a file with the cut that a video service gave in an earlier comparison run, so a new run can use it without a request and without a cost.
// The file names the footage by its content. Keep it outside the repository, because its text describes private footage.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** @param {{ id: string, cloud?: { watches: string, directs: string }, engine: Array<Record<string, any>>, provenance?: { verdict: { state: string } } }} run @param {{ shots: Array<{ content: string | null, src_in_us: number, length_us: number }> }} manifest */
export function replayOf(run, manifest) {
  if (!run.cloud || run.provenance?.verdict.state !== 'valid') throw new Error('This run has no valid cut of a video service.')
  const plan = run.engine.findLast(e => (e.kind === 'plan' || e.kind === 'revision') && e.plan)?.plan
  if (!plan) throw new Error('The engine log of this run has no plan.')
  if (plan.shots.length !== manifest.shots.length) throw new Error('The last plan and the video do not have the same number of shots.')
  const hash = manifest.shots.map(s => s.content)
  if (hash.some(h => !/^[0-9a-f]{64}$/.test(h ?? ''))) throw new Error('A shot of this run has no hash of its content.')
  return {
    kind: 'replayed-plan', version: 1, from_run: run.id, models: { watches: run.cloud.watches, directs: run.cloud.directs }, missing: ['The notes of the video service about the other footage.'],
    title: plan.title, story: plan.story, look: plan.look, shots: manifest.shots.map((s, i) => ({ hash: hash[i], from_us: s.src_in_us, length_us: s.length_us })),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, file] = process.argv.slice(2)
  if (!dir || !file) { console.error('usage: node e2e/scripts/replay-from-run.mjs <folder of one run> <new file>'); process.exit(2) }
  const read = name => JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
  if (existsSync(file)) { console.error('The file is there already.'); process.exit(1) }
  writeFileSync(file, JSON.stringify(replayOf(read('run.json'), read('manifest.json')), null, 2), { flag: 'wx' })
}
