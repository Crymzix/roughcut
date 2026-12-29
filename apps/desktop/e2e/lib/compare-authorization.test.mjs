import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { proposalOf, readPermit, readSpent, refusalOf, spentIn, writeLedger } from './compare-authorization.mjs'

const now = new Date('2030-01-01T00:00:00Z')
const run = { watches: 'watch-1', directs: 'direct-1', limit_usd: 2 }
const files = [{ sha256: 'aa', seconds: 10.4 }, { sha256: 'bb', seconds: 20 }]
const proposal = proposalOf({ files, runs: { F: { ...run, about_usd: 0.5 } }, results: '/tmp/results', now })
const approved = { ...proposal, approved: true }
const wanted = { hashes: ['aa', 'bb'], runs: { F: run }, spent_usd: 0, results: '/tmp/results', now }

void test('a proposal is never an approval', () => {
  assert.equal(proposal.approved, false)
  assert.equal(proposal.seconds_of_video, 30)
  assert.deepEqual([proposal.budget_usd, proposal.about_usd], [2, 0.5])
  assert.match(refusalOf(proposal, wanted), /did not approve/)
  for (const value of ['true', 1, undefined]) assert.match(refusalOf({ ...proposal, approved: value }, wanted), /did not approve/)
})

void test('an approved file allows exactly its files, configurations, models, folder and time', () => {
  assert.equal(refusalOf(approved, wanted), null)
  assert.equal(refusalOf(approved, { ...wanted, hashes: ['bb'] }), null)
  assert.match(refusalOf(null, wanted), /no authorization file/)
  assert.match(refusalOf({ approved: true }, wanted), /wrong form/)
  assert.match(refusalOf(approved, { ...wanted, now: new Date(proposal.expires) }), /ended on/)
  assert.match(refusalOf({ ...approved, expires: 'later' }, wanted), /expiry/)
  assert.match(refusalOf(approved, { ...wanted, hashes: ['aa', 'cc'] }), /1 of 2 files/)
  assert.match(refusalOf(approved, { ...wanted, hashes: [] }), /no footage/)
  assert.match(refusalOf(approved, { ...wanted, runs: { F2: run } }), /configuration F2/)
  assert.match(refusalOf(approved, { ...wanted, runs: { F: { ...run, directs: 'direct-2' } } }), /direct-2/)
  assert.match(refusalOf(approved, { ...wanted, results: '/tmp/other' }), /another results folder/)
})

void test('the limits of the wanted runs and the earlier cost stay inside the budget', () => {
  assert.match(refusalOf(approved, { ...wanted, spent_usd: 0.01 }), /more than the budget/)
  assert.equal(refusalOf({ ...approved, budget_usd: 2.01 }, { ...wanted, spent_usd: 0.01 }), null)
  const two = { ...approved, configurations: { F: run, F2: run }, budget_usd: 3.9 }
  assert.match(refusalOf(two, { ...wanted, runs: { F: run, F2: run } }), /more than the budget/)
})

void test('an interrupted run counts at its full limit, and a damaged ledger stops the work', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'compare-ledger-'))
  assert.equal(readSpent(dir), 0)
  writeLedger(dir, { run: 'one', config: 'F', state: 'started', limit_usd: 2 })
  assert.equal(readSpent(dir), 2)
  writeLedger(dir, { run: 'one', config: 'F', state: 'ended', usd: 0.4 })
  writeLedger(dir, { run: 'two', config: 'F', state: 'started', limit_usd: 1 })
  assert.equal(readSpent(dir), 1.4)
  assert.throws(() => spentIn('{"run":"one"'), /damaged/)
  assert.throws(() => spentIn('{"run":"one","state":"ended"}'), /damaged/)
  assert.equal(readPermit(path.join(dir, 'none.json')), null)
})
