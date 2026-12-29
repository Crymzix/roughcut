import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DEBOUNCE_QUIET_MS } from '../motif/watcher'
import { tempDir } from '../testing/tempDir'
import { watchProjectFonts } from './watcher'

// Every watch is silent: the system reports nothing.
vi.mock('node:fs', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:fs')>(),
  watch: () => Object.assign(new EventEmitter(), { close: () => {} }),
}))

describe('watchProjectFonts on a folder that the system does not report', () => {
  let dir: string
  beforeEach(() => { dir = tempDir('fontwatch-'); vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })
  const settle = () => vi.advanceTimersByTime(3 * DEBOUNCE_QUIET_MS)

  it('finds a Fonts folder made while the watch started, and tells it once', () => {
    const changed = vi.fn()
    const w = watchProjectFonts(path.join(dir, 'Fonts'), changed)
    mkdirSync(path.join(dir, 'Fonts'))
    settle()
    expect(changed).toHaveBeenCalledTimes(1)
    w.close()
  })

  it('tells nothing when the folder was there before, is missing, or the watch closed', () => {
    const changed = vi.fn()
    const missing = watchProjectFonts(path.join(dir, 'Fonts'), changed)
    settle()
    missing.close()
    const closed = watchProjectFonts(path.join(dir, 'Fonts'), changed)
    closed.close()
    mkdirSync(path.join(dir, 'Fonts'))
    settle()
    const there = watchProjectFonts(path.join(dir, 'Fonts'), changed)
    settle()
    there.close()
    expect(changed).not.toHaveBeenCalled()
  })
})
