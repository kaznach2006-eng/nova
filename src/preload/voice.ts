// Звук голоса: «Чистый голос» — шумоподавление и ровная громкость, файл считается один раз (userData/clean),
// и «Выровнять громкость» — замер громкости куска записи (LUFS), без нового файла.
import { ipcRenderer } from 'electron'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm, stat, writeFile } from 'fs/promises'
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

// Озвучка с микрофона: из записи браузера (webm) делаем обычный WAV в «Видео/Озвучка Nova».
// skip — секунды до того, как пошёл ролик; их отрезаем, чтобы голос встал ровно на своё место.
async function saveTake(data: ArrayBuffer, skip: number): Promise<{ path: string; length: number; peak: number | null }> {
  const dir = (await ipcRenderer.invoke('nova:voice-dir')) as string
  await mkdir(dir, { recursive: true })
  const d = new Date()
  const two = (n: number): string => String(n).padStart(2, '0')
  const base = `Озвучка ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`
  let out = join(dir, `${base}.wav`)
  for (let i = 2; existsSync(out); i++) out = join(dir, `${base} (${i}).wav`)
  const raw = out.replace(/\.wav$/, '.webm')
  await writeFile(raw, Buffer.from(data))
  // если перекодировать не вышло, исходная запись остаётся рядом: дубль не пропадёт
  const log = await run(['-hide_banner', '-nostats', '-y', '-i', raw, '-ss', Math.max(0, skip).toFixed(3), '-af', 'volumedetect', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', out]).catch((e: Error) => {
    throw new Error(`${e.message}. Запись сохранена: ${raw}`)
  })
  await rm(raw, { force: true })
  const bytes = (await stat(out)).size - 78 // заголовок WAV от ffmpeg; дальше по 2 байта на отсчёт
  const peak = /max_volume:\s*(-?[\d.]+)/.exec(log)?.[1]
  return { path: out, length: Math.max(0, bytes / 96000), peak: peak === undefined ? null : Number(peak) }
}

export const novaVoice = { clean, loudness, saveTake }
export type NovaVoiceApi = typeof novaVoice
