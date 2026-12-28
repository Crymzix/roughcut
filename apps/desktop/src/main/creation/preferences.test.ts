import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProjectType } from '../../shared/creation'
import { tempDir } from '../testing/tempDir'
import { learnedFrom, preferencesFor, type Evidence } from './preferences'
import { CreationStore } from './store'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const NOW = Date.UTC(2026, 0, 1)
const DAY = 86_400_000
const seen = (project: string, more: Partial<Evidence> = {}): Evidence => ({ project, about: project, version: project, topic: 'pace', type: 'sports', value: 1, source: 'export', weight: 1, times: 1, at_ms: NOW, ...more })
const many = (n: number, more: Partial<Evidence> = {}) => Array.from({ length: n }, (_, i) => seen(`${more.type ?? 'p'}${i}`, more))
const pace = (list: Evidence[], type: ProjectType = 'sports', now = NOW) => preferencesFor(list, type, now).pace

describe('what the app learns', () => {
  it('needs repeats, and more of them count more', () => {
    expect(pace(many(1, { value: 2 }))).toBe(0)
    expect(pace(many(2, { value: 2 }))).toBe(0)
    expect(pace(many(3))).toBeGreaterThan(0)
    expect(pace(many(8))).toBeGreaterThan(pace(many(3)))
  })

  it('accepts repeats in one project, but limits what one project can weigh', () => {
    const one = Array.from({ length: 8 }, (_, i) => seen('a', { about: `v${i}` }))
    expect(pace(one)).toBeGreaterThan(0)
    expect(pace(one)).toBeLessThan(pace(many(8)))
  })

  it('does not follow changes that do not agree, and forgets old ones', () => {
    expect(pace([...many(3), ...many(3, { type: 'sports', value: -1 }).map((e, i) => ({ ...e, project: `other${i}` }))])).toBe(0)
    expect(pace(many(3), 'sports', NOW + 60 * DAY)).toBeLessThan(pace(many(3)))
    expect(pace(many(3), 'sports', NOW + 900 * DAY)).toBe(0)
  })

  it('keeps the types apart, and uses a general value only from more than one type', () => {
    const fast = many(3, { type: 'sports' })
    const calm = many(3, { type: 'scenic', value: -1 })
    expect(pace([...fast, ...calm], 'sports')).toBeGreaterThan(0)
    expect(pace([...fast, ...calm], 'scenic')).toBeLessThan(0)
    expect(pace([...fast, ...calm], 'food')).toBe(0)
    expect(pace(fast, 'food')).toBe(0)
    expect(pace([...many(2, { type: 'sports' }), ...many(2, { type: 'travel' })], 'food')).toBeGreaterThan(0)
  })

  it('says only what it uses, with the real number of times', () => {
    expect(learnedFrom(many(2), NOW)).toEqual([])
    expect(learnedFrom([...many(4), ...many(3, { topic: 'captions', value: -1 })], NOW)).toEqual([{ type: 'sports', topic: 'pace', more: true, times: 4, earlier: false }])
  })
})

describe('the saved evidence', () => {
  it('takes over the value of an older app', () => {
    const file = path.join(tempDir('evidence-'), 'creation.db')
    new CreationStore(file).close()
    const db = new DatabaseSync(file)
    db.exec(`DROP TABLE styles; DROP TABLE evidence; INSERT INTO facts VALUES ('taste', '{"pace":-0.8,"length":0}'); PRAGMA user_version = 1`)
    db.close()
    const store = new CreationStore(file)
    const { pace: now, length } = preferencesFor(store.evidence(), 'food', Date.now())
    expect(now).toBeLessThan(-0.4)
    expect(length).toBe(0)
    expect(learnedFrom(store.evidence(), Date.now())).toEqual([{ type: null, topic: 'pace', more: false, times: 0, earlier: true }])
    store.close()
  })

  it('counts one change one time, keeps the strongest source, and takes back a favourite', () => {
    const store = new CreationStore(path.join(tempDir('evidence-'), 'creation.db'))
    store.addEvidence([seen('a', { source: 'favourite', weight: 0.8 })])
    store.addEvidence([seen('a', { source: 'save', weight: 0.6 })])
    expect(store.evidence()).toMatchObject([{ source: 'favourite' }])
    store.dropFavourite('a')
    expect(store.evidence()).toEqual([])
    store.addEvidence([seen('a')])
    store.addEvidence([seen('a', { source: 'favourite', weight: 0.8 })])
    store.dropFavourite('a')
    expect(store.evidence()).toMatchObject([{ source: 'export' }])
    store.close()
  })
})
