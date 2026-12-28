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
const Related = z.record(z.string(), z.array(z.object({ label: z.string(), distance: z.number() })))
export type Related = z.infer<typeof Related>

export interface Vision {
  available(): boolean
  look(files: readonly string[]): Promise<Picture[]>
  /** The point of each picture that a crop must keep, 0 to 1 from the top left, or null. */
  focus(files: readonly string[]): Promise<Array<Point | null>>
  /** The faces, people and objects that stand out in each picture. */
  subjects(files: readonly string[]): Promise<Subject[][]>
  related(terms: readonly string[], labels: readonly string[]): Promise<Related>
  /** Each picture as a square of RGB bytes. */
  pixels(files: readonly string[], side: number): Promise<Uint8Array>
  /** Each picture as a JPEG in base64, with a limit for the longest side. */
  jpeg(files: readonly string[], side: number): Promise<string[]>
}

/** The on-device picture helper (`vision/main.swift`). It opens no network connection. */
export function visionHelper(binary: string): Vision {
  const run = (command: string, input: unknown): Promise<Buffer> => new Promise((resolve, reject) => {
    const child = execFile(binary, [command], { encoding: 'buffer', timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(new Error(`The picture analysis stopped: ${error.message}`))
      else resolve(stdout)
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  })
  const ask = async (command: string, input: unknown): Promise<unknown> => JSON.parse((await run(command, input)).toString('utf8'))
  return {
    available: () => existsSync(binary),
    look: async files => z.array(Picture).length(files.length).parse(await ask('look', files)),
    focus: async files => z.array(Point.nullable()).length(files.length).parse(await ask('focus', files)),
    subjects: async files => z.array(z.array(Subject)).length(files.length).parse(await ask('subjects', files)),
    related: async (terms, labels) => Related.parse(await ask('related', { terms, labels })),
    pixels: async (files, side) => {
      const bytes = await run('pixels', { files, side })
      if (bytes.length !== files.length * side * side * 3) throw new Error('The picture analysis gave an incomplete answer.')
      return new Uint8Array(bytes)
    },
    jpeg: async (files, side) => z.array(z.base64()).length(files.length).parse(await ask('jpeg', { files, side })),
  }
}
