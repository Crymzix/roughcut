// Measures a full export and its preview with ffmpeg, and says if the export is whole and shows the same edit.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** @typedef {{ n: number, content: string | null, kind: string, at_us: number, length_us: number, src_in_us: number, src_out_us: number | null, fade_in_us: number, fade_out_us: number }} Shot */
/** @typedef {{ width: number, height: number, fps: number, length_us: number, sound: boolean, frames: number, gray: Buffer, errors: string }} Measured */

const run = promisify(execFile)
const SIDE = 32
const FRAME = SIDE * SIDE
/** Of 255. The scaler and the encoder move a black picture by some steps. */
const BLACK = 16
/** The mean difference of two small gray frames, of 255. A preview has another size and another encode. */
const SAME = 10
const MOST_PEAK_DB = -0.5
const MOST_LEVEL_CHANGE = 1
const MOST_SILENCE_CHANGE_US = 500_000

/** Decodes the complete file one time. @param {string} file @returns {Promise<Measured>} */
export async function measure(file) {
  const { stdout } = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,duration:format=duration', '-of', 'json', file])
  const { streams, format } = JSON.parse(stdout)
  const picture = streams.find(s => s.codec_type === 'video')
  if (!picture) throw new Error('The file has no picture.')
  const [num, den] = picture.avg_frame_rate.split('/').map(Number)
  const sound = streams.some(s => s.codec_type === 'audio')
  const args = ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-vf', `scale=${SIDE}:${SIDE}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1', ...(sound ? ['-map', '0:a:0', '-f', 'null', '-'] : [])]
  const done = await run(process.env.FFMPEG || 'ffmpeg', args, { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 }).catch(e => ({ stdout: e.stdout ?? Buffer.alloc(0), stderr: e.stderr?.length ? e.stderr : Buffer.from(String(e.message)) }))
  return { width: picture.width, height: picture.height, fps: num / den, length_us: Math.round(Number(picture.duration ?? format.duration) * 1e6), sound, frames: Math.floor(done.stdout.length / FRAME), gray: done.stdout, errors: done.stderr.toString().trim() }
}

const frameOf = (m, n) => m.gray.subarray(n * FRAME, (n + 1) * FRAME)
const isBlack = (m, n) => frameOf(m, n).every(v => v < BLACK)
function difference(a, b, n) {
  const [x, y] = [frameOf(a, n), frameOf(b, n)]
  return x.length === FRAME && y.length === FRAME ? x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / FRAME : 255
}

/**
 * The faults of an export, or an empty list.
 * @param {{ exported: Measured, preview: Measured, sound: { exported: { lufs: number | null, peak_db: number | null }, preview: { lufs: number | null } },
 *   continuity?: { exported: ReturnType<typeof continuityOf>, preview: ReturnType<typeof continuityOf> },
 *   wanted: { width: number, height: number, fps: number, length_us: number }, shots: Shot[] }} facts
 */
export function faultsOf({ exported, preview, sound, continuity, wanted, shots }) {
  const { fps } = wanted
  const frame_us = 1e6 / fps
  const at = us => Math.round(us / frame_us)
  const total = at(wanted.length_us)
  const first = at(shots[0]?.fade_in_us ?? 0)
  // The app fades the picture of the last shot to black on purpose.
  const last = at(wanted.length_us - (shots.at(-1)?.fade_out_us ?? 0)) - 1
  const edges = shots.flatMap(s => [at(s.at_us), at(s.at_us + s.length_us / 2), at(s.at_us + s.length_us) - 1])
  const other = [...new Set(edges)].filter(n => n >= 0 && n < total && difference(exported, preview, n) > SAME)
  return [
    exported.errors && 'The export does not decode without an error.',
    (exported.width !== wanted.width || exported.height !== wanted.height) && `The size is ${exported.width}x${exported.height}, not ${wanted.width}x${wanted.height}.`,
    Math.abs(exported.fps - fps) > 0.01 && `The export has ${exported.fps} pictures per second, not ${fps}.`,
    exported.frames !== total && `The export has ${exported.frames} pictures, not ${total}.`,
    Math.abs(exported.length_us - wanted.length_us) > frame_us && 'The length of the export is wrong by more than one picture.',
    Math.abs(exported.length_us - preview.length_us) > frame_us && 'The preview and the export do not have the same length.',
    exported.frames > first && isBlack(exported, first) && 'The first picture is black.',
    last >= 0 && exported.frames > last && isBlack(exported, last) && 'The last picture before the fade is black.',
    exported.sound !== preview.sound && 'Only one of the preview and the export has sound.',
    (sound.exported.peak_db ?? -90) > MOST_PEAK_DB && `The true peak is ${sound.exported.peak_db} dBFS.`,
    Math.abs((sound.exported.lufs ?? -70) - (sound.preview.lufs ?? -70)) > MOST_LEVEL_CHANGE && 'The preview and the export do not have the same loudness.',
    continuity && Math.abs(continuity.exported.silent_us - continuity.preview.silent_us) > MOST_SILENCE_CHANGE_US && 'The preview and the export are not silent for the same time.',
    other.length > 0 && `The preview and the export show different pictures at ${other.slice(0, 5).map(n => `${(n * frame_us / 1e6).toFixed(2)} s`).join(', ')}.`,
  ].filter(f => typeof f === 'string' && f !== '')
}

/** The level of 0.1 s that a person hears as silence. */
const SILENT_DB = -45
const LONG_SILENCE_US = 1_000_000

/** How much of the finished file has sound. `levels` holds one value in dBFS for each 0.1 s.
 * @param {number[] | null | undefined} levels @param {number} length_us */
export function continuityOf(levels, length_us) {
  if (!levels?.length) return { audible_share: 0, silent_us: length_us, longest_silence_us: length_us, silences: [{ start_us: 0, end_us: length_us }] }
  const step = 100_000
  const silences = []
  levels.forEach((db, i) => {
    if (db >= SILENT_DB) return
    const last = silences.at(-1)
    if (last && last.end_us === i * step) last.end_us += step; else silences.push({ start_us: i * step, end_us: (i + 1) * step })
  })
  for (const s of silences) s.end_us = Math.min(s.end_us, length_us)
  const long = silences.filter(s => s.end_us - s.start_us >= LONG_SILENCE_US)
  const silent_us = silences.reduce((n, s) => n + Math.max(0, s.end_us - s.start_us), 0)
  return { audible_share: Math.round(1000 * (1 - silent_us / Math.max(1, length_us))) / 1000, silent_us, longest_silence_us: Math.max(0, ...silences.map(s => s.end_us - s.start_us)), silences: long }
}

/** Shots and source ranges by content, without a path or a file name.
 * @param {{ media: Array<{ id: string, content_hash?: string | null }>, tracks: Array<{ layers: any[] }> }} root */
export function manifestOf({ media, tracks }) {
  const content = new Map(media.map(m => [m.id, m.content_hash ?? null]))
  const layers = tracks.flatMap(t => t.layers).sort((a, b) => a.t_start_us - b.t_start_us)
  const listed = pattern => layers.filter(l => pattern.test(l.kind)).map((l, i) => {
    const p = { ...l, ...l.params }
    return { n: i + 1, kind: l.kind, content: content.get(p.media_id) ?? null, at_us: l.t_start_us, length_us: l.t_end_us - l.t_start_us, src_in_us: p.src_in_us ?? 0, src_out_us: p.src_out_us ?? null, fade_in_us: p.fade_in_us ?? 0, fade_out_us: p.fade_out_us ?? 0 }
  })
  return { shots: listed(/video|image/i), sounds: listed(/audio/i) }
}
