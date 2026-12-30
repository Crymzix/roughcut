import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { z } from 'zod'

const Picture = z.object({
  labels: z.array(z.object({ name: z.string(), confidence: z.number() })),
  text: z.array(z.string().max(500)),
  faces: z.number().int(),
  score: z.number().nullish(),
  utility: z.boolean(),
  print: z.string().max(4096).nullish(),
  error: z.string().nullish(),
})
export type Picture = z.infer<typeof Picture>
const Point = z.object({ x: z.number().min(-0.1).max(1.1), y: z.number().min(-0.1).max(1.1) })
export type Point = z.infer<typeof Point>
const Subject = z.object({ kind: z.enum(['face', 'person', 'object']), confidence: z.number(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })
/** A box in a picture, 0 to 1 from the top left. */
export type Subject = z.infer<typeof Subject>
export interface SubjectFrame { t_us: number; subjects: readonly Subject[] }
const Failure = z.object({ detector: z.string(), code: z.string(), message: z.string() })
const Answer = z.object({ unreadable: z.boolean(), failures: z.array(Failure) })
/** `unknown` means that a detector failed and the others saw nothing. It is not an empty picture. */
export type Detection =
  | { status: 'success'; subjects: Subject[] }
  | { status: 'unknown'; code: VisionProblem; message: string }
export type VisionProblem = 'unreadable' | 'detector' | 'timeout' | 'stopped' | 'cannot_start'
/** The picture analysis gave no answer. A caller must not read this as a picture without a subject. */
export class VisionFailed extends Error {
  constructor(readonly code: VisionProblem, message: string) { super(message) }
}
const Share = z.array(z.number().min(0).max(1))
const SoundKinds = z.object({ speech: Share, singing: Share, music: Share, crowd: Share })
/** How sure the computer is that each second holds this kind of sound, 0 to 1. */
export type SoundKinds = z.infer<typeof SoundKinds>
const Related = z.record(z.string(), z.array(z.object({ label: z.string(), distance: z.number() })))
export type Related = z.infer<typeof Related>

export interface Vision {
  available(): boolean
  look(files: readonly string[]): Promise<Picture[]>
  /** The point of each picture that a crop must keep, 0 to 1 from the top left, or null. It fails when no picture has an answer. */
  focus(files: readonly string[]): Promise<Array<Point | null>>
  /** The faces, people and objects that stand out in each picture. */
  subjects(files: readonly string[]): Promise<Detection[]>
  /** What kind of sound each second of a sound file holds. It needs no transcript. */
  sounds(file: string): Promise<SoundKinds>
  related(terms: readonly string[], labels: readonly string[]): Promise<Related>
  /** Each picture as a square of RGB bytes. */
  pixels(files: readonly string[], side: number): Promise<Uint8Array>
  /** Each picture as a JPEG in base64, with a limit for the longest side. */
  jpeg(files: readonly string[], side: number): Promise<string[]>
}

function problemOf({ unreadable, failures }: z.infer<typeof Answer>): { code: VisionProblem; message: string } | null {
  if (unreadable) return { code: 'unreadable', message: 'The picture cannot be read.' }
  return failures.length ? { code: 'detector', message: failures.map(f => `${f.detector}: ${f.code} ${f.message}`).join('; ') } : null
}

/** The on-device picture helper (`vision/main.swift`). It opens no network connection. */
export function visionHelper(binary: string): Vision {
  const run = (command: string, input: unknown): Promise<Buffer> => new Promise((resolve, reject) => {
    const child = execFile(binary, [command], { encoding: 'buffer', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(new VisionFailed(error.killed ? 'timeout' : typeof error.code === 'string' ? 'cannot_start' : 'stopped', `The picture analysis stopped: ${error.message}`))
      else resolve(stdout)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  })
  const ask = async (command: string, input: unknown): Promise<unknown> => JSON.parse((await run(command, input)).toString('utf8'))
  return {
    available: () => existsSync(binary),
    look: async files => z.array(Picture).length(files.length).parse(await ask('look', files)),
    focus: async files => {
      const all = z.array(Answer.extend({ point: Point.nullish() })).length(files.length).parse(await ask('focus', files))
      const problems = all.flatMap(a => a.point ? [] : problemOf(a) ?? [])
      if (files.length && problems.length === files.length) throw new VisionFailed(problems[0]!.code, problems[0]!.message)
      return all.map(a => a.point ?? null)
    },
    subjects: async files => z.array(Answer.extend({ subjects: z.array(Subject) })).length(files.length).parse(await ask('subjects', files)).map((a): Detection => {
      const problem = a.subjects.length ? null : problemOf(a)
      return problem ? { status: 'unknown', ...problem } : { status: 'success', subjects: a.subjects }
    }),
    sounds: async file => SoundKinds.parse(await ask('sounds', file)),
    related: async (terms, labels) => Related.parse(await ask('related', { terms, labels })),
    pixels: async (files, side) => {
      const bytes = await run('pixels', { files, side })
      if (bytes.length !== files.length * side * side * 3) throw new Error('The picture analysis gave an incomplete answer.')
      return new Uint8Array(bytes)
    },
    jpeg: async (files, side) => z.array(z.base64()).length(files.length).parse(await ask('jpeg', { files, side })),
  }
}
