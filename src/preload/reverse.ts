// Обратное проигрывание: отрезок файла переворачивается один раз и ложится рядом готовым файлом. <video> назад играть не
// умеет, а с перевёрнутым файлом просмотр, экспорт и звук работают как с обычным.
// Картинка идёт короткими пачками с конца к началу: фильтр reverse держит всю пачку в памяти.
import { ipcRenderer } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, rename, rm, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { FFMPEG, countTracks } from './ffmpeg'
import { nativeExport } from './nativeExport'

const PART_BYTES = 256e6 // столько несжатых кадров в одной пачке
const FFPROBE = FFMPEG.includes('/') ? join(dirname(FFMPEG), 'ffprobe.exe') : 'ffprobe'

export interface Picture {
  width: number
  height: number
  fps: number
  tags: string[]
  color: [string, string] // матрица и диапазон, как их понимать: без пометок HD считается BT.709
}

export interface ReverseJob {
  path: string
  from: number // отрезок исходника, секунды
  to: number
  width: number // 0 — только звук
  height: number
}

let running: { procs: Set<ChildProcess>; stopped: boolean } | null = null

export async function picture(o: Pick<ReverseJob, 'path' | 'width' | 'height'>, what = 'задом наперёд'): Promise<Picture> {
  const json = await new Promise<string>((resolve) => {
    const p = spawn(
      FFPROBE,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,color_range,color_space,color_transfer,color_primaries', '-of', 'json', o.path],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    )
    let out = ''
    p.on('error', () => resolve('{}'))
    p.stdout.on('data', (b: Buffer) => (out += b))
    p.on('close', () => resolve(out))
  })
  const s = (JSON.parse(json || '{}').streams?.[0] ?? {}) as Record<string, string>
  if (['smpte2084', 'arib-std-b67'].includes(s.color_transfer)) throw new Error('HDR-видео ' + what + ' Nova пока не умеет')
  const [a, b] = (s.r_frame_rate ?? '').split('/').map(Number)
  const fps = a / (b || 1)
  const tag = (flag: string, v: string | undefined): string[] => (v && v !== 'unknown' ? [flag, v] : [])
  return {
    width: o.width - (o.width % 2),
    height: o.height - (o.height % 2),
    fps: fps >= 10 && fps <= 130 ? Math.round(fps * 1000) / 1000 : 60,
    color: [s.color_space === 'smpte170m' || s.color_space === 'bt470bg' ? 'bt601' : s.color_space?.startsWith('bt2020') ? 'bt2020' : 'bt709', s.color_range === 'pc' ? 'pc' : 'tv'],
    // пометки цвета те же, что у исходника: иначе перевёрнутый кусок отличался бы оттенком
    tags: [...tag('-color_range', s.color_range), ...tag('-colorspace', s.color_space), ...tag('-color_trc', s.color_transfer), ...tag('-color_primaries', s.color_primaries)]
  }
}

// Перевернуть отрезок. Возвращает путь к файлу и его длину; уже готовый не делается заново.
async function make(o: ReverseJob, onProgress?: (part: number) => void): Promise<{ path: string; duration: number }> {
  if (running) throw new Error('один клип уже переворачивается, дождись его')
  const job = (running = { procs: new Set<ChildProcess>(), stopped: false })
  let part = ''
  try {
    const video = o.width > 0
    const p = video ? await picture(o) : null
    const total = p ? Math.max(1, Math.round((o.to - o.from) * p.fps)) : 0
    const duration = p ? total / p.fps : o.to - o.from
    const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'reverse')
    await mkdir(dir, { recursive: true })
    const { mtimeMs, size } = await stat(o.path)
    const id = createHash('sha1').update([o.path.toLowerCase(), mtimeMs, size, o.from.toFixed(3), o.to.toFixed(3), video].join('|')).digest('hex').slice(0, 16)
    const file = join(dir, `${id}.${video ? 'mp4' : 'm4a'}`)
    if (existsSync(file)) return { path: file, duration }
    part = join(dir, `${id}.part.${video ? 'mp4' : 'm4a'}`)

    const tracks = await countTracks(o.path)
    const sound = video ? 1 : 0
    // звук начинается позже картинки — впереди тишина, короче её — тишина в хвосте; и только потом разворот
    const filters = Array.from({ length: tracks }, (_, i) => `[${sound}:a:${i}]aresample=async=1:first_pts=0,apad,atrim=0:${duration.toFixed(6)},areverse[a${i}]`)
    const enc = video ? (await nativeExport.probe()).h264 : null
    if (video && !enc) throw new Error('ffmpeg не умеет кодировать H.264')
    const args = [
      '-hide_banner', '-v', 'error', '-y',
      ...(p ? ['-f', 'rawvideo', '-pix_fmt', 'nv12', '-s', `${p.width}x${p.height}`, '-r', String(p.fps), '-i', 'pipe:0'] : []),
      ...(tracks ? ['-ss', o.from.toFixed(6), '-t', duration.toFixed(6), '-i', o.path, '-filter_complex', filters.join(';')] : []),
      ...(p ? ['-map', '0:v'] : []),
      ...filters.flatMap((_, i) => ['-map', `[a${i}]`]),
      ...(p
        ? ['-c:v', enc as string, ...(enc === 'h264_nvenc' ? ['-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', '17', '-b:v', '0'] : ['-preset', 'fast', '-crf', '16']), '-pix_fmt', 'yuv420p', '-g', String(Math.round(p.fps / 2)), ...p.tags]
        : []),
      '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', part
    ]
    const out = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    job.procs.add(out)
    let log = ''
    let dead = false
    out.stderr.on('data', (d: Buffer) => (log = (log + d).slice(-1500)))
    out.stdin.on('error', () => undefined)
    const exited = new Promise<number | null>((resolve) => {
      out.on('error', (e) => {
        log += e.message
        dead = true
        resolve(-1)
      })
      out.on('close', (code) => {
        dead = true
        resolve(code)
      })
    })
    if (p) {
      const step = Math.max(4, Math.floor(PART_BYTES / (p.width * p.height * 1.5)))
      for (let end = total; end > 0 && !dead && !job.stopped; end -= step) {
        const start = Math.max(0, end - step)
        await pump(job, o.path, o.from + start / p.fps, end - start, p, out, exited, () => dead)
        onProgress?.((total - start) / total)
      }
    }
    out.stdin.end()
    const code = await exited
    if (job.stopped) throw new Error('отменено')
    if (code !== 0) throw new Error('ffmpeg: ' + (log.trim().split('\n').slice(-2).join(' ') || 'не смог перевернуть файл'))
    await rename(part, file)
    return { path: file, duration }
  } finally {
    for (const c of job.procs) c.kill()
    if (part) await rm(part, { force: true }).catch(() => undefined)
    running = null
  }
}

// Одна пачка: count кадров с секунды from, последний — первым
async function pump(
  job: NonNullable<typeof running>,
  path: string,
  from: number,
  count: number,
  p: Picture,
  out: ChildProcess,
  exited: Promise<unknown>,
  dead: () => boolean
): Promise<void> {
  // кадр, который уже на экране в секунду from, появился до неё — поэтому читаем чуть раньше
  const seek = Math.max(0, from - 0.5)
  const filter =
    `setpts=PTS-${(from - seek).toFixed(6)}/TB,fps=${p.fps}:round=up:start_time=0,` +
    `tpad=stop_mode=clone:stop=${count},trim=end_frame=${count},scale=${p.width}:${p.height}:flags=bicubic,format=nv12,reverse`
  const src = spawn(
    FFMPEG,
    ['-v', 'error', '-hwaccel', 'auto', '-ss', seek.toFixed(6), '-t', (from - seek + count / p.fps + 0.2).toFixed(6), '-i', path, '-map', '0:v:0', '-vf', filter, '-f', 'rawvideo', 'pipe:1'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
  )
  job.procs.add(src)
  let bytes = 0
  try {
    for await (const chunk of src.stdout as AsyncIterable<Buffer>) {
      if (dead() || job.stopped) return
      bytes += chunk.length
      if (!out.stdin?.write(chunk)) await Promise.race([new Promise<void>((r) => out.stdin?.once('drain', r)), exited])
    }
  } finally {
    src.kill()
    job.procs.delete(src)
  }
  const want = p.width * p.height * 1.5 * count
  if (bytes !== want && !job.stopped && !dead()) throw new Error(`прочитано ${bytes} байт кадров вместо ${want}`)
}

function cancel(): void {
  if (!running) return
  running.stopped = true
  for (const c of running.procs) c.kill()
}

export const novaReverse = { make, cancel }
export type NovaReverseApi = typeof novaReverse
