// Контур плашки: прямоугольник, эллипс или свободный рисунок (SVG path). Линия умеет рисоваться
// постепенно — от trimStart до trimEnd, доли длины контура.
import type { Layer } from './document'

const paths = new Map<string, { path: Path2D; length: number }>()
function custom(d: string): { path: Path2D; length: number } {
  let have = paths.get(d)
  if (!have) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    el.setAttribute('d', d)
    let length = 0
    try {
      length = el.getTotalLength()
    } catch {
      length = 0 // путь с ошибкой: рисуем что есть, без прорисовки
    }
    have = { path: new Path2D(d), length }
    if (paths.size > 300) paths.clear()
    paths.set(d, have)
  }
  return have
}

function outline(l: Layer, w: number, h: number): { path: Path2D; length: number } {
  if (l.shape === 'path' && l.path) {
    // рисунок задан в своей рамке 0…w × 0…h, а слой стоит центром
    const { path, length } = custom(l.path)
    const moved = new Path2D()
    moved.addPath(path, new DOMMatrix().translate(-w / 2, -h / 2))
    return { path: moved, length }
  }
  const path = new Path2D()
  if (l.shape === 'ellipse') {
    // начинаем сверху: так кольцо и рисуют
    path.ellipse(0, 0, w / 2, h / 2, 0, -Math.PI / 2, Math.PI * 1.5)
    const [a, b] = [w / 2, h / 2]
    const k = ((a - b) / (a + b || 1)) ** 2
    return { path, length: Math.PI * (a + b) * (1 + (3 * k) / (10 + Math.sqrt(4 - 3 * k))) }
  }
  const r = Math.min(l.radius ?? 0, w / 2, h / 2)
  if (r > 0) path.roundRect(-w / 2, -h / 2, w, h, r)
  else path.rect(-w / 2, -h / 2, w, h)
  return { path, length: 2 * (w + h) - 8 * r + 2 * Math.PI * r }
}

export function drawShape(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number): void {
  const { path, length } = outline(l, w, h)
  let paint: string | CanvasGradient = l.color ?? '#888888'
  if (l.gradient) {
    const { from, to, angle } = l.gradient
    const rad = (angle * Math.PI) / 180
    const dx = Math.cos(rad)
    const dy = Math.sin(rad)
    const ext = (Math.abs(dx) * w + Math.abs(dy) * h) / 2 // проекция габарита на ось градиента
    paint = ctx.createLinearGradient(-dx * ext, -dy * ext, dx * ext, dy * ext)
    paint.addColorStop(0, from)
    paint.addColorStop(1, to)
  }
  if (!l.hollow) {
    ctx.fillStyle = paint
    ctx.fill(path)
  }
  const line = l.strokeWidth ?? 0
  if (line <= 0) return
  const from = Math.max(0, Math.min(1, l.trimStart ?? 0))
  const to = Math.max(0, Math.min(1, l.trimEnd ?? 1))
  if (to - from < 1e-4) return
  ctx.save()
  ctx.lineWidth = line
  ctx.lineJoin = 'round'
  ctx.strokeStyle = l.strokeColor ?? paint
  if ((from > 0 || to < 1) && length > 0) {
    ctx.lineCap = 'round'
    ctx.setLineDash([length * (to - from), length * 2])
    ctx.lineDashOffset = -length * from
  }
  ctx.stroke(path)
  ctx.restore()
}
