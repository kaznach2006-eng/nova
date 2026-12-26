// Акцент на слое: пока он в кадре, всё под ним размывается и темнеет; карточка влетает с пружиной.
import { cubicBezierEase } from './anim'
import type { FocusMode, Layer } from './document'

const FOCUS_SEC = 0.3 // за сколько фон уходит из фокуса и возвращается
const IN_SEC = 0.36
const OUT_SEC = 0.16
const smooth = (f: number): number => {
  const x = Math.max(0, Math.min(1, f))
  return x * x * (3 - 2 * x)
}

// Насколько фон сейчас не в фокусе, 0..1. Слой, который стоит с первой секунды или до последней,
// на этом краю не разгоняется: иначе в неподвижной картинке эффекта не было бы видно.
export function focusWeight(l: Layer, time: number, duration: number): number {
  const from = l.inPoint ?? 0
  const to = l.outPoint ?? duration
  if (!l.focus || l.visible === false || time < from || time > to) return 0
  const ramp = Math.min(FOCUS_SEC, (to - from) / 2) || 1e-6
  const a = from > 0 ? smooth((time - from) / ramp) : 1
  const b = to < duration - 1e-3 ? smooth((to - time) / ramp) : 1
  return Math.min(a, b)
}

export function drawFocus(
  ctx: CanvasRenderingContext2D,
  tmp: CanvasRenderingContext2D, // пустой холст размером с кадр
  mode: FocusMode,
  weight: number
): void {
  const { width: w, height: h } = ctx.canvas
  const dim = mode === 'blur' ? 1 : 1 - 0.4 * weight
  const r = mode === 'dim' ? 0 : weight * Math.min(w, h) * 0.014
  tmp.drawImage(ctx.canvas, 0, 0)
  ctx.save()
  ctx.globalCompositeOperation = 'source-atop'
  // сначала резкая копия нужной яркости: размытие у краёв кадра полупрозрачно, под ним не должно быть светлой каймы
  if (dim < 1) {
    ctx.filter = `brightness(${dim.toFixed(4)})`
    ctx.drawImage(tmp.canvas, 0, 0)
  }
  if (r > 0.2) {
    ctx.filter = `blur(${r.toFixed(2)}px) brightness(${dim.toFixed(4)})`
    ctx.drawImage(tmp.canvas, 0, 0)
  }
  ctx.restore()
}

// Влёт карточки: пружинит до своего размера и доворачивается, уходит быстро
export function enterLayer(l: Layer, time: number, duration: number): Layer {
  if (l.enter !== 'pop') return l
  const from = l.inPoint ?? 0
  const to = l.outPoint ?? duration
  let { scale, rotation, opacity } = l
  const age = time - from
  if (from > 0 && age < IN_SEC) {
    const f = cubicBezierEase(0.34, 1.56, 0.64, 1, Math.max(0, age) / IN_SEC)
    scale *= 0.55 + 0.45 * f
    rotation *= 1 + 2.5 * (1 - f)
    opacity *= Math.min(1, Math.max(0, age) / 0.1)
  }
  const left = to - time
  if (to < duration - 1e-3 && left < OUT_SEC) {
    const f = Math.max(0, left) / OUT_SEC
    scale *= 0.88 + 0.12 * f
    opacity *= f
  }
  return { ...l, scale, rotation, opacity }
}
