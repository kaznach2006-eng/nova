// Кадры для сцены за титром: берём из самой записи, обрезаем игровой интерфейс по краям и проявляем тёмное.
import type { NovaDocument } from './document'
import { flattenMedia } from './scenes'

const COUNT = 7 // крупный и шесть вокруг
const KEEP = 0.68 // какая часть кадра остаётся: по краям карта, чат и подсказки

// Панель показывает сцены сразу с кадрами, клик берёт уже готовые: один набор на место титра и клипы дорожки
const ready = new Map<string, Promise<string[]>>()
export function shotsAt(doc: NovaDocument, time: number): Promise<string[]> {
  const clips = flattenMedia(doc).filter((v) => v.layer.kind === 'video' && !v.cut)
  const stills = doc.layers.filter((l) => l.kind === 'image')
  const key = [time.toFixed(2), ...clips.map((v) => `${v.key}:${v.layer.src?.slice(-60)}:${v.start}:${v.end}:${v.shift}:${v.rate}`), ...stills.map((l) => l.id)].join('|')
  let p = ready.get(key)
  if (!p) {
    if (ready.size > 5) ready.clear()
    ready.set(key, (p = grabShots(doc, time).catch(() => [])))
    // файл мог быть ещё занят: пустой набор не запоминаем, следующий раз попробуем снова
    void p.then((s) => !s.length && ready.delete(key))
  }
  return p
}

async function grabShots(doc: NovaDocument, time: number): Promise<string[]> {
  const media = flattenMedia(doc).filter((v) => v.layer.kind === 'video' && !v.cut && v.layer.src && v.end > v.start)
  const stills = doc.layers.filter((l) => l.kind === 'image' && l.src && l.visible !== false)
  const at = media.find((v) => v.layer.trackClip && time >= v.start && time < v.end) ?? media.find((v) => time >= v.start && time < v.end) ?? media[0]
  const jobs: { src: string; sec: number; video: boolean }[] = []
  if (at) {
    const sec = (v: typeof at, t: number): number => Math.max(0, (Math.min(t, v.end - 0.05) - v.shift) * v.rate)
    jobs.push({ src: at.layer.src as string, sec: sec(at, Math.max(time, at.start)), video: true })
    // остальные — равномерно по всей длине клипов
    const total = media.reduce((s, v) => s + v.end - v.start, 0)
    for (let i = 0; i < COUNT - 1; i++) {
      let rest = (total * (i + 0.5)) / (COUNT - 1)
      const v = media.find((m) => (rest -= m.end - m.start) <= 0) ?? media[media.length - 1]
      jobs.push({ src: v.layer.src as string, sec: sec(v, v.end + rest), video: true })
    }
  }
  for (const l of stills.slice(0, at ? 2 : COUNT)) jobs.splice(at ? 1 : jobs.length, 0, { src: l.src as string, sec: 0, video: false })
  const out: string[] = new Array(jobs.length).fill('')
  // у каждого файла один читатель: перематываем его по очереди
  const bySrc = new Map<string, number[]>()
  jobs.slice(0, COUNT).forEach((j, i) => bySrc.set(j.src, [...(bySrc.get(j.src) ?? []), i]))
  await Promise.all(
    [...bySrc].map(async ([src, list]) => {
      const el = await open(src, jobs[list[0]].video).catch(() => null)
      if (!el) return
      for (const i of list.sort((a, b) => jobs[a].sec - jobs[b].sec)) {
        if (el instanceof HTMLVideoElement) await seek(el, jobs[i].sec)
        out[i] = develop(el, i ? 560 : 1180)
      }
      if (el instanceof HTMLVideoElement) {
        el.removeAttribute('src')
        el.load()
      }
    })
  )
  return out.filter(Boolean)
}

function open(src: string, video: boolean): Promise<HTMLVideoElement | HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(video ? 'video' : 'img')
    el.crossOrigin = 'anonymous'
    el.onerror = () => reject(new Error('не читается'))
    if (el instanceof HTMLVideoElement) {
      el.muted = true
      el.preload = 'auto'
      el.onloadeddata = () => resolve(el)
    } else el.onload = () => resolve(el)
    el.src = src
  })
}
function seek(v: HTMLVideoElement, sec: number): Promise<void> {
  const to = Math.min(sec, Math.max(0, (v.duration || 0) - 0.05))
  if (Math.abs(v.currentTime - to) < 0.01) return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(late)
      v.onseeked = null
      resolve()
    }
    const late = setTimeout(done, 4000) // битый файл не должен повесить команду
    v.onseeked = done
    v.currentTime = to
  })
}

// Середина кадра с поднятой яркостью. Пустой (чёрный) кадр не берём
function develop(el: HTMLVideoElement | HTMLImageElement, long: number): string {
  const video = el instanceof HTMLVideoElement
  const [w, h] = video ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]
  if (!w || !h) return ''
  const keep = video ? KEEP : 1
  const k = Math.min(1, long / (Math.max(w, h) * keep))
  const c = document.createElement('canvas')
  c.width = Math.round(w * keep * k)
  c.height = Math.round(h * keep * k)
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  g.imageSmoothingQuality = 'high'
  g.drawImage(el, (w * (1 - keep)) / 2, (h * (1 - keep)) / 2, w * keep, h * keep, 0, 0, c.width, c.height)
  const img = g.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const hist = new Uint32Array(256)
  let n = 0
  for (let i = 0; i < d.length; i += 16, n++) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++
  const level = (part: number): number => {
    let sum = 0
    for (let v = 0; v < 256; v++) if ((sum += hist[v]) >= n * part) return v
    return 255
  }
  const [lo, mid, hi] = [level(0.01), level(0.5), level(0.985)]
  if (hi < 14) return ''
  // белое — к белому, середину — к середине, но не сильнее, чем выдержит сжатая запись
  const top = Math.max(hi, 110)
  const floor = Math.min(lo, 12)
  const half = Math.max(0.02, (mid - floor) / (top - floor))
  const gamma = Math.max(0.55, Math.min(1, Math.log(0.42) / Math.log(half)))
  const map = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) map[v] = 255 * Math.min(1, Math.max(0, (v - floor) / (top - floor))) ** gamma
  for (let i = 0; i < d.length; i += 4) {
    d[i] = map[d[i]]
    d[i + 1] = map[d[i + 1]]
    d[i + 2] = map[d[i + 2]]
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.84)
}
