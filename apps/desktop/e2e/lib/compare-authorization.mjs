// The permission of the owner for comparison runs that send footage to a paid service, and the ledger of what these runs spent.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** @typedef {{ watches: string, directs: string, limit_usd: number }} CloudRun */
/** @typedef {{ sha256: string, seconds: number }} FootageFile */

const VERSION = 1
const DAY_MS = 86_400_000
const usd = n => `$${n.toFixed(2)}`
const cents = n => Math.round(n * 1e6) / 1e6
export const ledgerIn = results => path.join(results, 'cloud-ledger.jsonl')

/** What the owner must read and approve. This code never writes `approved: true`.
 * @param {{ files: FootageFile[], runs: Record<string, CloudRun & { about_usd: number }>, results: string, now?: Date, days?: number }} wanted */
export function proposalOf({ files, runs, results, now = new Date(), days = 7 }) {
  const list = Object.values(runs)
  return {
    version: VERSION, approved: false,
    read_me: 'These runs send small copies of the footage below to Google and cost money. To allow them, check each value and set "approved" to true.',
    expires: new Date(now.getTime() + days * DAY_MS).toISOString(), results: path.resolve(results),
    budget_usd: cents(list.reduce((n, r) => n + r.limit_usd, 0)), about_usd: cents(list.reduce((n, r) => n + r.about_usd, 0)),
    configurations: runs, seconds_of_video: Math.round(files.reduce((n, f) => n + f.seconds, 0)), files,
  }
}

/** Why the runs must not start, or null.
 * @param {any} permit @param {{ hashes: string[], runs: Record<string, CloudRun>, spent_usd: number, results: string, now?: Date }} wanted @returns {string | null} */
export function refusalOf(permit, { hashes, runs, spent_usd, results, now = new Date() }) {
  if (!permit) return 'There is no authorization file. Set ROUGHCUT_COMPARE_AUTHORIZATION to a file that the owner approved.'
  if (permit.version !== VERSION || !Array.isArray(permit.files) || !permit.configurations || !Number.isFinite(permit.budget_usd)) return 'The authorization file has the wrong form. Make a new proposal.'
  if (permit.approved !== true) return 'The owner did not approve the authorization file.'
  const expires = Date.parse(permit.expires)
  if (!Number.isFinite(expires)) return 'The authorization has no valid expiry date.'
  if (expires <= now.getTime()) return `The authorization ended on ${permit.expires}.`
  if (typeof permit.results !== 'string' || path.resolve(permit.results) !== path.resolve(results)) return 'The authorization is for another results folder, so its ledger is not here.'
  if (!hashes.length) return 'There is no footage.'
  const known = new Set(permit.files.map(f => f.sha256))
  const unknown = hashes.filter(h => !known.has(h)).length
  if (unknown) return `The authorization does not cover ${unknown} of ${hashes.length} files.`
  for (const [name, run] of Object.entries(runs)) {
    const allowed = Object.hasOwn(permit.configurations, name) ? permit.configurations[name] : null
    if (!allowed) return `The authorization does not cover configuration ${name}.`
    for (const role of ['watches', 'directs']) if (allowed[role] !== run[role]) return `The authorization does not cover the model ${run[role]} in configuration ${name}.`
    if (!(run.limit_usd > 0)) return `Configuration ${name} has no spending limit.`
  }
  const most = Object.values(runs).reduce((n, r) => n + r.limit_usd, 0)
  if (cents(spent_usd + most) > permit.budget_usd) return `These runs can cost ${usd(most)}, and earlier runs count for ${usd(spent_usd)}. That is more than the budget of ${usd(permit.budget_usd)}.`
  return null
}

/** The cost of all runs in the ledger. A run without an end counts at its full limit. @param {string} text */
export function spentIn(text) {
  const runs = new Map()
  for (const line of text.split('\n').filter(Boolean)) {
    let entry
    try { entry = JSON.parse(line) } catch { throw new Error('The ledger of the cloud runs is damaged. Repair it before a new run.') }
    const cost = entry.state === 'started' ? entry.limit_usd : entry.usd
    if (typeof entry.run !== 'string' || !['started', 'ended'].includes(entry.state) || !(cost >= 0)) throw new Error('The ledger of the cloud runs is damaged. Repair it before a new run.')
    runs.set(entry.run, cost)
  }
  return [...runs.values()].reduce((n, c) => n + c, 0)
}
/** @param {string} results */
export const readSpent = results => existsSync(ledgerIn(results)) ? spentIn(readFileSync(ledgerIn(results), 'utf8')) : 0
/** @param {string} results @param {{ run: string, config: string } & ({ state: 'started', limit_usd: number } | { state: 'ended', usd: number })} entry */
export const writeLedger = (results, entry) => { appendFileSync(ledgerIn(results), `${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`) }

/** @param {string | undefined} file */
export function readPermit(file) {
  if (!file || !existsSync(file)) return null
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { throw new Error('The authorization file is not valid JSON.') }
}
