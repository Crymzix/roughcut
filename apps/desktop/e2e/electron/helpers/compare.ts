import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { SHAPES, type CreationReview, type CreationState, type CreationVersion } from '../../../src/shared/creation'
import { tmpDir } from './driver'

export const shapeInput = (text: string | undefined) => SHAPES.find(s => s === text)

/** What one configuration made. It has no path and no file name. */
export interface CompareRun extends Pick<CreationVersion, 'direction' | 'story' | 'notes' | 'width' | 'height'> {
  id: string; config: string; without: string[]; files: number; first_s: number; all_s: number; memory_mb: number; better_version: boolean; study: string | null
  length_s: number; review: CreationReview | null; options: CreationState['options']; originals_unchanged: boolean
  shots: Array<{ n: number; at_s: number; length_s: number }>
  engine: Array<Record<string, unknown>>
}

/** Its own copy of the profile, so each run starts with the same analysis and the source profile stays as it is. */
export function profileCopy(from: string): string {
  const to = tmpDir('roughcut-compare-')
  if (!from) return to
  for (const name of readdirSync(from)) if (name !== 'projects') execFileSync('cp', [...(process.platform === 'darwin' ? ['-cRp'] : ['-a', '--reflink=auto']), path.join(from, name), to])
  for (const dir of ['creation', 'assistant']) execFileSync('rm', ['-rf', path.join(to, 'data', dir)])
  const file = path.join(to, 'data', 'library', 'library.db')
  if (existsSync(file)) {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(file)
    db.exec("DELETE FROM layers WHERE layer IN ('pictures', 'description', 'meaning')")
    db.close()
  }
  return to
}
