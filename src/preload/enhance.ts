// «Улучшить видео»: стабилизация (vid.stab в два прохода) и шумоподавление (hqdn3d) — ffmpeg один раз готовит
// улучшенный кусок записи, клип переключается на него. Звуковые дорожки переносятся все, номера дорожек те же.
import { ipcRenderer } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm, stat } from 'fs/promises'
import { join } from 'path'
import { FFMPEG } from './ffmpeg'
import { picture } from './reverse'

export interface EnhanceJob {
  path: string
  from: number
  to: number
  width: number
  height: number
  stab: boolean
  denoise: boolean
}

let running: { proc: ChildProcess | null; stopped: boolean } | null = null

// ffmpeg с прогрессом по «time=» в stderr; cwd — папка, чтобы путь к файлу движения был без «C:» (двоеточие ломает фильтр)
function run(args: string[], cwd: string, dur: number, onPart?: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { windowsHide: true, cwd })
    if (running) running.proc = p
    let tail = ''
    p.stderr.on('data', (d: Buffer) => {
      const s = d.toString()
      tail = (tail + s).slice(-2000)
      const m = /time=(\d+):(\d+):([\d.]+)/.exec(s)
      if (m && onPart) onPart(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + +m[3]) / Math.max(0.1, dur)))
    })
    p.on('error', reject)
    p.on('close', (code) => {
      if (running?.stopped) return reject(new Error('остановлено'))
      if (code === 0) resolve()
      else reject(new Error('ffmpeg: ' + (tail.trim().split('\n').pop() || 'ошибка')))
    })
  })
}

async function make(o: EnhanceJob, onProgress?: (part: number) => void): Promise<{ path: string; duration: number }> {
  if (running) throw new Error('одно видео уже улучшается, дождись его')
  if (!o.stab && !o.denoise) throw new Error('выбери стабилизацию или шумоподавление')
  running = { proc: null, stopped: false }
  const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'enhance')
  let part = ''
  let trf = ''
  try {
    const pic = await picture(o, 'улучшать')
    await mkdir(dir, { recursive: true })
    const { mtimeMs, size } = await stat(o.path)
    const id = createHash('sha1').update([o.path.toLowerCase(), mtimeMs, size, o.from.toFixed(3), o.to.toFixed(3), o.stab, o.denoise].join('|')).digest('hex').slice(0, 16)
    const file = join(dir, `${id}.mp4`)
    const dur = o.to - o.from
    if (existsSync(file)) return { path: file, duration: dur }
    const cut = ['-ss', o.from.toFixed(3), '-t', dur.toFixed(3), '-i', o.path]
    const chain: string[] = []
    const w1 = o.stab ? 0.4 : 0
    if (o.stab) {
      trf = `${id}.trf`
      await run(['-v', 'error', '-stats', '-y', ...cut, '-vf', `vidstabdetect=shakiness=6:accuracy=12:result=${trf}`, '-an', '-f', 'null', '-'], dir, dur, (p) => onProgress?.(p * w1))
      // плавность ~0,8 с при 30 к/с; optzoom — чуть увеличить, чтобы не было чёрных краёв; лёгкая резкость после сдвигов
      chain.push(`vidstabtransform=input=${trf}:smoothing=24:optzoom=1:interpol=bicubic`, 'unsharp=5:5:0.4:3:3:0')
    }
    if (o.denoise) chain.push('hqdn3d=3:2:5:4') // мягко: шум тёмной записи уходит, детали остаются
    chain.push(`scale=${pic.width}:${pic.height}:in_color_matrix=${pic.color[0]}:out_color_matrix=${pic.color[0]}`, 'format=yuv420p')
    part = join(dir, `${id}.part.mp4`)
    await run(
      ['-v', 'error', '-stats', '-y', ...cut, '-map', '0:v:0', '-map', '0:a?', '-vf', chain.join(','), '-r', String(pic.fps), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', ...pic.tags, '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', part],
      dir,
      dur,
      (p) => onProgress?.(w1 + p * (1 - w1))
    )
    await rename(part, file)
    return { path: file, duration: dur }
  } catch (e) {
    if (part) await rm(part, { force: true })
    throw e
  } finally {
    if (trf) await rm(join(dir, trf), { force: true })
    running = null
  }
}

function stop(): void {
  if (!running) return
  running.stopped = true
  running.proc?.kill()
}

export const novaEnhance = { make, stop }
export type NovaEnhanceApi = typeof novaEnhance
