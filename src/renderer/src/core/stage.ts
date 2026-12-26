// Сцена за титром: пока титр в кадре, картинка под ним превращается в постановку со светом,
// глубиной и кадрами из самой записи. Всё считается от времени слоя: просмотр и экспорт совпадают.
import type { Layer, NovaDocument } from './document'
import { grainTile } from './look'
import { chalk, paper, type Pt, type Stroke } from './chalk'
import { clamp, outCubic, rgbOf } from './textKit'
import { TITLES, titleSize, titleUp } from './titles'

type Ctx = CanvasRenderingContext2D
export type StageId = 'studio' | 'film' | 'paper' | 'frame' | 'glow'
export interface Stage {
  kind: StageId
  shots?: string[] // кадры записи для карточек; первый — крупный, над титром
}

export const STAGES: Record<StageId, { name: string; hint: string }> = {
  studio: { name: 'Студия', hint: 'Светлый фон, крупный кадр из ролика и размытые карточки в глубине' },
  film: { name: 'Плёнка', hint: 'Тёмный фон с цветными засветками, кадр в светящейся рамке' },
  paper: { name: 'Бумага', hint: 'Тёмный мятый лист, снимок из ролика и рамка мелом от руки' },
  frame: { name: 'Рамка', hint: 'Видео уменьшается в карточку и продолжает идти, под ним титр' },
  glow: { name: 'Свечение', hint: 'Картинка приглушается, а слово подсвечивает её своим цветом' }
}
export const STAGE_IDS = Object.keys(STAGES) as StageId[]
// каким сценам нужны кадры из записи
export const needsShots = (kind: StageId | null | undefined): boolean => kind === 'studio' || kind === 'film' || kind === 'paper'
// над титром стоит крупный кадр, поэтому сам титр уходит в нижнюю часть
export const hasHero = (s?: Stage): boolean => !!s && s.kind !== 'glow'

// ---- Кадры ----

const photos = new Map<string, HTMLImageElement>()
export function loadShots(layers: Layer[]): Promise<void>[] {
  const jobs: Promise<void>[] = []
  for (const src of layers.flatMap((l) => l.stage?.shots ?? [])) {
    if (photos.has(src)) continue
    const img = new Image()
    photos.set(src, img)
    jobs.push(
      new Promise((resolve) => {
        img.onload = img.onerror = () => resolve()
        img.src = src
      })
    )
  }
  return jobs
}
const photo = (src?: string): HTMLImageElement | null => {
  const img = src ? photos.get(src) : undefined
  return img?.complete && img.naturalWidth ? img : null
}

// Карточка с тенью и размытием рисуется один раз, дальше её только двигают
interface Cut {
  w: number
  h: number
  blur?: number // px
  filter?: string
  border?: number
  rim?: string // свечение вокруг
  shadow?: number
  radius: number
}
interface Sprite {
  c: HTMLCanvasElement
  pad: number
}
const cuts = new WeakMap<HTMLImageElement, Map<string, Sprite>>()
function sprite(img: HTMLImageElement, o: Cut): Sprite {
  let own = cuts.get(img)
  if (!own) cuts.set(img, (own = new Map()))
  const key = [Math.round(o.w), Math.round(o.h), o.blur, o.filter, o.border, o.rim, o.shadow, o.radius].join()
  const have = own.get(key)
  if (have) return have
  if (own.size > 12) own.clear()
  const [w, h, blur] = [Math.round(o.w), Math.round(o.h), o.blur ?? 0]
  const body = document.createElement('canvas')
  body.width = w
  body.height = h
  const b = body.getContext('2d') as Ctx
  b.imageSmoothingQuality = 'high'
  b.beginPath()
  b.roundRect(0, 0, w, h, o.radius)
  b.clip()
  b.filter = o.filter ?? 'none'
  cover(b, img, img.naturalWidth, img.naturalHeight, 0, 0, w, h)
  b.filter = 'none'
  if (o.border) {
    b.strokeStyle = '#fff'
    b.lineWidth = o.border * 2 // половина штриха за краем обрезана
    b.beginPath()
    b.roundRect(0, 0, w, h, o.radius)
    b.stroke()
  }
  const pad = Math.ceil(blur * 3 + (o.shadow ?? 0) * 2.2) + 2
  const c = document.createElement('canvas')
  c.width = w + pad * 2
  c.height = h + pad * 2
  const g = c.getContext('2d') as Ctx
  if (blur) g.filter = `blur(${blur.toFixed(1)}px)`
  if (o.shadow) {
    g.shadowBlur = o.shadow * 1.6
    g.shadowOffsetY = o.rim ? 0 : o.shadow * 0.55
    g.shadowColor = o.rim ?? 'rgba(20, 18, 16, 0.5)'
  }
  g.drawImage(body, pad, pad)
  const made = { c, pad }
  own.set(key, made)
  return made
}
function cover(g: Ctx, src: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number): void {
  const k = Math.max(w / sw, h / sh)
  const [cw, ch] = [w / k, h / k]
  g.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, x, y, w, h)
}
function place(g: Ctx, s: Sprite, x: number, y: number, scale: number, turn: number, alpha: number): void {
  if (alpha < 0.004) return
  g.save()
  g.globalAlpha *= alpha
  g.translate(x, y)
  g.rotate(turn)
  g.scale(scale, scale)
  g.drawImage(s.c, -s.c.width / 2, -s.c.height / 2)
  g.restore()
}

// ---- Расстановка ----

interface Rect {
  x: number
  y: number
  w: number
  h: number
}
// Крупный кадр встаёт в свободное место над титром (или под ним, если титр стоит вверху)
function heroRect(w: number, h: number, l: Layer): Rect | null {
  const th = titleSize(l).h * l.scale
  const gap = h * (h > w ? 0.04 : 0.065)
  const edge = h * (h > w ? 0.1 : 0.075)
  const above = { from: edge, to: l.y - th / 2 - gap - titleUp(l) * l.scale }
  const below = { from: l.y + th / 2 + gap, to: h - edge }
  const room = above.to - above.from >= below.to - below.from ? above : below
  const free = room.to - room.from
  if (free < h * 0.16) return null
  const ratio = h > w ? 0.86 : h === w ? 1.35 : 16 / 9
  const tall = Math.min(free, h * 0.5, (w * (h > w ? 0.76 : 0.66)) / ratio)
  const mid = (room.from + room.to) / 2
  return { x: w / 2 - (tall * ratio) / 2, y: mid - tall / 2, w: tall * ratio, h: tall }
}
// Место титра на сцене с крупным кадром. Слишком высокий уменьшаем, иначе кадру негде стоять;
// низ вертикального кадра занят кнопками площадок, туда не опускаемся
const mostTall = ({ width: w, height: h }: NovaDocument): number => h * (h > w ? 0.34 : 0.31)
const shrink = (l: Layer, doc: NovaDocument): number => {
  const { w, h } = titleSize(l)
  return Math.min(1, mostTall(doc) / (h * l.scale), (doc.width * 0.84) / (w * l.scale))
}
export function stageFit(l: Layer, doc: NovaDocument): Layer {
  const k = shrink(l, doc)
  const made = k < 1 ? { ...l, fontSize: Math.round((l.fontSize ?? 48) * k), wrap: l.wrap && Math.round(l.wrap * k) } : l
  return { ...made, y: stageY(made, doc) }
}
// Сцену убрали: уменьшенный ради неё титр возвращается к размеру своего стиля, остальные не трогаем
export function stageUndo(l: Layer, full: Layer, doc: NovaDocument): Layer {
  const k = shrink(full, doc)
  const was = k < 1 && Math.abs((l.fontSize ?? 48) - (full.fontSize ?? 48) * k) <= 1
  return was ? { ...l, fontSize: full.fontSize, wrap: full.wrap } : l
}
function stageY(l: Layer, doc: NovaDocument): number {
  const { width: w, height: h } = doc
  const th = titleSize(l).h * l.scale
  const want = h * (h > w ? 0.6 : 0.64) + th / 2
  return Math.round(Math.max(th / 2 + h * 0.05, Math.min(h * (h > w ? 0.86 : 0.905) - th / 2, want)))
}

// Карточки вокруг: x, y — доли кадра, size — доля короткой стороны, near — насколько близко к объективу
interface Side {
  x: number
  y: number
  size: number
  turn: number
  near: number
  flat?: boolean
}
const TALL: Side[] = [
  { x: 0.1, y: 0.2, size: 0.24, turn: -0.12, near: 0.25 },
  { x: 0.93, y: 0.3, size: 0.26, turn: 0.1, near: 0.35, flat: true },
  { x: 0.04, y: 0.47, size: 0.34, turn: 0.07, near: 0.6 },
  { x: 0.98, y: 0.55, size: 0.3, turn: -0.09, near: 0.5 },
  { x: 0.86, y: 0.06, size: 0.4, turn: 0.16, near: 0.85, flat: true },
  { x: 0.1, y: 0.9, size: 0.5, turn: 0.13, near: 1, flat: true },
  { x: 0.95, y: 0.87, size: 0.42, turn: -0.15, near: 0.8 }
]
const WIDE: Side[] = [
  { x: 0.16, y: 0.2, size: 0.26, turn: -0.1, near: 0.25, flat: true },
  { x: 0.85, y: 0.22, size: 0.28, turn: 0.1, near: 0.35, flat: true },
  { x: 0.07, y: 0.56, size: 0.46, turn: 0.07, near: 0.65 },
  { x: 0.94, y: 0.58, size: 0.44, turn: -0.08, near: 0.6 },
  { x: 0.2, y: 0.95, size: 0.42, turn: 0.14, near: 0.9, flat: true },
  { x: 0.83, y: 0.97, size: 0.48, turn: -0.13, near: 1, flat: true }
]

// ---- Отрисовка ----

const OUT = 0.24
const wave = (t: number, speed: number, at: number): number => Math.sin(t * speed + at)
const outExpo = (p: number): number => (p >= 1 ? 1 : 1 - 2 ** (-10 * p))
const ease = (p: number): number => (p < 0.5 ? 16 * p ** 5 : 1 - (-2 * p + 2) ** 5 / 2)

interface Show {
  g: Ctx
  w: number
  h: number
  u: number // короткая сторона / 1080
  t: number
  left: number
  cut: boolean // сцена началась посреди ролика, а не с его первого кадра
  l: Layer
  shots: HTMLImageElement[]
  accent: string
}

// Какая сцена сейчас в кадре: верхняя из идущих
export function stageNow(layers: Layer[], time: number, duration: number): Layer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]
    if (l.stage && l.title && l.visible !== false && time >= (l.inPoint ?? 0) - 1e-4 && time <= (l.outPoint ?? duration) + 1e-4) return l
  }
  return null
}

// tmp — пустой холст размером с кадр
export function drawStage(g: Ctx, tmp: Ctx, w: number, h: number, l: Layer, time: number, duration: number): void {
  if (!l.stage || !l.title) return
  const from = l.inPoint ?? 0
  const to = l.outPoint ?? duration
  const s: Show = {
    g, w, h, u: Math.min(w, h) / 1080, t: Math.max(0, time - from),
    left: to < duration - 1e-3 ? to - time : Infinity, cut: from > 0, l,
    accent: l.accent ?? TITLES[l.title.style].accent,
    shots: (l.stage.shots ?? []).map(photo).filter((x): x is HTMLImageElement => !!x)
  }
  if (l.stage.kind === 'frame') return frame(s, tmp)
  if (l.stage.kind === 'glow') return glow(s, tmp)
  const paint = { studio, film, paper: desk }[l.stage.kind]
  const k = pushOut(s.left)
  if (k === 1) return paint(s)
  paint({ ...s, g: tmp })
  g.save()
  g.translate(w / 2, h / 2)
  g.scale(k, k)
  g.drawImage(tmp.canvas, -w / 2, -h / 2)
  g.restore()
}

// Студия, плёнка и бумага уходят рывком на зрителя и обрываются склейкой, титр едет вместе с ними
const pushOut = (left: number): number => 1 + 0.32 * (1 - clamp(left / OUT)) ** 3
// «Рамка»: титр ждёт, пока видео уменьшится в карточку
export const FRAME_WAIT = 0.42
const FRAME_LEAVE = 0.3
export function rideStage(l: Layer, time: number, duration: number, w: number, h: number): Layer {
  if (l.stage?.kind === 'frame' && (l.inPoint ?? 0) > 0 && l._age !== undefined) {
    // и гаснет до того, как карточка снова станет полным кадром: иначе буквы тают поверх видео
    return { ...l, _age: l._age - FRAME_WAIT, _left: l._left === undefined ? undefined : l._left - FRAME_LEAVE }
  }
  if (l.stage?.kind !== 'studio' && l.stage?.kind !== 'film' && l.stage?.kind !== 'paper') return l
  const to = l.outPoint ?? duration
  const k = to < duration - 1e-3 ? pushOut(to - time) : 1
  return { ...l, x: w / 2 + (l.x - w / 2) * k, y: h / 2 + (l.y - h / 2) * k, scale: l.scale * k, _left: undefined }
}

// Неподвижная часть фона — один раз на размер кадра
const backs = new Map<string, HTMLCanvasElement>()
function back(kind: string, w: number, h: number, paint: (g: Ctx) => void): HTMLCanvasElement {
  const key = `${kind}|${w}|${h}`
  let c = backs.get(key)
  if (!c) {
    if (backs.size > 8) backs.clear() // мини-карточки панели и кадр проекта
    c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d') as Ctx
    paint(g)
    // чуть шума: без него плавный градиент после сжатия идёт полосами
    g.globalAlpha = 0.07
    g.fillStyle = g.createPattern(grainTile(), 'repeat') as CanvasPattern
    g.fillRect(0, 0, w, h)
    backs.set(key, c)
  }
  return c
}
function radial(g: Ctx, x: number, y: number, rx: number, ry: number, stops: [number, string][]): void {
  g.save()
  g.translate(x, y)
  g.scale(rx, ry)
  const f = g.createRadialGradient(0, 0, 0, 0, 0, 1)
  for (const [at, color] of stops) f.addColorStop(at, color)
  g.fillStyle = f
  g.fillRect(-1, -1, 2, 2)
  g.restore()
}

// Карточки в глубине: ближние крупнее, мягче и сильнее сдвигаются при наезде
function sides(s: Show, filter: string, alpha: (near: number) => number, soft = 1): void {
  if (!s.shots.length) return
  const list = s.h > s.w ? TALL : WIDE
  const fly = 1 - outExpo(clamp(s.t / 1.1))
  const push = 0.14 * (1 - Math.exp(-s.t / 4)) + fly * 0.4
  const short = Math.min(s.w, s.h)
  list.forEach((c, i) => {
    const img = s.shots[s.shots.length > 1 ? 1 + (i % (s.shots.length - 1)) : 0]
    const cw = short * c.size
    const pic = sprite(img, {
      w: c.flat ? cw : cw * 0.78, h: c.flat ? cw * 0.66 : cw, radius: cw * 0.05,
      blur: (5 + 17 * c.near) * s.u * soft, filter, shadow: 14 * s.u
    })
    const k = 1 + push * (0.5 + 1.8 * c.near)
    const float = (4 + 9 * c.near) * s.u
    place(
      s.g, pic,
      s.w / 2 + (c.x - 0.5) * s.w * k + wave(s.t, 0.5, i * 1.7) * float,
      s.h / 2 + (c.y - 0.5) * s.h * k + wave(s.t, 0.43, i * 2.3) * float,
      k, c.turn + wave(s.t, 0.3, i) * 0.012, clamp(s.t / 0.25) * alpha(c.near)
    )
  })
}

// Крупный кадр: влетает из расфокуса и чуть покачивается
function hero(s: Show, look: { border: number; rim?: string; shadow: number }): void {
  const box = s.shots.length ? heroRect(s.w, s.h, s.l) : null
  if (!box) return
  const a = clamp(s.t / 0.75)
  const e = outExpo(a)
  const cut = { w: box.w, h: box.h, radius: 34 * s.u, border: look.border * s.u, rim: look.rim, shadow: look.shadow * s.u }
  const sharp = sprite(s.shots[0], cut)
  const x = box.x + box.w / 2
  const y = box.y + box.h / 2 + wave(s.t, 0.7, 0) * 5 * s.u
  const scale = (1.28 - 0.28 * e) * (1 + 0.07 * (1 - Math.exp(-s.t / 4)))
  const turn = (1 - e) * -0.1 + wave(s.t, 0.5, 1) * 0.006
  if (a < 0.6) place(s.g, sprite(s.shots[0], { ...cut, blur: 22 * s.u }), x, y, scale, turn, clamp(a * 6) * (1 - clamp((a - 0.25) / 0.35)))
  place(s.g, sharp, x, y, scale, turn, clamp((a - 0.08) / 0.3))
}

function flash(s: Show, color: string, sec: number): void {
  if (!s.cut || s.t >= sec) return
  s.g.save()
  s.g.globalAlpha = (1 - s.t / sec) ** 2
  s.g.fillStyle = color
  s.g.fillRect(0, 0, s.w, s.h)
  s.g.restore()
}

// Складки света на стене: полоса шириной в один пиксель растягивается на весь кадр
let folds: HTMLCanvasElement | null = null
function curtain(): HTMLCanvasElement {
  if (folds) return folds
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 1
  const g = c.getContext('2d') as Ctx
  const px = g.createImageData(1024, 1)
  for (let i = 0; i < 1024; i++) {
    const x = (i / 1024) * Math.PI * 2
    const v = Math.sin(x * 5) * 0.5 + Math.sin(x * 11 + 1.3) * 0.3 + Math.sin(x * 23 + 4.1) * 0.2
    px.data[i * 4 + 3] = Math.max(0, v) ** 1.6 * 90
  }
  g.putImageData(px, 0, 0)
  return (folds = c)
}

function studio(s: Show): void {
  const { g, w, h } = s
  g.drawImage(
    back('studio', w, h, (b) => {
      b.fillStyle = '#fbfaf8'
      b.fillRect(0, 0, w, h)
      radial(b, w / 2, h * 0.46, w * (h > w ? 1.05 : 0.8), h * (h > w ? 0.76 : 0.95), [
        [0, '#ffffff'], [0.42, '#f8f7f4'], [0.68, '#dedcd7'], [0.88, '#a9a6a1'], [1, '#7d7a76']
      ])
    }),
    0, 0
  )
  g.save()
  g.globalCompositeOperation = 'multiply'
  g.globalAlpha = 0.34
  g.imageSmoothingQuality = 'high'
  const shift = (s.t * 0.012) % 1
  g.drawImage(curtain(), -shift * w * 2, 0, w * 2, h)
  g.drawImage(curtain(), (1 - shift) * w * 2, 0, w * 2, h)
  g.restore()
  // под титром складки гаснут: буквы стоят на чистом свете
  radial(g, s.l.x, s.l.y, w * 0.62, Math.min(w, h) * 0.34, [[0, 'rgba(255,255,255,0.92)'], [0.5, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']])
  sides(s, 'grayscale(1) contrast(0.92) brightness(1.12)', (near) => 0.92 - 0.3 * near)
  hero(s, { border: 7, shadow: 46 })
  flash(s, '#ffffff', 0.32)
}

function film(s: Show): void {
  const { g, w, h, u, t } = s
  const short = Math.min(w, h)
  g.drawImage(
    back('film', w, h, (b) => {
      b.fillStyle = '#0b0a0c'
      b.fillRect(0, 0, w, h)
      radial(b, w / 2, h * 0.4, w * 0.95, h * 0.72, [[0, '#3a3633'], [0.38, '#221f20'], [0.72, '#110f12'], [1, '#08070a']])
      // сетка чуть выпуклая, как на экране кинескопа
      b.strokeStyle = 'rgba(255, 240, 220, 0.15)'
      b.lineWidth = Math.max(1, 1.4 * u)
      const step = short / 6
      const bend = (x: number, y: number): [number, number] => {
        const [dx, dy] = [(x - w / 2) / w, (y - h / 2) / h]
        const k = 1 + 0.22 * (dx * dx + dy * dy)
        return [w / 2 + dx * w * k, h / 2 + dy * h * k]
      }
      const line = (x0: number, y0: number, x1: number, y1: number): void => {
        b.beginPath()
        for (let i = 0; i <= 30; i++) b.lineTo(...bend(x0 + ((x1 - x0) * i) / 30, y0 + ((y1 - y0) * i) / 30))
        b.stroke()
      }
      for (let x = w / 2 - Math.ceil(w / 2 / step) * step; x <= w; x += step) line(x, 0, x, h)
      for (let y = h / 2 - Math.ceil(h / 2 / step) * step; y <= h; y += step) line(0, y, w, y)
    }),
    0, 0
  )
  sides(s, 'grayscale(0.85) brightness(0.62) contrast(1.1)', (near) => 0.8 - 0.35 * near, 0.8)
  // цветные засветки плывут по краям и дышат
  g.save()
  g.globalCompositeOperation = 'screen'
  const leaks: [number, number, number, string, number, number][] = [
    [-0.04, 0.3, 0.62, '255, 70, 24', 0.95, 0.31],
    [-0.02, 0.8, 0.5, '214, 24, 84', 0.8, 0.23],
    [1.04, 0.1, 0.5, '255, 150, 40', 0.75, 0.27],
    [1.05, 0.7, 0.55, '58, 80, 220', 0.6, 0.19]
  ]
  leaks.forEach(([x, y, r, color, a, speed], i) => {
    const live = a * (0.68 + 0.32 * wave(t, speed * 5, i * 2.1)) * (1 + 0.9 * (1 - clamp(t / 0.6)))
    const R = short * r
    radial(g, x * w + wave(t, speed, i) * w * 0.06, y * h + wave(t, speed * 1.3, i * 3) * h * 0.05, R, R * 1.25, [
      [0, `rgba(${color}, ${live.toFixed(3)})`], [0.3, `rgba(${color}, ${(live * 0.5).toFixed(3)})`], [0.62, `rgba(${color}, ${(live * 0.13).toFixed(3)})`], [1, `rgba(${color}, 0)`]
    ])
  })
  g.restore()
  hero(s, { border: 4, rim: 'rgba(255, 226, 196, 0.42)', shadow: 60 })
  // пылинки и ворсинки сидят на кадре по одной двенадцатой секунды
  const tick = Math.floor(t * 12 + 1e-4)
  const rnd = (n: number): number => {
    const x = Math.sin(tick * 91.7 + n * 37.3) * 43758.5453
    return x - Math.floor(x)
  }
  g.save()
  g.strokeStyle = g.fillStyle = '#fff6e6'
  for (let i = 0; i < 7; i++) {
    g.globalAlpha = 0.15 + 0.5 * rnd(i + 0.5)
    const [x, y] = [rnd(i) * w, rnd(i + 20) * h]
    if (i === 0 && rnd(60) > 0.7) {
      g.lineWidth = 1.6 * u
      g.beginPath()
      g.moveTo(x, y)
      g.quadraticCurveTo(x + (rnd(71) - 0.5) * 90 * u, y + 40 * u, x + (rnd(72) - 0.5) * 60 * u, y + 95 * u)
      g.stroke()
    } else {
      g.beginPath()
      g.arc(x, y, (1 + 2.6 * rnd(i + 40) ** 3) * u, 0, 7)
      g.fill()
    }
  }
  g.restore()
  flash(s, '#ffd9ae', 0.36)
}

// Лист на столе: снимок ложится на бумагу, рука обводит его мелом
function desk(s: Show): void {
  const { g, w, h, u, t } = s
  const zoom = 1.04 + 0.05 * (1 - Math.exp(-t / 4)) + 0.12 * (1 - outExpo(clamp(t / 0.8)))
  const sheet = back('paper', w, h, (b) => {
    paper(b, w, h)
    radial(b, w * 0.42, h * 0.36, w * 1.05, h * 0.85, [[0, 'rgba(255,238,210,0.13)'], [0.45, 'rgba(120,110,96,0.03)'], [0.75, 'rgba(0,0,0,0.3)'], [1, 'rgba(0,0,0,0.62)']])
  })
  g.drawImage(sheet, (w - w * zoom) / 2, (h - h * zoom) / 2, w * zoom, h * zoom)
  sides(s, 'grayscale(0.75) sepia(0.2) brightness(0.5) contrast(1.05)', (near) => 0.72 - 0.3 * near, 0.7)
  const box = s.shots.length ? heroRect(w, h, s.l) : null
  const lines: Stroke[] = []
  if (box) {
    const wide = w > h // в широком кадре места сверху мало: снимок меньше и ниже, чтобы поместились лучи
    const [bw, bh] = [box.w * (wide ? 0.8 : 0.9), box.h * (wide ? 0.8 : 0.9)]
    const a = clamp(t / 0.5)
    const e = outExpo(a)
    const grow = 1 + 0.04 * (1 - Math.exp(-t / 4))
    const turn = -0.035 + (1 - e) * 0.16
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h * (wide ? 0.57 : 0.5)]
    const pic = sprite(s.shots[0], { w: bw, h: bh, radius: 5 * u, border: 13 * u, shadow: 40 * u, filter: 'contrast(1.06) saturate(1.08)' })
    place(g, pic, cx, cy, (1.5 - 0.5 * e) * grow, turn, clamp(a * 5))
    // всё, что нарисовано, лежит на листе вместе со снимком: тот же поворот и тот же рост
    const at = (x: number, y: number): Pt => {
      const [c, n] = [Math.cos(-0.035) * grow, Math.sin(-0.035) * grow]
      return [cx + x * c - y * n, cy + x * n + y * c]
    }
    const [X, Y] = [bw / 2 + 30 * u, bh / 2 + 30 * u]
    const over = 26 * u // стороны выходят за углы, как у быстрой руки
    const sides4: [number, number, number, number][] = [
      [-X - over, -Y + 6 * u, X + over * 0.7, -Y - 7 * u], [X - 3 * u, -Y - over, X + 8 * u, Y + over * 0.6],
      [X + over, Y - 4 * u, -X - over * 0.5, Y + 9 * u], [-X + 4 * u, Y + over, -X - 7 * u, -Y - over * 0.8]
    ]
    sides4.forEach(([x0, y0, x1, y1], i) => {
      const part = outCubic(clamp((t - 0.38 - i * 0.13) / 0.2))
      lines.push({ pts: [at(x0, y0), at(x1, y1)], size: 8.5 * u, color: '#f3eee2', part, seed: i + 1 })
      // вторая, лёгкая обводка поверх первой
      const again = outCubic(clamp((t - 0.98 - i * 0.09) / 0.16))
      lines.push({ pts: [at(x0 * 1.012, y0 * 1.022), at(x1 * 1.018, y1 * 1.01)], size: 4 * u, color: '#f3eee2', part: again, seed: i + 9 })
    })
    // лучи у угла — цветом выделенного слова
    for (let i = 0; i < 3; i++) {
      const r = -0.18 - i * 0.6
      const [x, y] = [X + 12 * u, -Y - 14 * u]
      lines.push({
        pts: [at(x + Math.cos(r) * 26 * u, y + Math.sin(r) * 26 * u), at(x + Math.cos(r) * (88 + 22 * (i % 2)) * u, y + Math.sin(r) * (88 + 22 * (i % 2)) * u)],
        size: 11 * u, color: s.accent, part: outCubic(clamp((t - 1.12 - i * 0.05) / 0.1)), seed: 20 + i
      })
    }
  }
  if (lines.length) chalk(g, w, h, u, lines, t)
  flash(s, '#f3eee2', 0.12)
}

// Картинка под титром продолжает идти, но уже в карточке; за ней — она же, крупная и не в фокусе
const small = document.createElement('canvas')
function frame(s: Show, tmp: Ctx): void {
  const { g, w, h, u } = s
  const box = heroRect(w, h, s.l)
  const p = Math.min(s.cut ? ease(clamp(s.t / 0.7)) : 1, s.left === Infinity ? 1 : ease(clamp(s.left / 0.5)))
  if (p <= 0 || !box) return
  tmp.drawImage(g.canvas, 0, 0)
  const k = 200 / Math.max(w, h)
  small.width = Math.round(w * k)
  small.height = Math.round(h * k)
  const m = small.getContext('2d', { willReadFrequently: true }) as Ctx
  m.filter = 'blur(7px) brightness(0.74) saturate(1.5)'
  // запас по краям, чтобы размытие не подмешало пустоту
  m.drawImage(tmp.canvas, -24, -24, small.width + 48, small.height + 48)
  g.save()
  g.globalCompositeOperation = 'source-over'
  g.imageSmoothingQuality = 'high'
  const zoom = 1 + 0.08 * p
  g.drawImage(small, (w - w * zoom) / 2, (h - h * zoom) / 2, w * zoom, h * zoom)
  radial(g, w / 2, h / 2, w * 0.95, h * 0.85, [[0, 'rgba(4,5,10,0)'], [0.5, 'rgba(4,5,10,0.1)'], [1, 'rgba(4,5,10,0.62)']])
  // из записи берём середину: по краям в играх карта, чат и счётчики
  const keep = 1 - 0.26 * p
  const ratio = box.w / box.h
  const [fw, fh] = ratio > w / h ? [w * keep, (w * keep) / ratio] : [h * keep * ratio, h * keep]
  const mixTo = (a: number, b: number): number => a + (b - a) * p
  const [cw, ch] = [mixTo(w, fw), mixTo(h, fh)]
  const drift = 1 + 0.025 * (1 - Math.exp(-s.t / 4))
  const [bw, bh] = [mixTo(w, box.w) * drift, mixTo(h, box.h) * drift]
  const [cx, cy] = [w / 2, mixTo(h / 2, box.y + box.h / 2) + wave(s.t, 0.7, 0) * 4 * u * p]
  const r = 36 * u * p
  g.translate(cx, cy)
  g.save()
  g.shadowColor = 'rgba(0, 0, 0, 0.6)'
  g.shadowBlur = 70 * u * p
  g.shadowOffsetY = 26 * u * p
  g.fillStyle = '#0a0b0e'
  g.beginPath()
  g.roundRect(-bw / 2, -bh / 2, bw, bh, r)
  g.fill()
  g.restore()
  g.save()
  g.beginPath()
  g.roundRect(-bw / 2, -bh / 2, bw, bh, r)
  g.clip()
  g.filter = `brightness(${(1 + 0.16 * p).toFixed(3)}) contrast(${(1 + 0.06 * p).toFixed(3)}) saturate(${(1 + 0.18 * p).toFixed(3)})`
  g.drawImage(tmp.canvas, (w - cw) / 2, (h - ch) / 2, cw, ch, -bw / 2, -bh / 2, bw, bh)
  g.restore()
  g.globalAlpha = p
  g.strokeStyle = 'rgba(255, 255, 255, 0.85)'
  g.lineWidth = 3.5 * u
  g.beginPath()
  g.roundRect(-bw / 2, -bh / 2, bw, bh, r)
  g.stroke()
  g.restore()
}

// Слово освещает сцену: цвета вокруг уходят, остаётся его собственный свет
function glow(s: Show, tmp: Ctx): void {
  const { g, w, h } = s
  const p = Math.min(s.cut ? outCubic(clamp(s.t / 0.3)) : 1, s.left === Infinity ? 1 : clamp(s.left / 0.25))
  if (p <= 0) return
  tmp.drawImage(g.canvas, 0, 0)
  const k = 1 + 0.05 * p + 0.04 * (1 - Math.exp(-s.t / 4))
  g.save()
  g.filter = `saturate(${(1 - 0.6 * p).toFixed(3)}) brightness(${(1 - 0.12 * p).toFixed(3)}) contrast(${(1 + 0.18 * p).toFixed(3)})`
  g.drawImage(tmp.canvas, (w - w * k) / 2, (h - h * k) / 2, w * k, h * k)
  g.restore()
  const c = rgbOf(s.accent).join()
  const { w: tw, h: th } = titleSize(s.l)
  const [rx, ry] = [tw * s.l.scale * 0.75 + w * 0.22, th * s.l.scale * 0.8 + Math.min(w, h) * 0.3]
  const live = p * (0.94 + 0.06 * wave(s.t, 2.3, 0))
  g.save()
  // сначала красим то, на что падает свет, потом добавляем саму дымку
  g.globalCompositeOperation = 'soft-light'
  radial(g, s.l.x, s.l.y, rx * 1.5, ry * 1.6, [[0, `rgba(${c}, ${0.9 * live})`], [0.5, `rgba(${c}, ${0.5 * live})`], [1, `rgba(${c}, 0)`]])
  g.globalCompositeOperation = 'screen'
  radial(g, s.l.x, s.l.y, rx, ry, [[0, `rgba(${c}, ${0.42 * live})`], [0.3, `rgba(${c}, ${0.24 * live})`], [0.62, `rgba(${c}, ${0.07 * live})`], [1, `rgba(${c}, 0)`]])
  g.restore()
}
