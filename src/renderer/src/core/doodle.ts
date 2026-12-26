// Пометки от руки поверх кадра: обвести, стрелка, подчеркнуть, крестик, галочка, лучики.
// Рука рисует их за draw секунд с начала слоя, штрих за штрихом. Мел крошится и дрожит
// (как сцена «Бумага»), маркер ложится ровной линией. Форма считается из размера слоя и seed,
// поэтому просмотр, перемотка и экспорт дают один и тот же кадр.
import { chalk, type Pt, type Stroke } from './chalk'
import type { Layer } from './document'

export type DoodleKind = 'circle' | 'arrow' | 'underline' | 'cross' | 'check' | 'rays' | 'frame' | 'light'
export type DoodleInk = 'chalk' | 'marker'
export interface Doodle {
  kind: DoodleKind
  ink?: DoodleInk // по умолчанию мел
  size?: number // толщина линии, 0.3..3 от обычной
  draw?: number // за сколько секунд рисуется, 0.1..3
  seed?: number // другой почерк той же формы
}
export const DOODLE_DEFAULT = { ink: 'chalk' as DoodleInk, size: 1, draw: 0.6, seed: 1 }
export const DOODLE_RANGE = { size: [0.3, 3], draw: [0.1, 3] } as const
export const DOODLE_COLOR = '#ffd23f'
export const LIGHT_COLOR = '#7cc8ff'
export const doodleColor = (k: DoodleKind): string => (k === 'light' ? LIGHT_COLOR : DOODLE_COLOR)

// box — ширина и высота пометки в долях меньшей стороны кадра
export const DOODLE_LOOK: Record<DoodleKind, { name: string; hint: string; box: [number, number] }> = {
  circle: { name: 'Обвести', hint: 'Кольцо от руки с заходом на начало', box: [0.5, 0.38] },
  arrow: { name: 'Стрелка', hint: 'Изогнутая стрелка, остриё справа вверху', box: [0.42, 0.28] },
  underline: { name: 'Подчеркнуть', hint: 'Черта под словом или предметом', box: [0.55, 0.09] },
  cross: { name: 'Крестик', hint: 'Зачеркнуть: два штриха накрест', box: [0.3, 0.3] },
  check: { name: 'Галочка', hint: 'Отметка «да»', box: [0.3, 0.24] },
  rays: { name: 'Лучики', hint: 'Короткие штрихи вокруг: «смотри сюда»', box: [0.5, 0.34] },
  frame: { name: 'Рамка', hint: 'Скруглённая рамка пунктиром вокруг подписи или предмета', box: [0.62, 0.3] },
  light: { name: 'Световая рамка', hint: 'По рамке бежит огонёк: показать кнопку или строку в меню', box: [0.5, 0.26] }
}

export function cleanDoodle(d: Doodle): Doodle {
  const out: Doodle = { kind: d.kind in DOODLE_LOOK ? d.kind : 'circle' }
  if (d.ink === 'chalk' || d.ink === 'marker') out.ink = d.ink
  for (const k of ['size', 'draw'] as const) {
    const v = d[k]
    if (v !== undefined && Number.isFinite(v)) out[k] = Math.max(DOODLE_RANGE[k][0], Math.min(DOODLE_RANGE[k][1], v))
  }
  if (d.seed !== undefined && Number.isFinite(d.seed)) out.seed = Math.round(d.seed)
  return out
}

// Простые случайные числа от seed: одна и та же пометка всегда нарисована одинаково
function rng(seed: number): () => number {
  let s = (Math.imul(seed + 1, 2654435761) ^ 0x5bd1e995) >>> 0
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0
    return ((s ^ (s >>> 13)) >>> 0) / 4294967296
  }
}

// Квадратичная кривая a → b через c, n точек
function bend(a: Pt, c: Pt, b: Pt, n: number): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n
    const [u, v, w] = [(1 - t) ** 2, 2 * t * (1 - t), t * t]
    return [a[0] * u + c[0] * v + b[0] * w, a[1] * u + c[1] * v + b[1] * w] as Pt
  })
}

// Скруглённый прямоугольник: длина контура и точка на нём по длине пути s, по часовой от середины левого края
function ringOf(x0: number, y0: number, x1: number, y1: number, rad: number): { per: number; at: (s: number) => Pt } {
  const cy = (y0 + y1) / 2
  const [W, H] = [x1 - x0, y1 - y0]
  const [long, tall] = [Math.max(0, W - 2 * rad), Math.max(0, H - 2 * rad)]
  const arc = (Math.PI / 2) * rad
  const turn = (cx: number, y: number, from: number) => (u: number): Pt => [cx + Math.cos(from + u / rad) * rad, y + Math.sin(from + u / rad) * rad]
  const seg: Array<[number, (u: number) => Pt]> = [
    [tall / 2, (u) => [x0, cy - u]],
    [arc, turn(x0 + rad, y0 + rad, Math.PI)],
    [long, (u) => [x0 + rad + u, y0]],
    [arc, turn(x1 - rad, y0 + rad, -Math.PI / 2)],
    [tall, (u) => [x1, y0 + rad + u]],
    [arc, turn(x1 - rad, y1 - rad, 0)],
    [long, (u) => [x1 - rad - u, y1]],
    [arc, turn(x0 + rad, y1 - rad, Math.PI / 2)],
    [tall / 2, (u) => [x0, y1 - rad - u]]
  ]
  const per = seg.reduce((a, [len]) => a + len, 0)
  return {
    per,
    at: (s) => {
      s = ((s % per) + per) % per
      for (const [len, f] of seg) {
        if (s <= len) return f(s)
        s -= len
      }
      return [x0, cy]
    }
  }
}

// Штрихи пометки в рамке 0…w × 0…h; th — толщина линии
export function doodleStrokes(d: Doodle, w: number, h: number, th: number): Pt[][] {
  const r = rng(d.seed ?? DOODLE_DEFAULT.seed)
  const pad = th * 1.6
  const [x0, y0, x1, y1] = [pad, pad, Math.max(pad + 1, w - pad), Math.max(pad + 1, h - pad)]
  const [cx, cy, W, H] = [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0]
  const off = (k: number): number => (r() - 0.5) * k
  switch (d.kind) {
    case 'circle': {
      // начинает слева вверху, обходит по часовой и заходит на начало чуть внутрь
      const start = -2.35 + off(0.4)
      const sweep = Math.PI * 2 + 0.55 + off(0.2)
      const tilt = -0.07 + off(0.06)
      const wob = r() * 6
      const n = 72
      return [
        Array.from({ length: n + 1 }, (_, i) => {
          const f = i / n
          const a = start + sweep * f
          const k = 1 + 0.035 * Math.sin(a * 2 + wob) - 0.06 * f // к концу рука уходит внутрь — кольцо не замыкается в точку
          const [ex, ey] = [Math.cos(a) * (W / 2) * k, Math.sin(a) * (H / 2) * k]
          return [cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt)] as Pt
        })
      ]
    }
    case 'arrow': {
      const head = Math.min(W, H) * 0.42 + th
      const from: Pt = [x0 + off(W * 0.04), y1 - off(H * 0.06) * 0.5]
      const tip: Pt = [x1 - head * 0.15, y0 + head * 0.15]
      const len = Math.hypot(tip[0] - from[0], tip[1] - from[1])
      const [nx, ny] = [(tip[1] - from[1]) / len, -(tip[0] - from[0]) / len] // перпендикуляр: дуга выгибается вниз-вправо
      const mid: Pt = [(from[0] + tip[0]) / 2 - nx * len * (0.2 + off(0.08)), (from[1] + tip[1]) / 2 - ny * len * (0.2 + off(0.08))]
      const shaft = bend(from, mid, tip, 36)
      // остриё одним движением: левое крыло → кончик → правое крыло
      const dir = Math.atan2(tip[1] - mid[1], tip[0] - mid[0])
      const wing = (s: number): Pt => [tip[0] - Math.cos(dir + s * 0.55) * head * 0.62, tip[1] - Math.sin(dir + s * 0.55) * head * 0.62]
      return [shaft, [wing(-1), tip, wing(1)]]
    }
    case 'underline': {
      const a: Pt = [x0, cy + H * (0.18 + off(0.1))]
      const b: Pt = [x1, cy - H * (0.18 + off(0.1))]
      return [bend(a, [cx + off(W * 0.1), cy + H * 0.35], b, 30)]
    }
    case 'cross': {
      const s1 = bend([x0, y0 + off(H * 0.06)], [cx + off(W * 0.08), cy + off(H * 0.08)], [x1, y1], 22)
      const s2 = bend([x1 - off(W * 0.05), y0], [cx + off(W * 0.08), cy + off(H * 0.08)], [x0, y1 - H * 0.04], 22)
      return [s1, s2]
    }
    case 'check': {
      const low: Pt = [x0 + W * 0.36, y1]
      return [[...bend([x0, cy + H * 0.05], [x0 + W * 0.2, cy + H * 0.35], low, 12), ...bend(low, [x0 + W * 0.6, cy - H * 0.1], [x1, y0], 24).slice(1)]]
    }
    case 'rays': {
      // штрихи веером над предметом, все одной длины; предмет — внизу по центру рамки
      const n = 5
      const ray = Math.min(W / 2, H) * 0.42
      return Array.from({ length: n }, (_, i) => {
        const a = -Math.PI * 0.86 + (Math.PI * 0.72 * i) / (n - 1) + off(0.1)
        const start = 0.58 + off(0.08)
        const [sx, sy] = [cx + Math.cos(a) * (W / 2) * start, y1 + Math.sin(a) * H * start]
        const len = ray * (0.85 + off(0.3))
        const p = (k: number): Pt => [sx + Math.cos(a) * len * k, sy + Math.sin(a) * len * k]
        return bend(p(0), p(0.5), p(1), 6)
      })
    }
    case 'light':
      return [] // рисуется светом, а не штрихами: см. drawLight
    case 'frame': {
      // скруглённый прямоугольник пунктиром; обход по часовой от середины левого края,
      // каждый штрих чуть гуляет поперёк линии — рука, а не линейка
      const rad = Math.min(W, H) * 0.3
      const { per, at } = ringOf(x0, y0, x1, y1, rad)
      const dash = th * 3.4
      const space = th * 2.3
      const n = Math.max(6, Math.round(per / (dash + space)))
      const step = per / n
      const start = off(step * 0.5)
      return Array.from({ length: n }, (_, i) => {
        const a = start + i * step
        const len = dash * (0.85 + r() * 0.3)
        const lift = off(th * 0.5)
        return Array.from({ length: 6 }, (_, k) => {
          const s = a + (len * k) / 5
          const [px, py] = at(s)
          const [qx, qy] = at(s + 0.5)
          const d = Math.hypot(qx - px, qy - py) || 1
          // сдвиг поперёк контура, плавно по штриху
          const sh = lift * Math.sin((k / 5) * Math.PI * 0.8 + 0.3)
          return [px - ((qy - py) / d) * sh, py + ((qx - px) / d) * sh] as Pt
        })
      })
    }
  }
}

const lengthOf = (pts: Pt[]): number => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0)

// Какая доля каждого штриха нарисована к моменту age. Штрихи идут друг за другом с короткой
// паузой (рука переносится), скорость внутри штриха: разгон и торможение.
export function doodleParts(strokes: Pt[][], age: number, draw: number): number[] {
  const lens = strokes.map(lengthOf)
  const total = lens.reduce((a, b) => a + b, 0) || 1
  const gap = strokes.length > 12 ? 0 : strokes.length > 1 ? Math.min(0.08, draw * 0.12) : 0
  const ink = Math.max(0.05, draw - gap * (strokes.length - 1))
  let t0 = 0
  return lens.map((len) => {
    const span = (ink * len) / total
    const f = span > 0 ? (age - t0) / span : 1
    t0 += span + gap
    const x = Math.max(0, Math.min(1, f))
    return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2
  })
}

// Начало штриха до доли part, с точкой ровно на конце
function cut(pts: Pt[], part: number): Pt[] {
  if (part >= 1) return pts
  const want = lengthOf(pts) * part
  const out: Pt[] = [pts[0]]
  let run = 0
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    if (run + seg >= want) {
      const k = seg ? (want - run) / seg : 0
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k])
      return out
    }
    run += seg
    out.push(pts[i])
  }
  return out
}

export const doodleThickness = (l: Layer, w: number, h: number): number =>
  Math.max(2, (Math.max(w, h) * 0.016 + 4) * (l.doodle?.size ?? DOODLE_DEFAULT.size))

export function drawDoodle(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number): void {
  if (!l.doodle || w < 2 || h < 2) return
  const d = { ...DOODLE_DEFAULT, ...l.doodle }
  const age = l._age ?? Infinity
  if (age <= 0) return
  const th = doodleThickness(l, w, h)
  if (d.kind === 'light') return drawLight(ctx, l, w, h, th * 0.42, age, d.draw)
  const strokes = doodleStrokes(d, w, h, th)
  const parts = doodleParts(strokes, age, d.draw)
  const color = /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? (l.color as string) : DOODLE_COLOR
  ctx.save()
  ctx.translate(-w / 2, -h / 2)
  // лёгкая тень: жёлтая линия читается и на светлом кадре
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = th * 0.9
  ctx.shadowOffsetY = th * 0.18
  if (d.ink === 'chalk') {
    const list: Stroke[] = strokes.map((pts, i) => ({ pts, size: th, color, part: parts[i], seed: d.seed * 7 + i }))
    chalk(ctx, Math.ceil(w), Math.ceil(h), th / 9, list, age)
  } else {
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = th
    for (let i = 0; i < strokes.length; i++) {
      if (parts[i] <= 0) continue
      const pts = cut(strokes[i], parts[i])
      ctx.beginPath()
      ctx.moveTo(pts[0][0], pts[0][1])
      for (let k = 1; k < pts.length - 1; k++) ctx.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2)
      const last = pts[pts.length - 1]
      ctx.lineTo(last[0], last[1])
      ctx.stroke()
    }
  }
  ctx.restore()
}

// Световая рамка: тонкая линия загорается по контуру, потом по ней без конца бегут два огонька с хвостами
const LAP = 2.8 // секунд на круг
function drawLight(ctx: CanvasRenderingContext2D, l: Layer, w: number, h: number, th: number, age: number, draw: number): void {
  const color = /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? (l.color as string) : LIGHT_COLOR
  const pad = th * 2
  const rad = Math.max(1, Math.min(w, h) * 0.14)
  const { per, at } = ringOf(pad, pad, Math.max(pad + 2, w - pad), Math.max(pad + 2, h - pad), Math.min(rad, (Math.min(w, h) - pad * 2) / 2 - 0.5))
  const t = Number.isFinite(age) ? age : draw + 0.7 // миниатюра: рамка уже горит
  const grown = 1 - (1 - Math.min(1, t / draw)) ** 3
  const line = (from: number, to: number): void => {
    const n = Math.max(2, Math.ceil(((to - from) / per) * 160))
    ctx.beginPath()
    for (let i = 0; i <= n; i++) ctx.lineTo(...at(from + ((to - from) * i) / n))
  }
  // свечение задаётся в пикселях холста, а не слоя: при наезде камеры оно растёт вместе с рамкой
  const m = ctx.getTransform()
  const px = Math.hypot(m.a, m.b)
  const base = ctx.globalAlpha
  ctx.save()
  ctx.translate(-w / 2, -h / 2)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.shadowColor = color
  // сама рамка: мягкий ореол и тонкая линия
  const half = (per / 2) * grown
  for (const [width, alpha, blur] of [[th * 2.4, 0.22, th * 7], [th * 0.8, 0.75, th * 2]]) {
    ctx.lineWidth = width
    ctx.globalAlpha = base * alpha
    ctx.shadowBlur = blur * px
    line(-half, half)
    ctx.stroke()
  }
  // огоньки: хвост гаснет, голова белая
  const run = (Math.max(0, t - draw * 0.5) / LAP) * per
  const tail = per * 0.17
  const power = Math.min(1, Math.max(0, (t - draw * 0.5) / 0.35))
  if (power > 0) {
    const n = 28
    for (const shift of [0, per / 2]) {
      const head = run + shift
      // штрихи разной длины сходятся в голове: яркость копится к ней плавно, без бусин на стыках
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1) // 0 — весь хвост, 1 — одна голова
        ctx.globalAlpha = base * power * (0.05 + 0.2 * k)
        ctx.lineWidth = th * (0.8 + 1.1 * k)
        ctx.strokeStyle = k > 0.4 ? '#ffffff' : color
        ctx.shadowBlur = i === n - 1 ? th * 9 * px : 0
        line(head - tail * (1 - k) ** 1.5 - th * 0.5, head)
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}

// Рамка новой пометки: по центру кадра, размер по виду
export function doodleBox(kind: DoodleKind, docW: number, docH: number): { width: number; height: number } {
  const m = Math.min(docW, docH)
  const [bw, bh] = DOODLE_LOOK[kind].box
  return { width: Math.round(m * bw), height: Math.round(m * bh) }
}
