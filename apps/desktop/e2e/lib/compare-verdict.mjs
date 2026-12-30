// What really made the video of a comparison run, from the engine log and the databases of the copied profile, and if that is what the configuration asked for.
import { existsSync } from 'node:fs'
import path from 'node:path'

/** @typedef {{ layer: string, model: string, files: number, this_run: number }} LayerUse */
/** @typedef {{ model: string, calls: number, usd: number }} ServiceUse */
/** @typedef {{ model: string, parts: number, this_run: number }} NoteUse */
/** @typedef {{ layers: LayerUse[], notes: NoteUse[], calls: ServiceUse[] }} Stored */
/** @typedef {{ state: 'valid' | 'fallback' | 'not_run', reasons: string[] }} Verdict */

function read(file, ask) {
  if (!existsSync(file)) return []
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true })
  try { return ask(db).map(row => ({ ...row })) } finally { db.close() }
}

/** The files that the engine saw, by content. @param {Array<Record<string, any>>} engine */
const seenIn = engine => [...new Set(engine.flatMap(e => e.kind === 'candidates' ? e.events.flatMap(v => v.files) : []))]

/** @param {string} profile @param {Array<Record<string, any>>} engine @param {string} began An ISO time. @returns {Stored} */
export function storedIn(profile, engine, began) {
  const library = path.join(profile, 'data', 'library', 'library.db')
  const model = "substr(made_by, 1, instr(made_by || '/', '/') - 1)"
  const mine = 'hash IN (SELECT value FROM json_each(?))'
  const files = JSON.stringify(seenIn(engine))
  return {
    layers: read(library, db => db.prepare(`SELECT layer, ${model} AS model, count(*) AS files, sum(made_at >= ?) AS this_run FROM layers WHERE state = 'done' AND ${mine} GROUP BY 1, 2 ORDER BY 1, 2`).all(began, files)),
    notes: read(library, db => db.prepare(`SELECT ${model} AS model, count(*) AS parts, sum(made_at >= ?) AS this_run FROM watched WHERE ${mine} GROUP BY 1 ORDER BY 1`).all(began, files)),
    calls: spendingIn(profile),
  }
}

const MOVED_PHOTO = ['animated_photo', 'still_photo', 'frozen_video']

/**
 * What the footage can prove. Photos with an artificial move test the machine, but a person cannot judge an edit of real video from them.
 * @param {Array<Record<string, any>>} engine
 * @returns {{ kind: 'creative' | 'technical' | 'unknown', files: Record<string, number> }}
 */
export function datasetOf(engine) {
  const files = {}
  for (const kind of Object.values(engine.findLast(e => e.kind === 'candidates')?.content ?? {})) files[kind] = (files[kind] ?? 0) + 1
  const count = kinds => kinds.reduce((n, k) => n + (files[k] ?? 0), 0)
  const all = count(Object.keys(files)), known = all - (files.unknown ?? 0)
  return { kind: !known || known < all / 2 ? 'unknown' : count(MOVED_PHOTO) > known / 2 ? 'technical' : 'creative', files }
}

/** Every request to a service, also one that failed. @param {string} profile @returns {ServiceUse[]} */
export const spendingIn = profile => read(path.join(profile, 'data', 'assistant', 'assistant.db'), db => db.prepare('SELECT model, count(*) AS calls, sum(usd) AS usd FROM spending GROUP BY 1 ORDER BY 1').all())

/**
 * @param {{ requested: { config: string, without: string[], cloud: { watches: string, directs: string } | null, replay?: boolean }, engine: Array<Record<string, any>>, stored: Stored,
 *   study: { state: string, trouble: string | null } | null, better: string | null, failed: string[],
 *   video: { version: string | null, kind: string | null, directed: boolean, on_timeline: boolean, same_file: boolean, same_length: boolean } }} run
 */
export function provenanceOf({ requested, engine, stored, study, better, failed, video }) {
  const looks = engine.filter(e => e.kind === 'study')
  const revisions = engine.filter(e => e.kind === 'revision')
  const chosen = engine.findLast(e => e.kind === 'candidates')
  const errors = [...new Set([study?.trouble, ...looks.map(e => e.trouble), ...revisions.map(e => e.trouble), ...failed].filter(e => typeof e === 'string'))]
  const facts = {
    requested,
    parts_off: Array.isArray(chosen?.without) ? [...chosen.without].sort() : null,
    models: { layers: stored.layers, story: { asked: looks.some(e => e.story_asked), answered: looks.some(e => e.concept) } },
    director: requested.cloud && { calls: stored.calls, notes: stored.notes, asked: looks.some(e => e.director), planned: looks.some(e => e.plan), revisions: revisions.length, revisions_failed: revisions.filter(e => e.trouble).length },
    ...(requested.replay ? { replay: { planned: looks.some(e => e.replayed && e.plan), optimized: engine.some(e => e.kind === 'hybrid') } } : {}),
    provider_errors: errors, second_look: study?.state ?? null,
    enhanced_made: better !== null, enhanced_selected: better !== null && video.version === better && video.kind === 'enhanced',
    video,
  }
  const verdict = verdictOf(facts, stored.calls)
  return { ...facts, fallback: verdict.state === 'fallback', verdict }
}

/** @returns {Verdict} */
function verdictOf(p, calls) {
  const { config, without, cloud, replay } = p.requested
  const broken = [
    !p.parts_off && 'The engine log does not say which parts were off.',
    p.parts_off && p.parts_off.join() !== [...without].sort().join() && `The engine had other parts off: ${p.parts_off.join(', ') || 'none'}.`,
    !p.video.on_timeline && 'The video does not belong to the version on the timeline.',
    !p.video.same_file && 'The copied video is not the file of the version.',
    !p.video.same_length && 'The video and its version do not have the same length.',
    !cloud && calls.length > 0 && 'A local configuration used a video service.',
    cloud && calls.some(c => c.model !== cloud.watches && c.model !== cloud.directs) && 'A model that the configuration does not name got a request.',
  ].filter(r => typeof r === 'string')
  if (broken.length) return { state: 'not_run', reasons: broken }
  const looks = !without.includes('second_look')
  const used = ['pictures', 'description'].map(layer => p.models.layers.filter(l => l.layer === layer))
  const stored = p.second_look === null && !cloud && without.includes('story_model') && used.every(l => l.length > 0 && l.every(m => m.this_run === 0))
  const weak = [
    looks && !stored && !['ready', 'nothing_better'].includes(p.second_look) && `The second look did not finish (${p.second_look ?? 'it did not start'}).`,
    looks && !p.models.layers.some(l => l.layer === 'pictures') && 'The picture model gave no result for this footage.',
    looks && !cloud && !p.models.layers.some(l => l.layer === 'description') && 'The description model gave no result for this footage.',
    p.enhanced_made && !p.enhanced_selected && 'The better version is not the video of this run.',
    looks && !cloud && !replay && !without.includes('story_model') && !p.models.story.answered && (p.models.story.asked ? 'The local story model gave no useful answer.' : 'The local story model did not run.'),
    replay && !p.replay.planned && 'The saved plan did not make this video.',
    replay && !p.video.directed && 'The video is not the saved cut of the director.',
    replay && !without.includes('hybrid') && !p.replay.optimized && 'The app did not optimize the saved cut.',
    ...(cloud ? [
      !p.director.calls.some(c => c.model === cloud.directs) && 'The director got no request.',
      !p.director.planned && 'The director gave no plan.',
      !p.video.directed && 'The video is not the cut of the director.',
      p.director.notes.some(n => n.model !== cloud.watches) && 'Some notes about the footage come from another cloud model.',
      p.director.revisions_failed > 0 && 'The director could not finish the look at its draft.',
    ] : []),
  ].filter(r => typeof r === 'string')
  if (weak.length) return { state: 'fallback', reasons: weak }
  return { state: 'valid', reasons: [looks && stored && 'The first video used the stored analysis, so there was no second look.', p.second_look === 'nothing_better' && `Configuration ${config} found no better version, so this is the first video.`, replay && 'The cut comes from an old answer of the video service. This run sent nothing.'].filter(r => typeof r === 'string') }
}
