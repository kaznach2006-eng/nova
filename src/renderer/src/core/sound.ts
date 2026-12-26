// Звук источника в виде PCM. Файл с диска читает ffmpeg — только нужный отрезок, поэтому часовая
// запись не разворачивается в памяти целиком. Без ffmpeg и для звука внутри проекта — сам Chromium.
import { mediaPath } from '../../../shared/media'

export interface SoundSlice {
  buffer: AudioBuffer
  offset: number // с какой секунды buffer начинается нужный отрезок
  rate: number // с какой скоростью его играть (ffmpeg ускоряет сам и без смены высоты)
}

// Отрезок [from, from + length] секунд источника; whole — уже раскодированные целиком файлы
export async function soundSlice(
  src: string,
  from: number,
  length: number,
  speed: number,
  rate: number,
  whole: Map<string, AudioBuffer | null>,
  track = 0 // звуковая дорожка файла; без ffmpeg доступна только первая
): Promise<SoundSlice | null> {
  const path = mediaPath(src)
  if (path && window.novaFiles) {
    const pcm = await window.novaFiles.audio(path, from, length, rate, 2, speed, track)
    if (pcm && pcm.byteLength >= 8) return { buffer: fromInterleaved(new Float32Array(pcm), rate), offset: 0, rate: 1 }
  }
  let buffer = whole.get(src)
  if (buffer === undefined) {
    buffer = await decodeWhole(src, rate).catch(() => null) // контейнер без звука
    whole.set(src, buffer)
  }
  return buffer ? { buffer, offset: from, rate: speed } : null
}

export async function decodeWhole(src: string, rate: number): Promise<AudioBuffer> {
  const bytes = await fetch(src).then((r) => r.arrayBuffer())
  return new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes)
}

function fromInterleaved(pcm: Float32Array, rate: number): AudioBuffer {
  const n = pcm.length >> 1
  const buffer = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: rate })
  const l = buffer.getChannelData(0)
  const r = buffer.getChannelData(1)
  for (let i = 0; i < n; i++) {
    l[i] = pcm[i * 2]
    r[i] = pcm[i * 2 + 1]
  }
  return buffer
}
