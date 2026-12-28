import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

export interface SpeechFiles { binary: string; model: string; vad: string | null }
export interface Word { start_us: number; end_us: number; text: string }
/** The texts of `words` together give the phrase. An older analysis has no words. */
export interface Phrase { start_us: number; end_us: number; text: string; words?: Word[] }
export interface Speech { language: string | null; phrases: Phrase[] }
export const NO_SPEECH: Speech = { language: null, phrases: [] }

const Offsets = z.object({ from: z.number(), to: z.number() })
const Answer = z.object({
  result: z.object({ language: z.string().max(20) }),
  transcription: z.array(z.object({ offsets: Offsets, text: z.string(), tokens: z.array(z.object({ text: z.string(), offsets: Offsets })).optional() })),
})
const LONGEST_PHRASE = 2000

const run = (file: string, args: string[], signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  execFile(file, args, { signal, maxBuffer: 64 * 1024 * 1024 }, (error, _out, err) => {
    if (error) reject(signal.aborted ? error : new Error(`${path.basename(file)} stopped: ${err.trim().split('\n').at(-1) || error.message}`))
    else resolve()
  })
})

/** The parts of a phrase with their times. A part of a letter, or a text that is not the phrase, gives no words. */
function wordsOf(tokens: NonNullable<z.infer<typeof Answer>['transcription'][number]['tokens']>, phrase: string): Pick<Phrase, 'words'> {
  const words = tokens.filter(t => !/^\[_.*\]$/.test(t.text) && t.text).map(({ text, offsets }) => ({ start_us: offsets.from * 1000, end_us: Math.max(offsets.from, offsets.to) * 1000, text }))
  return words.length && words.map(w => w.text).join('').replace(/\s+/g, ' ').trim() === phrase ? { words } : {}
}

/** Phrases with text only: a sound such as "[Music]" or "(waves)" is not speech. */
export function parseSpeech(raw: unknown): Speech {
  const { result, transcription } = Answer.parse(raw)
  const phrases = transcription.flatMap(({ offsets, text, tokens }): Phrase[] => {
    const words = text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫�]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LONGEST_PHRASE)
    return /\p{L}|\p{N}/u.test(words) && offsets.to > offsets.from ? [{ start_us: offsets.from * 1000, end_us: offsets.to * 1000, text: words, ...wordsOf(tokens ?? [], words) }] : []
  })
  return phrases.length ? { language: result.language, phrases } : NO_SPEECH
}

/** Write down the speech of one file. `folder` is an empty folder that the caller removes. */
export async function transcribe(files: SpeechFiles, media: string, folder: string, signal: AbortSignal): Promise<Speech> {
  const sound = path.join(folder, 'sound.wav')
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', media, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', sound], signal)
  await run(files.binary, ['-m', files.model, ...(files.vad ? ['--vad', '-vm', files.vad] : []), '-l', 'auto', '-np', '-ojf', '-of', path.join(folder, 'speech'), '-f', sound], signal)
  return parseSpeech(JSON.parse(await fs.readFile(path.join(folder, 'speech.json'), 'utf8')))
}
