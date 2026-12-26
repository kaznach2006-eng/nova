// Громкость источника по времени — для рисунка волны на таймлайне. Считается один раз на файл.
import { mediaPath } from '../../../shared/media'
import { decodeWhole } from './sound'

export interface Peaks {
  data: Float32Array // максимум |сигнала| на каждом отрезке 1/RATE секунды
  duration: number
}

export const PEAK_RATE = 100 // отрезков в секунду
const SAMPLE_RATE = 16000 // для рисунка хватает, а память в три раза меньше, чем на 48 кГц

const keyOf = (src: string, track: number): string => (track ? `${track}:${src}` : src)
const cache = new Map<string, Promise<Peaks | null>>()
const done = new Map<string, Peaks>()

// Уже посчитанное — для тех, кому ждать нельзя (плейбек)
export const peaksNow = (src: string, track = 0): Peaks | undefined => done.get(keyOf(src, track))

let queue: Promise<unknown> = Promise.resolve() // декодируем по одному: длинные файлы занимают много памяти

export function peaksOf(src: string, track = 0): Promise<Peaks | null> {
  const key = keyOf(src, track)
  let p = cache.get(key)
  if (!p) {
    p = queue.then(() => compute(src, track)).catch(() => null) // нет звука или формат не читается
    queue = p
    cache.set(key, p)
    void p.then((r) => r && done.set(key, r))
  }
  return p
}

async function compute(src: string, track: number): Promise<Peaks | null> {
  const path = mediaPath(src)
  const read = path ? await window.novaFiles?.peaks(path, PEAK_RATE, track) : null
  if (read) return { data: new Float32Array(read.peaks), duration: read.duration }
  const buffer = await decodeWhole(src, SAMPLE_RATE)
  const step = SAMPLE_RATE / PEAK_RATE
  const data = new Float32Array(Math.ceil(buffer.length / step))
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const pcm = buffer.getChannelData(c)
    for (let i = 0; i < pcm.length; i++) {
      const v = Math.abs(pcm[i])
      const k = (i / step) | 0
      if (v > data[k]) data[k] = v
    }
  }
  return { data, duration: buffer.duration }
}
