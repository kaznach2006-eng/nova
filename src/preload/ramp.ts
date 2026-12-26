// Кривая скорости: отрезок записи пересчитывается ffmpeg один раз в готовый файл, где каждый кадр стоит на своём месте.
// Дальше просмотр, экспорт, вырезание и слежение работают с ним как с обычным клипом. Звука в таком файле нет:
// голос на переменной скорости не разобрать, такие клипы монтируют под музыку.
import { ipcRenderer } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm, stat } from 'fs/promises'
import { join } from 'path'
import { FFMPEG } from './ffmpeg'
import { nativeExport } from './nativeExport'
import { picture } from './reverse'
import { rampIntegral, rampMean, type RampPoints } from '../shared/ramp'

export interface RampJob {
  path: string
  from: number // отрезок записи, секунды
  to: number
  width: number
  height: number
  points: RampPoints
}

const STEPS = 120 // кривая в ffmpeg — ломаная из стольких кусков

let running: { proc: ChildProcess | null; stopped: boolean } | null = null

// Время в готовом файле для каждой секунды записи: ломаная по STEPS точкам, одной формулой без вложенных if
function setptsExpr(p: RampPoints, D: number, T: number): string {
  const mean = rampMean(p)
  const src = (k: number): number => (D * rampIntegral(p, k / STEPS)) / mean
  const terms: string[] = []
  for (let k = 0; k < STEPS; k++) {
    const a = src(k)
    const b = src(k + 1)
    if (b - a < 1e-6) continue
    const m = T / STEPS / (b - a) // секунд готового клипа на секунду записи на этом куске
    terms.push(`${m.toFixed(6)}*(clip(T,${a.toFixed(6)},${b.toFixed(6)})-${a.toFixed(6)})`)
  }
  // парсер выражений ffmpeg не берёт длинную цепочку сложений (100+ слагаемых — ошибка): складываем пачками по 10
  const groups: string[] = []
  for (let i = 0; i < terms.length; i += 10) groups.push(`(${terms.slice(i, i + 10).join('+')})`)
  return groups.join('+')
}

async function make(o: RampJob, onProgress?: (part: number) => void): Promise<{ path: string; duration: number }> {
  if (running) throw new Error('одна кривая уже считается, дождись её')
  const job = (running = { proc: null as ChildProcess | null, stopped: false })
  let part = ''
  try {
    const pic = await picture(o, 'с кривой скорости')
    const D = o.to - o.from
    const mean = rampMean(o.points)
    const frames = Math.max(2, Math.round((D / mean) * pic.fps))
    const T = frames / pic.fps
    const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'ramp')
    await mkdir(dir, { recursive: true })
    const { mtimeMs, size } = await stat(o.path)
    const id = createHash('sha1')
      .update([o.path.toLowerCase(), mtimeMs, size, o.from.toFixed(3), o.to.toFixed(3), JSON.stringify(o.points)].join('|'))
      .digest('hex')
      .slice(0, 16)
    const file = join(dir, `${id}.mp4`)
    if (existsSync(file)) return { path: file, duration: T }
    part = join(dir, `${id}.part.mp4`)
    const enc = (await nativeExport.probe()).h264
    if (!enc) throw new Error('ffmpeg не умеет кодировать H.264')
    const filter =
      `setpts=PTS-STARTPTS,setpts='(${setptsExpr(o.points, D, T)})/TB',fps=${pic.fps},` +
      `tpad=stop_mode=clone:stop_duration=1,scale=${pic.width}:${pic.height}:flags=bicubic,format=yuv420p`
    const args = [
      '-hide_banner', '-v', 'error', '-nostats', '-progress', 'pipe:1', '-y',
      '-ss', o.from.toFixed(6), '-t', D.toFixed(6), '-i', o.path,
      '-map', '0:v:0', '-vf', filter, '-frames:v', String(frames), '-an',
      '-c:v', enc, ...(enc === 'h264_nvenc' ? ['-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', '17', '-b:v', '0'] : ['-preset', 'fast', '-crf', '16']),
      '-g', String(Math.round(pic.fps / 2)), ...pic.tags, '-movflags', '+faststart', part
    ]
    const proc = spawn(FFMPEG, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    job.proc = proc
    let log = ''
    proc.stderr.on('data', (d: Buffer) => (log = (log + d).slice(-1500)))
    proc.stdout.on('data', (d: Buffer) => {
      const m = /frame=(\d+)/.exec(String(d).split('\n').filter((s) => s.startsWith('frame=')).pop() ?? '')
      if (m) onProgress?.(Math.min(1, Number(m[1]) / frames))
    })
    const code = await new Promise<number | null>((resolve) => {
      proc.on('error', (e) => {
        log += e.message
        resolve(-1)
      })
      proc.on('close', resolve)
    })
    if (job.stopped) throw new Error('отменено')
    if (code !== 0) throw new Error('ffmpeg: ' + (log.trim().split('\n').slice(-2).join(' ') || 'не смог пересчитать скорость'))
    await rename(part, file)
    return { path: file, duration: T }
  } finally {
    job.proc?.kill()
    if (part) await rm(part, { force: true }).catch(() => undefined)
    running = null
  }
}

function cancel(): void {
  if (!running) return
  running.stopped = true
  running.proc?.kill()
}

export const novaRamp = { make, cancel }
export type NovaRampApi = typeof novaRamp
