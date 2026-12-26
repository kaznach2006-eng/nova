// Звуковые дорожки одного файла: запись экрана хранит игру, чат и микрофон отдельно.
import { mediaPath } from '../../../shared/media'

const QUIET = 0.01 // тише — на дорожке ничего не слышно
const LISTEN = 60 // сколько секунд отрезка проверяем

const cache = new Map<string, Promise<boolean[]>>()

// Для каждой дорожки — слышно ли что-нибудь на отрезке [from, from + length] секунд файла.
// Одна дорожка или файл без пути на диске — [true]: выбирать не из чего.
export function tracksOf(src: string, from: number, length: number): Promise<boolean[]> {
  const key = [from.toFixed(1), length.toFixed(1), src].join(':')
  let p = cache.get(key)
  if (!p) {
    p = listen(src, from, length).catch(() => [true])
    cache.set(key, p)
  }
  return p
}

async function listen(src: string, from: number, length: number): Promise<boolean[]> {
  const path = mediaPath(src)
  const api = window.novaFiles
  const n = path && api ? await api.audioTracks(path) : 1
  if (!path || !api || n < 2) return [true]
  return Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const pcm = await api.audio(path, Math.max(0, from), Math.min(LISTEN, length), 8000, 1, 1, i)
      return !!pcm && new Float32Array(pcm).some((v) => Math.abs(v) > QUIET)
    })
  )
}
