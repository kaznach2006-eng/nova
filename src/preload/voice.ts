// Звук голоса: «Чистый голос» — шумоподавление и ровная громкость, файл считается один раз (userData/clean),
// и «Выровнять громкость» — замер громкости куска записи (LUFS), без нового файла.
import { ipcRenderer } from 'electron'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm } from 'fs/promises'
import { join } from 'path'
import { FFMPEG } from './ffmpeg'

// срез гула ниже 80 Гц, шумоподавление с подстройкой под шум, громкость речи −16 LUFS без перегруза
const CHAIN = 'highpass=f=80,afftdn=nr=14:nf=-35:tn=1,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000'

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { windowsHide: true })
    let err = ''
    p.stderr.on('data', (d: Buffer) => (err += d.toString()))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error('ffmpeg: ' + (err.trim().split('\n').pop() || 'ошибка')))))
  })
}

async function clean(path: string, track = 0): Promise<string> {
  const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'clean')
  await mkdir(dir, { recursive: true })
  const out = join(dir, createHash('sha1').update(`${path}|${track}|${CHAIN}`).digest('hex').slice(0, 16) + '.flac')
  if (existsSync(out)) return out
  const part = out.replace(/\.flac$/, '.part.flac')
  try {
    await run(['-v', 'error', '-y', '-i', path, '-map', `0:a:${track}`, '-af', CHAIN, '-c:a', 'flac', '-ar', '48000', part])
    await rename(part, out)
  } catch (e) {
    await rm(part, { force: true })
    throw e
  }
  return out
}

// Громкость куска (LUFS, как у TikTok и YouTube). null — тишина
async function loudness(path: string, track: number, from: number, to: number): Promise<number | null> {
  const log = await run(['-hide_banner', '-nostats', '-ss', String(Math.max(0, from)), '-t', String(Math.max(0.1, to - from)), '-i', path, '-map', `0:a:${track}`, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'])
  const m = /I:\s+(-?[\d.]+|-inf)\s+LUFS/.exec(log.slice(log.lastIndexOf('Summary')))
  const v = m ? parseFloat(m[1]) : NaN
  return Number.isFinite(v) && v > -70 ? v : null
}

export const novaVoice = { clean, loudness }
export type NovaVoiceApi = typeof novaVoice
