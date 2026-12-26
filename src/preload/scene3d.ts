// Объёмные сцены: Blender без окна считает кадры (tools/blender/render.py), ffmpeg собирает из них ролик.
// Рендер долгий, поэтому готовые кадры лежат на диске: после отмены или сбоя он продолжается с того же места.
import { ipcRenderer } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync, readdirSync } from 'fs'
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { FFMPEG } from './ffmpeg'

const SCRIPT = join(__dirname, '../../tools/blender/render.py')
const LINE_FONT = join(__dirname, '../../src/renderer/src/fonts/Oswald.ttf')
const FONTS = { heavy: 'ariblk.ttf', narrow: 'impact.ttf', modern: 'seguibl.ttf' }

export interface Scene3dJob {
  scene: string
  title: string
  rev?: number // правка сцены: прежние готовые ролики больше не подходят
  lines: string[] // подписи по порядку, смысл каждой знает сцена
  font: keyof typeof FONTS
  seconds: number
  width: number
  height: number
  fps: number
  samples: number
}

export interface Scene3dProgress {
  stage: 'build' | 'wait' | 'render' | 'encode' // wait — запущена игра, рендер ждёт
  done: number
  total: number
  left?: number // секунд до конца по темпу последних кадров
}

// track — подряд секунда, x и y ступней, рост персонажа в долях кадра (y сверху): куда его ставить
export interface Scene3dMade {
  path: string
  track?: number[]
}

let running: { proc: ChildProcess | null; stopped: boolean } | null = null

// Самая новая версия из Program Files; null — Blender не установлен
function find(): string | null {
  const root = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Blender Foundation')
  if (!existsSync(root)) return null
  const list = readdirSync(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return list.map((d) => join(root, d, 'blender.exe')).find((p) => existsSync(p)) ?? null
}

function run(job: NonNullable<typeof running>, exe: string, args: string[], onLine: (line: string) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const p = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf8' } })
    job.proc = p
    let rest = ''
    let log = ''
    p.stdout.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split(/\r?\n/)
      rest = lines.pop() ?? ''
      lines.forEach(onLine)
    })
    p.stderr.setEncoding('utf8').on('data', (d: string) => (log = (log + d).slice(-2000)))
    p.on('error', (e) => resolve(e.message))
    p.on('close', (code) => resolve(code === 0 ? null : log.trim().split('\n').pop() || `код ${code}`))
  })
}

// Возвращает путь к готовому ролику; такой же уже посчитанный отдаёт сразу. null — отменили.
async function render(o: Scene3dJob, onProgress?: (p: Scene3dProgress) => void): Promise<Scene3dMade | null> {
  if (running) throw new Error('3D-сцена уже считается, дождись её')
  const blender = find()
  if (!blender) throw new Error('Blender не найден')
  if (!/^[a-z]+$/.test(o.scene) || !existsSync(join(SCRIPT, '..', `${o.scene}.py`))) throw new Error(`нет сцены ${o.scene}`)
  const job = (running = { proc: null as ChildProcess | null, stopped: false })
  try {
    const total = Math.round(o.seconds * o.fps)
    const id = createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16)
    const home = join((await ipcRenderer.invoke('nova:user-data')) as string, 'scenes3d')
    const file = join(home, `${id}.mp4`)
    const trackFile = join(home, `${id}.json`)
    const done3d = async (): Promise<Scene3dMade> => ({ path: file, track: existsSync(trackFile) ? (JSON.parse(await readFile(trackFile, 'utf8')) as number[][]).flat() : undefined })
    if (existsSync(file)) return await done3d()
    // двор из игры большой и лежит у пользователя рядом со звуками, а не в программе
    const blend = join((await ipcRenderer.invoke('nova:library-root')) as string, '3D', `${o.scene}.blend`)
    if (o.scene === 'street' && !existsSync(blend)) throw new Error(`нет файла ${blend}`)
    const out = join(home, id)
    await mkdir(out, { recursive: true })
    const task = join(out, 'job.json')
    await writeFile(task, JSON.stringify({ ...o, font: join(process.env.windir ?? 'C:/Windows', 'Fonts', FONTS[o.font]), line_font: LINE_FONT, blend, out }))

    onProgress?.({ stage: 'build', done: 0, total })
    let trouble = ''
    let done = 0
    const pace: number[] = []
    const fail = await run(job, blender, ['-b', '--factory-startup', '-P', SCRIPT, '--', task], (line) => {
      const m = /^КАДР (\d+) из \d+ ([\d.]+) с/.exec(line)
      if (m) {
        done = Number(m[1])
        pace.push(Number(m[2]))
        if (pace.length > 20) pace.shift()
        const mean = pace.reduce((a, b) => a + b, 0) / pace.length
        onProgress?.({ stage: 'render', done, total, left: Math.round(mean * (total - done)) })
      } else if (line.startsWith('ЖДУ')) onProgress?.({ stage: 'wait', done, total })
      else if (/^\w*(Error|Exception):/.test(line)) trouble = line
    })
    if (job.stopped) return null
    if (fail !== null) throw new Error(`Blender: ${trouble || fail}`)

    onProgress?.({ stage: 'encode', done: total, total })
    const part = join(home, `${id}.part.mp4`)
    const bad = await run(
      job,
      FFMPEG,
      [
        '-hide_banner', '-v', 'error', '-y', '-framerate', String(o.fps), '-i', join(out, '%05d.png'), '-frames:v', String(total),
        '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p',
        // процессором: ролик короткий, выходит чище, а NVENC рядом с игрой не отвечает
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-threads', '6',
        '-g', String(Math.round(o.fps / 2)), '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', part
      ],
      () => undefined
    )
    if (job.stopped) return null
    if (bad !== null) throw new Error('ffmpeg: ' + bad)
    if (existsSync(join(out, 'track.json'))) await rename(join(out, 'track.json'), trackFile)
    await rename(part, file)
    await rm(out, { recursive: true, force: true }).catch(() => undefined) // кадры занимают гигабайты
    return await done3d()
  } finally {
    running = null
  }
}

function cancel(): void {
  if (!running) return
  running.stopped = true
  running.proc?.kill()
}

// окно закрыли — Blender не должен молча греть видеокарту дальше
window.addEventListener('beforeunload', cancel)

export const novaScene3d = { ready: () => !!find(), render, cancel }
export type NovaScene3dApi = typeof novaScene3d
