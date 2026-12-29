// The copy of an app profile for one comparison run: installed models and the settings that change a result, and nothing personal.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** @typedef {'cold' | 'warm' | 'planning'} Mode */
/** @type {readonly Mode[]} */
export const MODES = ['cold', 'warm', 'planning']
const SETTINGS = ['language', 'decode_engine', 'link_originals', 'build_quick_proxies_on_import', 'playback_resolution', 'preview_effects_enabled', 'resource_policy', 'resource_allocation',
  'performance', 'performance_budget', 'performance_policy', 'performance_automatic_budget', 'performance_calibration', 'performance_calibration_tier']
const FILES = ['speech_config.json', 'vlm_config.json', 'decode_capability.json']
const CACHES = ['audio', 'descriptions', 'filmstrip', 'frames', 'inline-subs', 'proxies', 'shot-stats', 'shots', 'thumbnails', 'transcribe-audio', 'waveforms']
const GEMINI_KEY = 'assistant:gemini'

/** @param {string | undefined} text @returns {Mode} */
export function modeOf(text) {
  const mode = MODES.find(m => m === (text || 'planning'))
  if (!mode) throw new Error(`ROUGHCUT_COMPARE_MODE must be ${MODES.join(', ')}.`)
  return mode
}

const readJson = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
const writeJson = (file, value) => { writeFileSync(file, JSON.stringify(value)) }

function copyTree(from, to) {
  if (!existsSync(from)) return
  mkdirSync(path.dirname(to), { recursive: true })
  execFileSync('cp', [...(process.platform === 'darwin' ? ['-cRp'] : ['-a', '--reflink=auto']), from, to])
}

/** Copies a database with its log, so the source is never opened. */
function copyDb(from, to, change) {
  if (!existsSync(from)) return
  mkdirSync(path.dirname(to), { recursive: true })
  for (const end of ['', '-wal']) if (existsSync(from + end)) copyFileSync(from + end, to + end)
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(to)
  try {
    change(db)
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM')
  } finally { db.close() }
}

/**
 * Copies the allowed parts of the profile `from` into the empty folder `to`. A run without a cloud model also loses the notes of cloud models.
 * @param {string} from @param {string} to @param {{ mode?: Mode, learned?: boolean, cloud?: boolean }} [options]
 */
export function copyProfile(from, to, { mode = 'planning', learned = false, cloud = false } = {}) {
  if (!from) return
  if (!existsSync(from)) throw new Error('The profile folder does not exist.')
  mkdirSync(path.join(to, 'data'), { recursive: true })
  const settings = readJson(path.join(from, 'app_settings.json'))
  if (settings) writeJson(path.join(to, 'app_settings.json'), Object.fromEntries(SETTINGS.filter(k => settings[k] !== undefined).map(k => [k, settings[k]])))
  for (const name of FILES) if (existsSync(path.join(from, name))) copyFileSync(path.join(from, name), path.join(to, name))
  const models = readJson(path.join(from, 'model_settings.json'))
  if (models) {
    const local = new Set((models.profiles ?? []).filter(p => p.locality === 'local').map(p => p.id))
    writeJson(path.join(to, 'model_settings.json'), { ...models, active: Object.fromEntries(Object.entries(models.active ?? {}).map(([family, id]) => [family, local.has(id) ? id : null])) })
  }
  const data = settings?.data_root || path.join(from, 'data')
  const copy = path.join(to, 'data')
  copyTree(path.join(data, 'downloads'), path.join(copy, 'downloads'))
  if (mode !== 'cold') {
    for (const name of CACHES) copyTree(path.join(data, 'cache', name), path.join(copy, 'cache', name))
    copyDb(path.join(data, 'library', 'library.db'), path.join(copy, 'library', 'library.db'), db => {
      if (mode === 'planning') db.exec("DELETE FROM layers WHERE layer IN ('pictures', 'description', 'meaning')")
      if (!cloud && db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'watched'").get()) db.exec('DELETE FROM watched')
    })
  }
  const kept = [...(mode === 'warm' ? ['signals', 'captured'] : []), ...(learned ? ['facts', 'evidence'] : [])]
  if (kept.length) copyDb(path.join(data, 'creation', 'creation.db'), path.join(copy, 'creation', 'creation.db'), db => {
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) if (!kept.includes(name)) db.exec(`DELETE FROM "${name}"`)
  })
}

/** Only the Gemini key goes into the copy, still encrypted. @param {string} from @param {string} to */
export function copyGeminiKey(from, to) {
  const key = from ? readJson(from)?.[GEMINI_KEY] : null
  if (typeof key !== 'string') throw new Error('ROUGHCUT_EVAL_KEYS must name a cloud_keys.json with a Gemini key.')
  writeFileSync(to, JSON.stringify({ [GEMINI_KEY]: key }), { mode: 0o600 })
}
