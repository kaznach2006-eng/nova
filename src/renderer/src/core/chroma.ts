// Хромакей: прозрачность по расстоянию цветности (Cb/Cr) до цвета фона — яркость не важна,
// поэтому тени на зелёном экране тоже уходят. Мягкий край и подавление отсвета.
import type { ChromaKey, Layer } from './document'

const hex = (c: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim())
  const n = m ? parseInt(m[1], 16) : 0x00ff00
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const cbcr = (r: number, g: number, b: number): [number, number] => [
  (-0.168736 * r - 0.331264 * g + 0.5 * b) / 255,
  (0.5 * r - 0.418688 * g - 0.081312 * b) / 255
]

export function applyKey(d: Uint8ClampedArray, key: ChromaKey): void {
  const [kr, kg, kb] = hex(key.color)
  const [kcb, kcr] = cbcr(kr, kg, kb)
  const lo = Math.max(0.005, key.tol * 0.5) // tol 0..1 → расстояние цветности 0..0,5
  const hi = lo + Math.max(0.002, key.soft * 0.3)
  // какой канал у фона главный: его и прижимаем в отсвете
  const main = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    const cb = (-0.168736 * r - 0.331264 * g + 0.5 * b) / 255
    const cr = (0.5 * r - 0.418688 * g - 0.081312 * b) / 255
    const dist = Math.hypot(cb - kcb, cr - kcr)
    if (dist <= lo) {
      d[i + 3] = 0
      continue
    }
    if (dist < hi) d[i + 3] = Math.round(d[i + 3] * ((dist - lo) / (hi - lo)))
    if (key.spill !== false) {
      // отсвет: главный канал фона не ярче среднего двух других
      const o = main === 1 ? (r + b) / 2 : main === 2 ? (r + g) / 2 : (g + b) / 2
      const ch = i + main
      if (d[ch] > o) d[ch] = o
    }
  }
}

// Цвет фона по краю кадра: среднее рамки шириной 4% (где обычно чистый зелёный экран)
export function edgeColor(src: CanvasImageSource, w: number, h: number): string {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = Math.max(1, Math.round((64 * h) / Math.max(1, w)))
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(src, 0, 0, c.width, c.height)
  const d = g.getImageData(0, 0, c.width, c.height).data
  const bw = Math.max(1, Math.round(c.width * 0.04))
  const bh = Math.max(1, Math.round(c.height * 0.04))
  let r = 0
  let gg = 0
  let b = 0
  let n = 0
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      if (x >= bw && x < c.width - bw && y >= bh && y < c.height - bh) continue
      const i = (y * c.width + x) * 4
      r += d[i]
      gg += d[i + 1]
      b += d[i + 2]
      n++
    }
  const h2 = (v: number): string => Math.round(v / n).toString(16).padStart(2, '0')
  return `#${h2(r)}${h2(gg)}${h2(b)}`
}

// Источник картинки слоя прямо сейчас (для «взять цвет по краю»)
export function layerSource(l: Layer): { src: CanvasImageSource; w: number; h: number } | null {
  if (l.kind === 'image' && l._img) return { src: l._img, w: l._img.naturalWidth, h: l._img.naturalHeight }
  if (l.kind === 'video' && l._canvas) return { src: l._canvas, w: l._canvas.width, h: l._canvas.height }
  if (l.kind === 'video' && l._video && l._video.readyState >= 2) return { src: l._video, w: l._video.videoWidth, h: l._video.videoHeight }
  return null
}

export const DEFAULT_KEY: Omit<ChromaKey, 'color'> = { tol: 0.25, soft: 0.25, spill: true }
