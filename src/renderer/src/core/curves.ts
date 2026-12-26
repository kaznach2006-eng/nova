// Движок цветокора: тоновые кривые -> 256-элементные LUT -> применение к пикселям.
import { ColorCurves, CurvePoints } from './document'

export const IDENTITY: CurvePoints = [
  [0, 0],
  [255, 255]
]

// Тождественная кривая (ничего не меняет): пусто, одна точка, или ровно углы [0,0]-[255,255].
function isIdentity(p?: CurvePoints): boolean {
  if (!p || p.length < 2) return true
  return (
    p.length === 2 && p[0][0] === 0 && p[0][1] === 0 && p[1][0] === 255 && p[1][1] === 255
  )
}

// Есть ли у цветокора хоть одна нетождественная кривая (иначе рендер идёт обычным путём).
export function curvesActive(c?: ColorCurves): boolean {
  if (!c) return false
  return !isIdentity(c.rgb) || !isIdentity(c.r) || !isIdentity(c.g) || !isIdentity(c.b)
}

// Монотонный кубический сплайн (Fritsch–Carlson): гладкая кривая БЕЗ перелётов за
// контрольные точки — ровно то, что ждут от тоновой кривой. Возвращает касательные.
function tangents(xs: number[], ys: number[]): number[] {
  const n = xs.length
  const d: number[] = [] // секущие наклоны
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]))
  const m: number[] = new Array(n)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
    } else {
      const a = m[i] / d[i]
      const b = m[i + 1] / d[i]
      const s = a * a + b * b
      if (s > 9) {
        const t = 3 / Math.sqrt(s)
        m[i] = t * a * d[i]
        m[i + 1] = t * b * d[i]
      }
    }
  }
  return m
}

// 256-элементный LUT из контрольных точек через монотонный кубический сплайн.
// Всегда возвращает массив (для тождества — 0..255). Отрисовка кривой использует его же.
export function curveLUT(points?: CurvePoints): Uint8ClampedArray {
  const out = new Uint8ClampedArray(256)
  const pts = points && points.length >= 2 ? [...points].sort((a, b) => a[0] - b[0]) : IDENTITY
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const m = tangents(xs, ys)
  let seg = 0
  for (let x = 0; x < 256; x++) {
    if (x <= xs[0]) {
      out[x] = Math.round(ys[0]) // левее первой точки держим её значение
      continue
    }
    if (x >= xs[xs.length - 1]) {
      out[x] = Math.round(ys[ys.length - 1]) // правее последней — её значение
      continue
    }
    while (seg < xs.length - 2 && x > xs[seg + 1]) seg++
    const h = xs[seg + 1] - xs[seg]
    const t = (x - xs[seg]) / h
    const t2 = t * t
    const t3 = t2 * t
    const h00 = 2 * t3 - 3 * t2 + 1
    const h10 = t3 - 2 * t2 + t
    const h01 = -2 * t3 + 3 * t2
    const h11 = t3 - t2
    const y = h00 * ys[seg] + h10 * h * m[seg] + h01 * ys[seg + 1] + h11 * h * m[seg + 1]
    out[x] = Math.round(y) // Uint8ClampedArray ограничит 0..255
  }
  return out
}

// LUT для применения: null = тождество (чтобы пропустить канал).
function lut(points?: CurvePoints): Uint8ClampedArray | null {
  if (isIdentity(points)) return null
  return curveLUT(points)
}

// Сводный LUT по каналу: сначала поканальный (r/g/b), затем мастер (rgb).
export function buildComposite(c: ColorCurves): {
  R: Uint8ClampedArray
  G: Uint8ClampedArray
  B: Uint8ClampedArray
} {
  const m = lut(c.rgb)
  const lr = lut(c.r)
  const lg = lut(c.g)
  const lb = lut(c.b)
  const comp = (ch: Uint8ClampedArray | null): Uint8ClampedArray => {
    const o = new Uint8ClampedArray(256)
    for (let x = 0; x < 256; x++) {
      let v = ch ? ch[x] : x
      if (m) v = m[v]
      o[x] = v
    }
    return o
  }
  return { R: comp(lr), G: comp(lg), B: comp(lb) }
}

// Применить цветокор к пиксельным данным ImageData (in-place). Альфа не трогается.
export function applyCurves(data: Uint8ClampedArray, c: ColorCurves): void {
  const { R, G, B } = buildComposite(c)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = R[data[i]]
    data[i + 1] = G[data[i + 1]]
    data[i + 2] = B[data[i + 2]]
  }
}
