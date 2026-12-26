// ffmpeg: свой из установщика Nova (resources/ffmpeg), иначе установленный на компьютере. Общий для экспорта и чтения звука.
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { dirname, join } from 'path'

const BUNDLED = process.resourcesPath ? join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe') : ''
export const FFMPEG = [BUNDLED, 'C:/ffmpeg/bin/ffmpeg.exe'].find((p) => p && existsSync(p)) ?? 'ffmpeg'

// Раскодировать звуковую дорожку track (0 — первая, её по умолчанию играет и Chromium) в f32le и отдавать кусками в onData. Если звук в файле
// начинается позже картинки, впереди остаётся тишина: иначе он разошёлся бы с видео. false — звука нет или ffmpeg не найден.
function decode(path: string, args: string[], out: string[], onData: (b: Buffer) => void, track = 0, filters = ''): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, ['-v', 'error', ...args, '-i', path, '-map', `0:a:${track}`, '-af', 'aresample=async=1:first_pts=0' + filters, ...out, '-f', 'f32le', 'pipe:1'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let any = false
    p.on('error', () => resolve(false))
    p.stdout.on('data', (b: Buffer) => {
      any = true
      onData(b)
    })
    p.on('close', () => resolve(any))
  })
}

// atempo меняет скорость, сохраняя высоту; одно звено берёт не меньше 0,5
function tempoChain(tempo: number): string {
  let out = ''
  for (; tempo < 0.5; tempo /= 0.5) out += ',atempo=0.5'
  return Math.abs(tempo - 1) < 1e-6 ? out : `${out},atempo=${tempo.toFixed(6)}`
}

// Отрезок звука [from, from+length] секунд исходника, каналы вперемешку; tempo — во сколько раз ускорить
export async function readAudio(
  path: string,
  from: number,
  length: number,
  rate: number,
  channels: number,
  tempo = 1,
  track = 0
): Promise<ArrayBuffer | null> {
  const parts: Buffer[] = []
  const ok = await decode(path, ['-ss', String(from), '-t', String(length)], ['-ac', String(channels), '-ar', String(rate)], (b) => parts.push(b), track, tempoChain(tempo))
  if (!ok) return null
  const all = Buffer.concat(parts)
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength - (all.byteLength % (4 * channels))) as ArrayBuffer
}

// Максимум |сигнала| на каждом отрезке 1/perSec секунды. Файл читается потоком, в память не грузится.
export async function readPeaks(path: string, perSec: number, track = 0): Promise<{ peaks: ArrayBuffer; duration: number } | null> {
  const rate = 16000
  const step = rate / perSec
  const peaks: number[] = []
  let n = 0
  let rest: Buffer = Buffer.alloc(0)
  const ok = await decode(path, [], ['-ac', '1', '-ar', String(rate)], (chunk) => {
    const b = rest.length ? Buffer.concat([rest, chunk]) : chunk
    const whole = b.length - (b.length % 4)
    for (let i = 0; i < whole; i += 4, n++) {
      const v = Math.abs(b.readFloatLE(i))
      const k = (n / step) | 0
      if (k >= peaks.length) peaks.push(v)
      else if (v > peaks[k]) peaks[k] = v
    }
    rest = b.subarray(whole)
  }, track)
  return ok ? { peaks: new Float32Array(peaks).buffer as ArrayBuffer, duration: n / rate } : null
}

// Сколько в файле звуковых дорожек: запись экрана часто хранит микрофон и игру отдельно
export function countTracks(path: string): Promise<number> {
  const probe = FFMPEG.includes('/') ? join(dirname(FFMPEG), 'ffprobe.exe') : 'ffprobe'
  return new Promise((resolve) => {
    const p = spawn(probe, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', path], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let out = ''
    p.on('error', () => resolve(1)) // без ffprobe считаем, что дорожка одна
    p.stdout.on('data', (b: Buffer) => (out += b))
    p.on('close', () => resolve(out.split('\n').filter((x) => x.trim()).length))
  })
}

// Частота кадров видео (кадров в секунду) по ffprobe; 0 — не узнали
export function frameRate(path: string): Promise<number> {
  const probe = FFMPEG.includes('/') ? join(dirname(FFMPEG), 'ffprobe.exe') : 'ffprobe'
  return new Promise((resolve) => {
    const p = spawn(probe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate', '-of', 'csv=p=0', path], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    let out = ''
    p.on('error', () => resolve(0))
    p.stdout.on('data', (b: Buffer) => (out += b))
    p.on('close', () => {
      const rate = (s: string): number => {
        const [a, b] = s.split('/').map(Number)
        return b ? a / b : a || 0
      }
      const [r, avg] = out.trim().split(/[,\n]/).map(rate)
      const fps = avg > 0 && avg < 1000 ? avg : r
      resolve(fps > 0 && fps < 1000 ? fps : 0)
    })
  })
}
