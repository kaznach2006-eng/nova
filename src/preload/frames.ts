// Кадры исходника подряд — для экспорта. <video> на каждый кадр заново перематывается от ключевого,
// а ffmpeg читает файл один раз и отдаёт ровно те кадры, что нужны, с частотой ролика.
import { spawn, ChildProcess } from 'child_process'
import { FFMPEG } from './ffmpeg'

const AHEAD = 3 // столько готовых кадров держим наперёд

interface Reader {
  proc: ChildProcess
  size: number
  ready: Buffer[]
  part: Buffer
  filled: number
  ended: boolean
  wake: (() => void) | null
}

const readers = new Map<number, Reader>()
let lastId = 0

// Первый кадр — тот, что виден в секунду from, дальше каждые 1/fps. Формат NV12, размер width×height.
// rate — скорость: столько секунд исходника проходит за секунду ролика.
// alpha — файл с вырезанным объектом: четыре плоскости I420A, прозрачность VP9 читает только libvpx.
function open(path: string, from: number, rate: number, fps: number, width: number, height: number, alpha = false): number {
  // начинаем чуть раньше: кадр, который уже на экране в момент from, появился до него
  const seek = Math.max(0, from - 0.5)
  const proc = spawn(
    FFMPEG,
    [
      '-v', 'error', ...(alpha ? ['-c:v', 'libvpx-vp9'] : ['-hwaccel', 'auto']), '-ss', seek.toFixed(6), '-i', path, '-map', '0:v:0',
      '-vf', `setpts=(PTS-${(from - seek).toFixed(6)}/TB)/${rate},fps=${fps}:round=up:start_time=0,scale=${width}:${height}:flags=bicubic,format=${alpha ? 'yuva420p' : 'nv12'}`,
      '-f', 'rawvideo', 'pipe:1'
    ],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
  )
  const size = width * height * (alpha ? 2.5 : 1.5)
  const r: Reader = { proc, size, ready: [], part: Buffer.allocUnsafe(size), filled: 0, ended: false, wake: null }
  const notify = (): void => {
    r.wake?.()
    r.wake = null
  }
  const end = (): void => {
    r.ended = true
    notify()
  }
  proc.on('error', end)
  proc.stdout?.on('data', (chunk: Buffer) => {
    for (let at = 0; at < chunk.length; ) {
      const n = chunk.copy(r.part, r.filled, at)
      at += n
      r.filled += n
      if (r.filled < size) continue
      r.ready.push(r.part)
      r.part = Buffer.allocUnsafe(size)
      r.filled = 0
      notify()
    }
    if (r.ready.length >= AHEAD) proc.stdout?.pause()
  })
  proc.on('close', end)
  readers.set(++lastId, r)
  return lastId
}

// Следующий кадр; null — исходник кончился или не читается
async function next(id: number): Promise<Uint8Array | null> {
  const r = readers.get(id)
  if (!r) return null
  while (!r.ready.length && !r.ended) await new Promise<void>((done) => (r.wake = done))
  const frame = r.ready.shift()
  if (r.ready.length < AHEAD) r.proc.stdout?.resume()
  return frame ? new Uint8Array(frame.buffer, frame.byteOffset, frame.length) : null
}

function close(id: number): void {
  const r = readers.get(id)
  if (!r) return
  readers.delete(id)
  r.proc.kill()
}

export const novaFrames = { open, next, close }
export type NovaFramesApi = typeof novaFrames
