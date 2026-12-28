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
const Related = z.record(z.string(), z.array(z.object({ label: z.string(), distance: z.number() })))
export type Related = z.infer<typeof Related>

export interface Vision {
  available(): boolean
  look(files: readonly string[]): Promise<Picture[]>
  related(terms: readonly string[], labels: readonly string[]): Promise<Related>
}

/** The on-device picture helper (`vision/main.swift`). It opens no network connection. */
export function visionHelper(binary: string): Vision {
  const ask = (command: string, input: unknown): Promise<unknown> => new Promise((resolve, reject) => {
    const child = execFile(binary, [command], { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
      if (error) { reject(new Error(`The picture analysis stopped: ${error.message}`)); return }
      try { resolve(JSON.parse(stdout)) } catch (e) { reject(e as Error) }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(input))
  })
  return {
    available: () => existsSync(binary),
    look: async files => z.array(Picture).length(files.length).parse(await ask('look', files)),
    related: async (terms, labels) => Related.parse(await ask('related', { terms, labels })),
  }
}
