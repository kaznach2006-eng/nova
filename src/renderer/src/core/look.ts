// Киношная отделка всего кадра: виньетка, зерно плёнки и чёрные полосы.
// Рисуется поверх картинки, но под титрами и субтитрами: буквы остаются чистыми.

export interface Look {
  vignette?: number // 0..1 — насколько темнеют края
  grain?: number // 0..1 — сила зерна
  bars?: number // высота каждой чёрной полосы, доля высоты кадра (0..0.4)
  progress?: 'top' | 'bottom' // полоса прогресса ролика: заполняется от начала к концу (поверх всего, даже титров)
  progressColor?: string // цвет заполнения, #rrggbb
}
export const PROGRESS_COLOR = '#ffd400'
export const MAX_BARS = 0.4

export function cleanLook(l: Look): Look | undefined {
  const cut = (v: number | undefined, max: number): number | undefined =>
    v !== undefined && Number.isFinite(v) && v > 0 ? Math.min(max, v) : undefined
  const out: Look = { vignette: cut(l.vignette, 1), grain: cut(l.grain, 1), bars: cut(l.bars, MAX_BARS) }
  if (l.progress === 'top' || l.progress === 'bottom') {
    out.progress = l.progress
    if (typeof l.progressColor === 'string' && /^#[0-9a-f]{6}$/i.test(l.progressColor)) out.progressColor = l.progressColor
  }
  return out.vignette || out.grain || out.bars || out.progress ? out : undefined
}

const GRAIN_FPS = 24 // зерно живёт в ритме киноплёнки, на 60 кадрах иначе рябит
const TILE = 512
let tile: HTMLCanvasElement | null = null

// Плитка шума: светлые и тёмные точки с разной прозрачностью. Одна и та же при каждом запуске,
// чтобы предпросмотр и экспорт совпадали.
export function grainTile(): HTMLCanvasElement {
  if (tile) return tile
  const c = document.createElement('canvas')
  c.width = c.height = TILE
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const img = g.createImageData(TILE, TILE)
  let s = 0x2f6e2b1
  const rnd = (): number => {
    s = (Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5) | 0
    const t = s ^ (s + Math.imul(s ^ (s >>> 7), 61 | s))
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() + rnd() + rnd() - 1.5) / 1.5 // почти нормальное распределение, -1..1
    const v = n > 0 ? 255 : 0
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = Math.abs(n) * 110
  }
  g.putImageData(img, 0, 0)
  return (tile = c)
}

export function drawLook(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look, time: number): void {
  ctx.save()
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-atop' // прозрачный фон PNG остаётся прозрачным
  if (look.vignette) {
    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.scale(w / 2, h / 2)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2)
    // плавный спад: центр не тронут, к углам темнеет
    for (let i = 0; i <= 12; i++) {
      const r = i / 12
      const f = Math.max(0, (r - 0.38) / 0.62)
      g.addColorStop(r, `rgba(0,0,0,${(f * f * (3 - 2 * f) * look.vignette).toFixed(4)})`)
    }
    ctx.fillStyle = g
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  if (look.grain) {
    const k = Math.max(1, Math.min(w, h) / 1080) // в 4K зерно такой же величины, как в 1080
    const n = Math.floor(time * GRAIN_FPS + 1e-4)
    const hash = (a: number): number => {
      const x = Math.sin(n * a) * 43758.5453
      return x - Math.floor(x)
    }
    const p = ctx.createPattern(grainTile(), 'repeat') as CanvasPattern
    p.setTransform(new DOMMatrix([k, 0, 0, k, Math.round(hash(12.9898) * TILE) * k, Math.round(hash(78.233) * TILE) * k]))
    ctx.globalAlpha = look.grain
    ctx.fillStyle = p
    ctx.fillRect(0, 0, w, h)
  }
  if (look.bars) {
    const b = Math.round(h * look.bars)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, b)
    ctx.fillRect(0, h - b, w, b)
  }
  ctx.restore()
}

// Полоса прогресса: тонкая дорожка через весь кадр, заполнение = доля прошедшего ролика.
// Толщина ~0,7% высоты (13 px в 1080×1920), не тоньше 4 px — после сжатия площадкой ещё видна
export function drawProgress(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look, time: number, duration: number): void {
  if (!look.progress || duration <= 0) return
  const k = Math.max(0, Math.min(1, time / duration))
  const t = Math.max(4, Math.round(h * 0.007))
  const y = look.progress === 'top' ? 0 : h - t
  ctx.save()
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = 'rgba(255,255,255,0.22)'
  ctx.fillRect(0, y, w, t)
  ctx.fillStyle = look.progressColor ?? PROGRESS_COLOR
  ctx.fillRect(0, y, Math.round(w * k), t)
  ctx.restore()
}
