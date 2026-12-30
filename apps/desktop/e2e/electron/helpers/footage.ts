import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'
import path from 'node:path'
import { tmpDir } from './driver'

const VIEWS = ['testsrc2', 'mandelbrot', 'smptehdbars', 'gradients=c0=0x1b4a8e:c1=0xf0a35e:speed=0.05:seed=3', 'rgbtestsrc', 'cellauto=rule=18:scroll=1', 'gradients=c0=0x0b5a3a:c1=0xf4dca0:speed=0.03:seed=9', 'yuvtestsrc', 'life=mold=10:ratio=0.3:death_color=0xC83232:life_color=0x00ff80']

export const ffmpeg = (...args: string[]) => execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', ...args], { timeout: 60_000 })
export function hashOf(file: string): string {
  const hash = createHash('sha256'), part = Buffer.allocUnsafe(8 << 20), fd = openSync(file, 'r')
  try { for (let n; (n = readSync(fd, part, 0, part.length, null)) > 0;) hash.update(part.subarray(0, n)) } finally { closeSync(fd) }
  return hash.digest('hex')
}

/** Different invented views with sound. Each one has its own recording time. */
export function makeFootage({ clips = 6, seconds = 5, size = '1280x720', rate = '30', black = false, music = false, photo = false } = {}): string[] {
  const dir = tmpDir('roughcut-footage-')
  const out: string[] = []
  const clip = (name: string, view: string, i: number, sound = `sine=f=${220 + 60 * i}:d=${seconds}:r=48000`) => {
    const file = path.join(dir, name)
    const options = `${view.includes('=') ? ':' : '='}s=${size}:r=${rate}`
    ffmpeg('-f', 'lavfi', '-i', `${view}${options}`, '-f', 'lavfi', '-i', sound, '-t', String(seconds), '-af', 'volume=0.2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      '-metadata', `creation_time=2024-03-0${1 + Math.floor(i / 3)}T10:0${i % 3}:00Z`, file)
    out.push(file)
  }
  for (let i = 0; i < clips; i++) clip(`clip-${i + 1}.mp4`, `${VIEWS[i % VIEWS.length]!}`, i)
  if (black) clip('dark.mp4', 'color=c=black', clips)
  if (photo) { out.push(path.join(dir, 'photo.jpg')); ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=1200x900', '-frames:v', '1', out.at(-1)!) }
  if (music) {
    out.push(path.join(dir, 'music.m4a'))
    ffmpeg('-f', 'lavfi', '-i', `aevalsrc='0.5*sin(2*PI*110*t)*exp(-8*mod(t,0.5))+0.1*sin(2*PI*330*t)':d=40:s=48000`, '-c:a', 'aac', out.at(-1)!)
  }
  return out
}
