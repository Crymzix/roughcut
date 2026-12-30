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
const SILENCE_US = 1_000_000

/** A part of the sound that has a voice. The model hears only these parts, one after the other, and `heard_us` is where it hears this one. */
interface Voiced { start_us: number; end_us: number; heard_us: number }

const run = (file: string, args: string[], signal: AbortSignal): Promise<string> => new Promise((resolve, reject) => {
  execFile(file, args, { signal, maxBuffer: 64 * 1024 * 1024 }, (error, _out, err) => {
    if (error) reject(signal.aborted ? error : new Error(`${path.basename(file)} stopped: ${err.trim().split('\n').at(-1) || error.message}`))
    else resolve(err)
  })
})

/** The parts of a phrase with their times. A part of a letter, or a text that is not the phrase, gives no words. */
function wordsOf(tokens: NonNullable<z.infer<typeof Answer>['transcription'][number]['tokens']>, phrase: string): Pick<Phrase, 'words'> {
  const words = tokens.filter(t => !/^\[_.*\]$/.test(t.text) && t.text).map(({ text, offsets }) => ({ start_us: offsets.from * 1000, end_us: Math.max(offsets.from, offsets.to) * 1000, text }))
  return words.length && words.map(w => w.text).join('').replace(/\s+/g, ' ').trim() === phrase ? { words } : {}
}

/** The tool writes the times of a phrase in the time of the file, but the times of its words in the time that the model heard. */
export function voicedIn(log: string): Voiced[] {
  const us = (s: string) => Math.round(Number(s) * 1e6)
  return [...log.matchAll(/orig_start: ([\d.]+), orig_end: ([\d.]+), vad_start: ([\d.]+)/g)].map(m => ({ start_us: us(m[1]!), end_us: us(m[2]!), heard_us: us(m[3]!) }))
}

/** Puts the words back in the time of the file, and starts a new phrase after a silence. */
function inFileTime(phrase: Phrase, voiced: readonly Voiced[]): Phrase[] {
  if (!voiced.length || !phrase.words) return [phrase]
  const parts: Array<{ part: Voiced; words: Word[] }> = []
  for (const w of phrase.words) {
    const middle = (w.start_us + w.end_us) / 2
    const spoken = /[\p{L}\p{N}]/u.test(w.text)
    const last = parts.at(-1)
    const away = (v: Voiced) => Math.max(v.heard_us - middle, middle - (v.heard_us + v.end_us - v.start_us), 0)
    const part = !spoken && last ? last.part : voiced.reduce((a, b) => away(b) < away(a) ? b : a)
    const at = (us: number) => Math.min(part.end_us, Math.max(part.start_us, part.start_us + us - part.heard_us))
    const word = { start_us: at(w.start_us), end_us: at(w.end_us), text: w.text }
    if (last && (last.part === part || part.start_us - last.part.end_us < SILENCE_US)) { last.words.push(word); last.part = part } else parts.push({ part, words: [word] })
  }
  return parts.map(({ words }) => ({ start_us: words[0]!.start_us, end_us: Math.max(...words.map(w => w.end_us)), text: words.map(w => w.text).join('').replace(/\s+/g, ' ').trim(), words }))
    .filter(p => p.end_us > p.start_us)
}

/** Phrases with text only: a sound such as "[Music]" or "(waves)" is not speech. */
export function parseSpeech(raw: unknown, voiced: readonly Voiced[] = []): Speech {
  const { result, transcription } = Answer.parse(raw)
  const phrases = transcription.flatMap(({ offsets, text, tokens }): Phrase[] => {
    const words = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫�]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LONGEST_PHRASE)
    return /\p{L}|\p{N}/u.test(words) && offsets.to > offsets.from ? inFileTime({ start_us: offsets.from * 1000, end_us: offsets.to * 1000, text: words, ...wordsOf(tokens ?? [], words) }, voiced) : []
  })
  return phrases.length ? { language: result.language, phrases } : NO_SPEECH
}

/** Write down the speech of one file. `folder` is an empty folder that the caller removes. */
export async function transcribe(files: SpeechFiles, media: string, folder: string, signal: AbortSignal): Promise<Speech> {
  const sound = path.join(folder, 'sound.wav')
  await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', media, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', sound], signal)
  const log = await run(files.binary, ['-m', files.model, ...(files.vad ? ['--vad', '-vm', files.vad] : []), '-l', 'auto', '-ojf', '-of', path.join(folder, 'speech'), '-f', sound], signal)
  return parseSpeech(JSON.parse(await fs.readFile(path.join(folder, 'speech.json'), 'utf8')), voicedIn(log))
}
