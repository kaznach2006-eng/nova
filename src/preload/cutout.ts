// Вырезание объекта из записи: нейросеть SAM 2, установленная на компьютере (папка cutout у пользователя).
// Всё считается локально. Процесс живёт, пока выбирают объект, и сам закрывается: модель занимает память видеокарты.
// Результат — файл WebM с прозрачностью: для слоя это обычное видео.
import { ipcRenderer } from 'electron'
import { execFile, spawn, ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm, stat } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { FFMPEG, countTracks } from './ffmpeg'
import { picture } from './reverse'

const HOME = join(homedir(), 'cutout')
const PYTHON = join(HOME, 'venv', 'Scripts', 'python.exe')
const SCRIPT = join(__dirname, '../../tools/cutout.py')
const NEED = [PYTHON, SCRIPT, join(HOME, 'models', 'sam2.1_hiera_large.pt'), join(HOME, 'models', 'det.pth')]
const IDLE = 90_000 // столько процесс ждёт следующего щелчка
const VERSION = 1 // поменялся способ вырезания — старые файлы не годятся

export type CutPoint = [number, number, 0 | 1] // доли кадра; 1 — добавить, 0 — убрать

export interface CutJob {
  path: string
  width: number
  height: number
  at: number // секунда исходника, на которой выбирали объект
  points: CutPoint[] // пусто — самый заметный человек в кадре
}

type Answer = { ready?: true; pick?: string; box?: number[] | null; part?: number; done?: true; lost?: number; error?: string }

let proc: ChildProcess | null = null
let started: Promise<void> | null = null
let listen: ((a: Answer) => void) | null = null
let queue: Promise<unknown> = Promise.resolve()
let making = false
let stopped = false
let idle: ReturnType<typeof setTimeout> | undefined

const ready = (): boolean => NEED.every((p) => existsSync(p))

// Рядом с игрой видеокарте не хватает памяти, а компьютер под такой нагрузкой уже перезагружался
function gameOn(): Promise<boolean> {
  return new Promise((resolve) => execFile('tasklist', ['/NH', '/FO', 'CSV'], { windowsHide: true }, (e, out) => resolve(!e && /"(gta5|gta5_enhanced)\.exe"/i.test(out))))
}

function quit(): void {
  clearTimeout(idle)
  proc?.kill()
}

async function start(): Promise<void> {
  if (await gameOn()) throw new Error('сейчас запущена GTA: закрой игру, вырезанию нужна вся видеокарта')
  started ??= new Promise<void>((resolve, reject) => {
    const p = spawn(PYTHON, ['-I', SCRIPT, HOME, FFMPEG], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    proc = p
    let rest = ''
    let log = ''
    p.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('{')) continue
        const a = JSON.parse(line) as Answer
        if (a.ready) resolve()
        else listen?.(a)
      }
    })
    p.stderr.setEncoding('utf8').on('data', (d: string) => (log = (log + d).slice(-2000)))
    p.stdin.on('error', () => undefined)
    const end = (why: string): void => {
      if (proc === p) proc = started = null
      reject(new Error(why))
      listen?.({ error: why })
    }
    p.on('error', (e) => end(e.message))
    p.on('close', () => end(stopped ? 'отменено' : log.trim().split('\n').pop() || 'вырезание остановилось'))
  })
  return started
}

// Одно задание за раз: ответы идут в том же порядке
function ask(job: object, until: (a: Answer) => boolean): Promise<Answer> {
  const run = async (): Promise<Answer> => {
    clearTimeout(idle)
    await start()
    try {
      return await new Promise<Answer>((resolve, reject) => {
        listen = (a) => {
          if (a.error) reject(new Error(a.error))
          else if (until(a)) resolve(a)
        }
        proc?.stdin?.write(JSON.stringify(job) + '\n')
      })
    } finally {
      listen = null
      clearTimeout(idle)
      idle = setTimeout(quit, IDLE)
    }
  }
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}

// Что выбрано на кадре: белая маска с прозрачностью (data-URL) и рамка в долях кадра; box null — ничего
async function pick(o: CutJob): Promise<{ mask: string; box: number[] | null }> {
  if (making) throw new Error('один объект уже вырезается, дождись его')
  stopped = false
  const p = await picture(o, 'вырезать')
  const a = await ask({ cmd: 'pick', path: o.path, t: o.at, fps: p.fps, size: [p.width, p.height], color: p.color, points: o.points }, (x) => x.pick !== undefined)
  return { mask: 'data:image/png;base64,' + a.pick, box: a.box ?? null }
}

// Вырезать объект на отрезке from…to. Уже готовый файл не делается заново. lost — доля кадров, где объекта не нашлось.
async function make(o: CutJob & { from: number; to: number }, onProgress?: (part: number) => void): Promise<{ path: string; duration: number; lost: number }> {
  if (making) throw new Error('один объект уже вырезается, дождись его')
  making = true
  stopped = false
  let part = ''
  try {
    const p = await picture(o, 'вырезать')
    const count = Math.max(1, Math.round((o.to - o.from) * p.fps))
    const duration = count / p.fps
    const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'cutout')
    await mkdir(dir, { recursive: true })
    const { mtimeMs, size } = await stat(o.path)
    const id = createHash('sha1').update([VERSION, o.path.toLowerCase(), mtimeMs, size, o.from.toFixed(3), count, o.at.toFixed(3), JSON.stringify(o.points)].join('|')).digest('hex').slice(0, 16)
    const file = join(dir, `${id}.webm`)
    if (existsSync(file)) return { path: file, duration, lost: 0 }
    part = join(dir, `${id}.part.webm`)
    const tracks = await countTracks(o.path)
    const sound = Array.from({ length: tracks }, (_, i) => `[1:a:${i}]aresample=48000:async=1:first_pts=0,apad,atrim=0:${duration.toFixed(6)}[a${i}]`)
    const args = [
      ...(tracks ? ['-ss', o.from.toFixed(6), '-t', duration.toFixed(6), '-i', o.path, '-filter_complex', sound.join(';')] : []),
      '-map', '0:v', ...sound.flatMap((_, i) => ['-map', `[a${i}]`]),
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuva420p',
      '-c:v', 'libvpx-vp9', '-crf', '14', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '5', '-row-mt', '1', '-tile-columns', '2',
      '-g', String(Math.round(p.fps / 2)), '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      ...(tracks ? ['-c:a', 'libopus', '-b:a', '192k', '-ac', '2'] : [])
    ]
    const done = await ask(
      { cmd: 'run', path: o.path, from: o.from, at: o.at, fps: p.fps, count, size: [p.width, p.height], color: p.color, points: o.points, args, out: part },
      (a) => {
        if (a.part !== undefined) onProgress?.(a.part)
        return !!a.done
      }
    )
    await rename(part, file)
    return { path: file, duration, lost: done.lost ?? 0 }
  } finally {
    making = false
    if (part) await rm(part, { force: true }).catch(() => undefined)
    if (part) quit() // память видеокарты нужна просмотру и экспорту
  }
}

function cancel(): void {
  stopped = true
  quit()
}

export const novaCutout = { ready, pick, make, cancel, release: () => void (making || quit()) }
export type NovaCutoutApi = typeof novaCutout
