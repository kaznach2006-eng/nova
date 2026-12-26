// Сведения о файле до того, как он станет клипом: размер кадра и длительность.
import type { NovaDocument } from './document'
import { mediaPath } from '../../../shared/media'

export interface MediaInfo {
  width: number
  height: number
  duration: number // 0 — неизвестна (картинка или потоковый webm без длительности)
}

export function probeMedia(src: string, kind: 'video' | 'image' | 'audio'): Promise<MediaInfo> {
  return new Promise((resolve) => {
    const none: MediaInfo = { width: 0, height: 0, duration: 0 }
    if (kind === 'image') {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve({ width: img.width, height: img.height, duration: 0 })
      img.onerror = () => resolve(none)
      img.src = src
      return
    }
    const v = document.createElement('video')
    v.crossOrigin = 'anonymous'
    v.preload = 'metadata'
    v.onloadedmetadata = () =>
      resolve({
        width: v.videoWidth,
        height: v.videoHeight,
        duration: Number.isFinite(v.duration) ? v.duration : 0
      })
    v.onerror = () => resolve(none)
    v.src = src
  })
}

// Маленький кадр исходника для ленты монтажа (один на файл, считается один раз)
const posters = new Map<string, Promise<string | null>>()
export function posterOf(src: string, kind: 'video' | 'image'): Promise<string | null> {
  let p = posters.get(src)
  if (!p) {
    p = makePoster(src, kind).catch(() => null)
    posters.set(src, p)
  }
  return p
}

async function makePoster(src: string, kind: 'video' | 'image'): Promise<string | null> {
  const media: HTMLImageElement | HTMLVideoElement = document.createElement(kind === 'image' ? 'img' : 'video')
  media.crossOrigin = 'anonymous'
  await new Promise<void>((resolve, reject) => {
    media.onerror = () => reject(new Error('не читается'))
    if (media instanceof HTMLVideoElement) {
      // чуть отступаем от начала: первый кадр записи часто чёрный
      media.onloadeddata = () => {
        media.onseeked = () => resolve()
        media.currentTime = Number.isFinite(media.duration) ? Math.min(0.5, media.duration / 2) : 0.1
      }
      media.preload = 'auto'
      media.muted = true
    } else {
      media.onload = () => resolve()
    }
    media.src = src
  })
  const [w, h] =
    media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : [media.naturalWidth, media.naturalHeight]
  if (!w || !h) return null
  const c = document.createElement('canvas')
  c.height = 64
  c.width = Math.max(1, Math.round((64 * w) / h))
  c.getContext('2d')?.drawImage(media, 0, 0, c.width, c.height)
  if (media instanceof HTMLVideoElement) media.removeAttribute('src')
  return c.toDataURL('image/jpeg', 0.75)
}

// Масштаб, при котором кадр целиком вписан в документ
export function fitScale(doc: NovaDocument, info: MediaInfo): number {
  if (!info.width || !info.height) return 1
  return +Math.min(doc.width / info.width, doc.height / info.height).toFixed(4)
}

// ---------- Лента кадров на клипе монтажа (как в CapCut) ----------
// На файл считается один раз: кадры через равные промежутки по всей длине исходника. Сначала редкие
// (видна вся запись сразу), потом промежутки заполняются. Файлы считаются по очереди, чтобы не мешать просмотру.
export interface Strip {
  duration: number
  frames: (HTMLCanvasElement | null)[] // кадр i — момент (i + 0.5) * duration / frames.length
  listen: (fn: () => void) => () => void
}

const STRIP_H = 72 // высота кадра в ленте, px (с запасом на высокую дорожку и экран с масштабом)
const strips = new Map<string, Strip>()
let stripQueue: Promise<void> = Promise.resolve()

export function stripOf(src: string): Strip {
  let s = strips.get(src)
  if (s) return s
  const fns = new Set<() => void>()
  const strip: Strip = { duration: 0, frames: [], listen: (fn) => (fns.add(fn), () => void fns.delete(fn)) }
  strips.set(src, strip)
  stripQueue = stripQueue.then(() => fillStrip(src, strip, () => fns.forEach((f) => f())).catch(() => undefined))
  return strip
}

async function fillStrip(src: string, strip: Strip, changed: () => void): Promise<void> {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.preload = 'auto'
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve()
    v.onerror = () => reject(new Error('не читается'))
    v.src = src
  })
  const dur = Number.isFinite(v.duration) ? v.duration : 0
  if (!dur || !v.videoWidth) return
  // примерно кадр на секунду, но не меньше 8 и не больше 150 на файл
  const n = Math.max(8, Math.min(150, Math.round(dur)))
  strip.duration = dur
  strip.frames = new Array(n).fill(null)
  const w = Math.max(1, Math.round((STRIP_H * v.videoWidth) / v.videoHeight))
  // порядок: каждый 8-й, потом середины между ними и т. д.
  const order: number[] = []
  for (const step of [8, 4, 2, 1]) for (let i = 0; i < n; i += step) if (!order.includes(i)) order.push(i)
  let last = 0
  for (const i of order) {
    await new Promise<void>((resolve) => {
      v.onseeked = () => resolve()
      v.currentTime = Math.min(dur - 0.05, ((i + 0.5) * dur) / n)
    })
    const c = document.createElement('canvas')
    c.width = w
    c.height = STRIP_H
    c.getContext('2d')?.drawImage(v, 0, 0, w, STRIP_H)
    strip.frames[i] = c
    // окно перерисовываем не чаще 6 раз в секунду
    if (performance.now() - last > 160) {
      last = performance.now()
      changed()
    }
  }
  changed()
  v.removeAttribute('src')
  v.load()
}

// Частота кадров записи: шаг «на кадр» идёт по её кадрам. Узнаём один раз на файл, в фоне;
// пока не узнали (или это не файл с диска) — null.
const rates = new Map<string, number | null>()
export function fpsOf(src: string): number | null {
  if (rates.has(src)) return rates.get(src) ?? null
  rates.set(src, null)
  const path = mediaPath(src)
  const files = window.novaFiles
  if (path && files) void files.frameRate(path).then((fps) => rates.set(src, fps > 0 ? fps : null))
  return null
}
