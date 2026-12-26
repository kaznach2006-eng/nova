// Экспорт через ffmpeg, установленный на компьютере: кадры (NV12) идут в его stdin, файл сразу
// пишется на диск. Нужен ради аппаратного NVENC — встроенный кодер Chromium ограничен 4K и 30 к/с
// на видеокарте. ffmpeg живёт в этом же процессе-родителе: закрыли окно — труба закрылась, он вышел.
import { ipcRenderer } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { access, rename, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { FFMPEG } from './ffmpeg'

export interface NativeCaps {
  h264: string | null // имя рабочего кодера ffmpeg
  hevc: string | null
}

export interface NativeJob {
  width: number
  height: number
  fps: number
  bitrate: number
  codec: 'h264' | 'hevc'
  audio?: { pcm: ArrayBuffer; sampleRate: number; channels: number } // f32le, каналы вперемешку
}

const PATIENCE = 8000 // пока видеокарту целиком занимает игра, NVENC не отвечает минутами
let starved = false // кодер не ответил вовремя: карта занята, в следующий раз проверим снова

// patience: сколько ждать ответа. Проба кодера — секунды; перевод в GIF ждём сколько нужно (0 — без предела)
function run(args: string[], patience = PATIENCE): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, args, { windowsHide: true, stdio: 'ignore' })
    const timer = patience
      ? setTimeout(() => {
          starved = true
          p.kill()
          resolve(false)
        }, patience)
      : undefined
    const end = (ok: boolean): void => {
      clearTimeout(timer)
      resolve(ok)
    }
    p.on('error', () => end(false))
    p.on('exit', (code) => end(code === 0))
  })
}

// Кодер из списка ffmpeg может не работать (нет карты, старый драйвер) — поэтому пробуем кодировать
const works = (enc: string): Promise<boolean> =>
  run(['-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x240:r=30', '-frames:v', '2', '-pix_fmt', 'yuv420p', '-c:v', enc, '-f', 'null', '-'])

async function firstWorking(list: string[]): Promise<string | null> {
  for (const e of list) if (await works(e)) return e
  return null
}

let caps: Promise<NativeCaps> | null = null
function probe(): Promise<NativeCaps> {
  caps ??= Promise.all([firstWorking(['h264_nvenc', 'libx264']), firstWorking(['hevc_nvenc', 'libx265'])]).then(([h264, hevc]) => {
    if (starved) caps = null
    starved = false
    return { h264, hevc }
  })
  return caps
}

let target: string | null = null // файл, который выбрал пользователь; окну приложения путь не отдаём
let job: {
  proc: ChildProcess
  part: string
  pcm: string | null
  log: string
  exited: Promise<number | null>
  dead: boolean
} | null = null

let gifFps = 0 // не 0 — после записи MP4 перевести в GIF с такой частотой кадров

async function pickFile(name: string, gif?: { fps: number }): Promise<string | null> {
  gifFps = gif ? gif.fps : 0
  target = (await ipcRenderer.invoke('nova:save-path', name)) as string | null
  return target ? basename(target) : null
}

// Пакетный экспорт: человек один раз выбирает папку, дальше файлы кладём туда сами
let folder: string | null = null
async function pickFolder(): Promise<string | null> {
  folder = (await ipcRenderer.invoke('nova:save-dir')) as string | null
  return folder ? basename(folder) : null
}
const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false)
// Следующий файл в выбранной папке. Имя чистим от запретных знаков; занятое не перезаписываем — «(2)», «(3)»…
async function useInFolder(name: string): Promise<string> {
  if (!folder) throw new Error('не выбрана папка')
  const stem = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80) || 'Сцена'
  let file = join(folder, stem + '.mp4')
  for (let i = 2; await exists(file); i++) file = join(folder, `${stem} (${i}).mp4`)
  gifFps = 0
  target = file
  return basename(file)
}

function encoderArgs(enc: string, o: NativeJob): string[] {
  const rate = ['-b:v', String(o.bitrate), '-maxrate', String(Math.round(o.bitrate * 1.5)), '-bufsize', String(o.bitrate * 2)]
  const gop = ['-g', String(o.fps)]
  if (enc.endsWith('_nvenc')) {
    const heavy = o.width * o.height * o.fps > 3840 * 2160 * 60
    return [
      '-c:v', enc, '-preset', heavy ? 'p4' : 'p6', '-tune', 'hq', '-rc', 'vbr', ...rate, ...gop,
      '-profile:v', enc.startsWith('hevc') ? 'main' : 'high',
      '-spatial-aq', '1', '-temporal-aq', '1', '-rc-lookahead', heavy ? '8' : '24', '-bf', '2',
      ...(enc.startsWith('hevc') ? ['-tier', 'high'] : [])
    ]
  }
  return ['-c:v', enc, '-preset', 'medium', ...rate, ...gop]
}

async function start(o: NativeJob): Promise<void> {
  if (!target) throw new Error('не выбран файл для сохранения')
  if (job) throw new Error('экспорт уже идёт')
  const enc = (await probe())[o.codec]
  if (!enc) throw new Error('ffmpeg не умеет кодировать ' + o.codec)
  const part = target.replace(/\.mp4$/i, '') + '.part.mp4' // готовый файл не трогаем, пока не дописан новый
  let pcm: string | null = null
  const input = ['-f', 'rawvideo', '-pix_fmt', 'nv12', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0']
  if (o.audio) {
    pcm = join(tmpdir(), `nova-audio-${process.pid}-${Date.now()}.pcm`)
    await writeFile(pcm, Buffer.from(o.audio.pcm))
    input.push('-f', 'f32le', '-ar', String(o.audio.sampleRate), '-ac', String(o.audio.channels), '-i', pcm)
  }
  const args = [
    '-hide_banner', '-v', 'error', '-y', ...input,
    '-map', '0:v', ...(pcm ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '256k'] : []),
    // кадры уже в BT.709 (core/yuv.ts) — только помечаем их
    '-vf', 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...encoderArgs(enc, o),
    ...(o.codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
    '-movflags', '+faststart', part
  ]
  const proc = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
  const j = {
    proc,
    part,
    pcm,
    log: '',
    dead: false,
    exited: new Promise<number | null>((resolve) => {
      proc.on('error', (e) => {
        j.log += e.message
        j.dead = true
        resolve(-1)
      })
      proc.on('exit', (code) => {
        j.dead = true
        resolve(code)
      })
    })
  }
  proc.stderr?.on('data', (d: Buffer) => {
    j.log = (j.log + d.toString()).slice(-2000)
  })
  proc.stdin?.on('error', () => undefined) // обрыв трубы: причину скажут код выхода и stderr
  job = j
}

const fail = (log: string): Error => new Error('ffmpeg: ' + (log.trim().split('\n').slice(-2).join(' ') || 'кодер остановился'))

// Отдать кадр. Промис ждёт, пока ffmpeg разберёт очередь, — так память не растёт.
async function write(frame: Uint8Array): Promise<void> {
  const j = job
  if (!j || !j.proc.stdin) throw new Error('экспорт не начат')
  if (j.dead) throw fail(j.log)
  const pipe = j.proc.stdin
  pipe.write(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength))
  if (pipe.writableLength <= frame.byteLength * 2) return
  await Promise.race([new Promise<void>((r) => pipe.once('drain', r)), j.exited])
  if (j.dead) throw fail(j.log)
}

async function cleanup(j: NonNullable<typeof job>): Promise<void> {
  if (j.pcm) await rm(j.pcm, { force: true })
  if (job === j) job = null
}

async function finish(): Promise<number> {
  const j = job
  if (!j || !target) throw new Error('экспорт не начат')
  j.proc.stdin?.end()
  const code = await j.exited
  await cleanup(j)
  if (code !== 0) {
    await rm(j.part, { force: true })
    throw fail(j.log)
  }
  if (gifFps) {
    // GIF: своя палитра на ролик (по разнице кадров) и мягкий дизеринг — без полос на градиентах
    const tmp = target + '.part.gif'
    try {
      const ok = await run(['-v', 'error', '-y', '-i', j.part, '-vf', `fps=${gifFps},split[a][b];[a]palettegen=stats_mode=diff:max_colors=256[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`, '-loop', '0', tmp], 0)
      if (!ok) throw new Error('GIF не собрался')
      await rename(tmp, target)
    } finally {
      await rm(j.part, { force: true })
      await rm(tmp, { force: true })
    }
    return (await stat(target)).size
  }
  await rename(j.part, target)
  return (await stat(target)).size
}

async function abort(): Promise<void> {
  const j = job
  if (!j) return
  j.proc.kill()
  await j.exited
  await cleanup(j)
  await rm(j.part, { force: true })
}

export const nativeExport = { probe, pickFile, pickFolder, useInFolder, start, write, finish, abort }
export type NativeExportApi = typeof nativeExport
