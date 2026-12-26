// Обрезка краёв кадра (как Crop в CapCut и Premiere): с каждой стороны срезается доля картинки.
// Слой остаётся тем же: центр и масштаб не двигаются, просто часть картинки не рисуется.
import type { Crop } from './document'

export const CROP_MAX = 0.45 // с одной стороны — не больше 45%
const KEEP = 0.1 // от картинки остаётся хотя бы 10% по ширине и по высоте

// Привести к допустимому виду: доли 0..0.45, вместе не больше 90%; ничего не срезано — undefined
export function cleanCrop(c: Partial<Crop> | undefined | null): Crop | undefined {
  if (!c) return undefined
  const v = (n: unknown): number => {
    const x = Number(n)
    return Number.isFinite(x) ? Math.min(CROP_MAX, Math.max(0, Math.round(x * 1000) / 1000)) : 0
  }
  let [l, t, r, b] = [v(c.l), v(c.t), v(c.r), v(c.b)]
  // перебор — урезаем обе стороны поровну
  const fix = (a: number, z: number): [number, number] => {
    const over = a + z - (1 - KEEP)
    return over > 0 ? [Math.max(0, a - over / 2), Math.max(0, z - over / 2)] : [a, z]
  }
  ;[l, r] = fix(l, r)
  ;[t, b] = fix(t, b)
  return l || t || r || b ? { l, t, r, b } : undefined
}

export function cropActive(c: Crop | undefined): c is Crop {
  return !!c && (c.l > 0 || c.t > 0 || c.r > 0 || c.b > 0)
}

// Видимый прямоугольник в локальных координатах слоя (центр картинки — 0,0; до масштаба)
export function cropBox(w: number, h: number, c: Crop | undefined): { x: number; y: number; w: number; h: number } {
  if (!cropActive(c)) return { x: -w / 2, y: -h / 2, w, h }
  return { x: -w / 2 + c.l * w, y: -h / 2 + c.t * h, w: w * (1 - c.l - c.r), h: h * (1 - c.t - c.b) }
}
