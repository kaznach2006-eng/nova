// Снег, дождь, пыль и искры поверх картинки. Частицы не хранятся: место каждой вычисляется
// из её номера и времени слоя, поэтому просмотр, перемотка и экспорт дают один и тот же кадр.
import type { BlendMode, Layer } from './document'

export type AirKind = 'snow' | 'rain' | 'dust' | 'sparks'
export interface Air {
  kind: AirKind
  amount?: number // 0..1, по умолчанию 0.4
  size?: number // 0.3..3, по умолчанию 1
  speed?: number // 0.1..3, по умолчанию 1
  wind?: number // -1..1, минус — влево
}
export const AIR_DEFAULT = { amount: 0.4, size: 1, speed: 1, wind: 0.15 } as const
export const AIR_RANGE = { amount: [0.02, 1], size: [0.3, 3], speed: [0.1, 3], wind: [-1, 1] } as const

// Пыль и искры светятся сами, поэтому складываются с картинкой, а не закрывают её
export const AIR_LOOK: Record<AirKind, { name: string; color: string; blend: BlendMode }> = {
  snow: { name: 'Снег', color: '#ffffff', blend: 'normal' },
  rain: { name: 'Дождь', color: '#cfe0f0', blend: 'normal' },
  dust: { name: 'Пыль', color: '#ffe6bd', blend: 'screen' },
  sparks: { name: 'Искры', color: '#ff8a2a', blend: 'screen' }
}

export function cleanAir(a: Air): Air {
  const out: Air = { kind: a.kind in AIR_LOOK ? a.kind : 'snow' }
  for (const k of ['amount', 'size', 'speed', 'wind'] as const) {
    const v = a[k]
    if (v !== undefined && Number.isFinite(v)) out[k] = Math.max(AIR_RANGE[k][0], Math.min(AIR_RANGE[k][1], v))
  }
  return out
}

type Ctx = CanvasRenderingContext2D

// Случайные числа, одинаковые при каждом запуске: восемь на частицу
const MAX = 1400
const R = new Float32Array(MAX * 8)
{
  let s = 0x51f15e
  for (let i = 0; i < R.length; i++) {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    R[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const mod = (v: number, m: number): number => ((v % m) + m) % m
const TAU = Math.PI * 2

// Одна частица, нарисованная заранее: плотная точка, мягкое пятно не в фокусе или уголёк
type Dot = 'flake' | 'blob' | 'ember'
const SPRITE = 64
const sprites = new Map<string, HTMLCanvasElement>()
function sprite(kind: Dot, color: string): HTMLCanvasElement {
  const key = kind + color
  const have = sprites.get(key)
  if (have) return have
  const c = document.createElement('canvas')
  c.width = c.height = SPRITE
  const x = c.getContext('2d') as Ctx
  const n = parseInt(color.slice(1), 16)
  const tint = (a: number, white = 0): string =>
    `rgba(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * white)).join()},${a})`
  const g = x.createRadialGradient(SPRITE / 2, SPRITE / 2, 0, SPRITE / 2, SPRITE / 2, SPRITE / 2)
  const stops: [number, string][] =
    kind === 'flake'
      ? [[0, tint(1)], [0.22, tint(0.92)], [0.5, tint(0.45)], [0.75, tint(0.13)], [1, tint(0)]]
      : kind === 'blob'
        ? [[0, tint(0.75)], [0.5, tint(0.65)], [0.8, tint(0.25)], [1, tint(0)]]
        : [[0, tint(1, 0.85)], [0.16, tint(1, 0.45)], [0.3, tint(0.5)], [0.6, tint(0.12)], [1, tint(0)]]
  for (const [at, col] of stops) g.addColorStop(at, col)
  x.fillStyle = g
  x.fillRect(0, 0, SPRITE, SPRITE)
  if (sprites.size > 40) sprites.clear() // цвет тянут мышью по палитре — не копим
  sprites.set(key, c)
  return c
}

interface Field {
  ctx: Ctx
  w: number
  h: number
  t: number
  u: number // масштаб размера частиц
  v: number // масштаб расстояний и скоростей
  wind: number
  color: string
  alpha: number
}

// Слой w×h с центром в нуле; время — секунды от его начала
export function drawAir(ctx: Ctx, l: Layer, w: number, h: number): void {
  if (!l.air) return
  const { kind } = l.air
  const { amount, size, speed, wind } = { ...AIR_DEFAULT, ...l.air }
  const u = Math.min(w, h) / 1080 // единица: пиксель кадра Full HD
  const color = /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? (l.color as string) : AIR_LOOK[kind].color
  const area = Math.min(2, (w * h) / (u * u * 1080 * 1920))
  const count = (full: number): number => Math.min(MAX, Math.max(3, Math.round(full * amount ** 1.25 * area)))
  ctx.save()
  ctx.beginPath()
  ctx.rect(-w / 2, -h / 2, w, h)
  ctx.clip()
  ctx.translate(-w / 2, -h / 2)
  const f: Field = { ctx, w, h, t: (l._age ?? 0) * speed, u: u * size, v: u, wind, color, alpha: ctx.globalAlpha }
  if (kind === 'snow') snow(f, count(MAX))
  else if (kind === 'rain') rain(f, count(1100))
  else if (kind === 'dust') dust(f, count(1000))
  else sparks(f, count(620))
  ctx.restore()
}

function snow({ ctx, w, h, t, u, v, wind, color, alpha }: Field, n: number): void {
  const flake = sprite('flake', color)
  const blob = sprite('blob', color)
  for (let i = 0; i < n; i++) {
    const r = i * 8
    // три плана: даль мелкая и медленная, перед объективом — крупные пятна не в фокусе
    const plan = i % 32 === 0 ? 2 : i % 6 === 0 ? 1 : 0
    const q = R[r] ** 2 // мелких хлопьев больше, чем крупных
    const rad = (plan === 2 ? 18 + 34 * q : plan === 1 ? 5.5 + 7 * q : 2.2 + 3.4 * q) * u
    const fall = (plan === 2 ? 430 + 260 * q : plan === 1 ? 190 + 130 * q : 75 + 85 * q) * v
    const sway = (plan === 2 ? 60 : 14 + 30 * R[r + 1]) * v
    const turn = 0.5 + 0.9 * R[r + 2]
    const drift = wind * fall * 1.3
    const H = h + rad * 4
    const W = w + rad * 4
    const y = mod(R[r + 3] * H + fall * t, H) - rad * 2
    const x = mod(R[r + 4] * W + drift * t + Math.sin(t * turn + R[r + 5] * TAU) * sway, W) - rad * 2
    ctx.globalAlpha = alpha * (plan === 2 ? 0.14 + 0.16 * R[r + 6] : plan === 1 ? 0.6 + 0.35 * R[r + 6] : 0.3 + 0.55 * R[r + 6])
    if (plan === 0) {
      ctx.drawImage(flake, x - rad, y - rad, rad * 2, rad * 2)
      continue
    }
    // близкий хлопок за время выдержки успевает сдвинуться и вытягивается вдоль полёта
    const long = 1 + (Math.hypot(fall, drift) * 0.011) / (rad * 2)
    const lean = Math.atan2(drift, fall)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-lean)
    ctx.drawImage(plan === 2 ? blob : flake, -rad, -rad * long, rad * 2, rad * 2 * long)
    ctx.restore()
  }
}

function rain({ ctx, w, h, t, u, v, wind, color, alpha }: Field, n: number): void {
  const slope = wind * 0.45
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  // капли одного плана одинаковы по толщине и рисуются одним росчерком
  for (const plan of [0, 1, 2]) {
    ctx.beginPath()
    for (let i = plan; i < n; i += plan === 2 ? 12 : 2) {
      const r = i * 8
      const fall = [1500, 2100, 3000][plan] * (0.85 + 0.3 * R[r]) * v
      const len = fall * 0.024 // выдержка: за это время капля размазывается в черту
      const H = h + len
      const y = mod(R[r + 1] * H + fall * t, H)
      const x = mod(R[r + 2] * w + slope * fall * t, w)
      ctx.moveTo(x, y)
      ctx.lineTo(x - slope * len, y - len)
    }
    ctx.lineWidth = [1.1, 1.7, 3.2][plan] * u
    ctx.globalAlpha = alpha * [0.22, 0.34, 0.16][plan]
    ctx.stroke()
  }
}

function dust({ ctx, w, h, t, u, v, wind, color, alpha }: Field, n: number): void {
  const flake = sprite('flake', color)
  const blob = sprite('blob', color)
  for (let i = 0; i < n; i++) {
    const r = i * 8
    const near = i % 11 === 0
    const rad = (near ? 10 + 26 * R[r] ** 2 : 2.4 + 4.6 * R[r] ** 3) * u
    const drift = (near ? 34 : 16) * (0.5 + R[r + 1]) * v
    const roam = (30 + 50 * R[r + 2]) * v
    const a = R[r + 3] * TAU
    const H = h + rad * 2
    const W = w + rad * 2
    const x = mod(R[r + 5] * W + wind * drift * 6 * t + Math.sin(t * 0.37 + a) * roam, W) - rad
    const y = mod(R[r + 6] * H - drift * t + Math.cos(t * 0.29 + R[r + 4] * TAU) * roam, H) - rad
    // пылинка поворачивается к свету и гаснет
    const glint = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (0.5 + 1.1 * R[r + 7]) + a)) ** 2
    ctx.globalAlpha = alpha * glint * (near ? 0.22 : 0.95)
    ctx.drawImage(near ? blob : flake, x - rad, y - rad, rad * 2, rad * 2)
  }
}

function sparks({ ctx, w, h, t, u, v, wind, color, alpha }: Field, n: number): void {
  const ember = sprite('ember', color)
  for (let i = 0; i < n; i++) {
    const r = i * 8
    const life = 1.5 + 2.2 * R[r]
    const at = t / life + R[r + 1]
    const turn = Math.floor(at) // которая по счёту жизнь: место вылета каждый раз новое
    const seed = mod(i + turn * 37, MAX) * 8
    const x0 = R[seed + 2] * w * 1.1 - w * 0.05
    const y0 = h * (1.04 - 0.22 * R[seed + 3])
    const rise = h * (0.35 + 0.6 * R[seed + 4])
    const curl = (30 + 80 * R[seed + 5]) * v
    const place = (p: number): [number, number] => [
      x0 + wind * rise * 0.8 * p + Math.sin(p * (4 + 5 * R[seed + 6]) + R[seed + 7] * TAU) * curl * p,
      y0 - rise * (1 - (1 - p) ** 1.6)
    ]
    const p = at - turn
    const [x, y] = place(p)
    const [bx, by] = place(Math.max(0, p - 0.022 / life)) // где искра была мгновение назад
    const rad = (8 + 16 * R[r + 2] ** 3) * u * (1 - 0.45 * p)
    const len = Math.hypot(x - bx, y - by)
    const flicker = 0.72 + 0.28 * Math.sin(t * (17 + 20 * R[r + 3]) + r)
    ctx.globalAlpha = alpha * Math.min(1, p * 10) * (1 - p) ** 0.9 * flicker
    ctx.save()
    ctx.translate((x + bx) / 2, (y + by) / 2)
    ctx.rotate(Math.atan2(y - by, x - bx))
    ctx.drawImage(ember, -rad - len / 2, -rad, rad * 2 + len, rad * 2)
    ctx.restore()
  }
}
