// Переходы между клипами монтажной дорожки.
// Вход — два готовых полнокадровых холста: A (уходящий клип) и B (приходящий) + прогресс p 0..1.
// Функция чистая и детерминированная: один и тот же p всегда даёт один и тот же кадр
// (важно для офлайн-экспорта). Общий модуль для рендера, миниатюр в UI и MCP.

export type TransitionType =
  | 'dissolve'
  | 'dip'
  | 'flash'
  | 'blur'
  | 'slide'
  | 'push'
  | 'wipe'
  | 'iris'
  | 'clock'
  | 'zoom-in'
  | 'zoom-out'
  | 'whip'
  | 'spin'
  | 'glitch'
  | 'split'
  | 'burn'
  | 'roll'
  | 'snow'

// Куда движется картинка (для направленных переходов)
export type TransitionDir = 'left' | 'right' | 'up' | 'down'

export interface TransitionDef {
  type: TransitionType
  dir?: TransitionDir
}

export interface TransitionInfo {
  id: TransitionType
  name: string
  directional?: boolean
}

export const TRANSITIONS: TransitionInfo[] = [
  { id: 'dissolve', name: 'Растворение' },
  { id: 'dip', name: 'Затемнение' },
  { id: 'flash', name: 'Вспышка' },
  { id: 'blur', name: 'Размытие' },
  { id: 'slide', name: 'Наезд', directional: true },
  { id: 'push', name: 'Сдвиг', directional: true },
  { id: 'wipe', name: 'Шторка', directional: true },
  { id: 'iris', name: 'Диафрагма' },
  { id: 'clock', name: 'Часы' },
  { id: 'zoom-in', name: 'Влёт' },
  { id: 'zoom-out', name: 'Вылет' },
  { id: 'whip', name: 'Рывок камеры', directional: true },
  { id: 'spin', name: 'Вращение' },
  { id: 'glitch', name: 'Глитч' },
  { id: 'split', name: 'Негатив' },
  { id: 'burn', name: 'Засветка' },
  { id: 'roll', name: 'Срыв плёнки' },
  { id: 'snow', name: 'Снежная пелена', directional: true }
]

export const TRANSITION_DIRS: TransitionDir[] = ['left', 'right', 'up', 'down']
export const DEFAULT_TRANSITION_SEC = 0.6

export function transitionInfo(type: TransitionType | undefined): TransitionInfo {
  return TRANSITIONS.find((t) => t.id === type) ?? TRANSITIONS[0]
}

export function isTransitionType(v: unknown): v is TransitionType {
  return TRANSITIONS.some((t) => t.id === v)
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n))
const easeInOut = (p: number): number => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)
const easeIn = (p: number): number => p * p * p
const easeOut = (p: number): number => 1 - Math.pow(1 - p, 3)

// Единичный вектор направления движения
function dirVec(dir: TransitionDir | undefined): [number, number] {
  switch (dir) {
    case 'right':
      return [1, 0]
    case 'up':
      return [0, -1]
    case 'down':
      return [0, 1]
    default:
      return [-1, 0]
  }
}

// Рабочие холсты (переиспользуются; переходы не вкладываются друг в друга внутри одного вызова)
const tmpCtx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D
const tmp = tmpCtx.canvas
const smearCtx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D // первый проход смаза

function resetCtx(c: CanvasRenderingContext2D, w: number, h: number): CanvasRenderingContext2D {
  if (c.canvas.width !== w) c.canvas.width = w
  if (c.canvas.height !== h) c.canvas.height = h
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  c.filter = 'none'
  c.clearRect(0, 0, w, h)
  return c
}
const resetTmp = (w: number, h: number): CanvasRenderingContext2D => resetCtx(tmpCtx, w, h)

// Нарисовать кадр, зеркально продолженный за края (сетка 3×3). Благодаря этому при сдвиге,
// повороте и отдалении по краям не появляется чёрных полей.
// Центральная плитка рисуется последней и точно в размер — неподвижный кадр остаётся резким.
function drawMirrored(c: CanvasRenderingContext2D, src: HTMLCanvasElement, w: number, h: number): void {
  const m = c.getTransform()
  for (const [tx, ty] of TILES) {
    const centre = tx === 0 && ty === 0
    // плитка целиком за кадром — пропускаем (при сдвиге видно одну-две из девяти)
    const cx = (tx + 0.5) * w
    const cy = (ty + 0.5) * h
    const px = m.a * cx + m.c * cy + m.e
    const py = m.b * cx + m.d * cy + m.f
    const rx = (Math.abs(m.a) * w + Math.abs(m.c) * h) / 2 + 1
    const ry = (Math.abs(m.b) * w + Math.abs(m.d) * h) / 2 + 1
    if (px + rx < 0 || px - rx > w || py + ry < 0 || py - ry > h) continue
    c.save()
    c.translate(cx, cy)
    c.scale(tx === 0 ? 1 : -1, ty === 0 ? 1 : -1)
    // соседям — лёгкий нахлёст, чтобы на стыке плиток не было волосяного шва
    const o = centre ? 0 : 1
    c.drawImage(src, (-w - o) / 2, (-h - o) / 2, w + o, h + o)
    c.restore()
  }
}
const TILES: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0], [0, 0]]

// Движущийся кадр с размытием в движении: усредняем положения камеры вокруг текущего момента.
// place(c, u) задаёт трансформ для момента u (в долях перехода).
// Два прохода: сперва смазываем кадр на один короткий шаг, затем раскладываем смазанный кадр по
// крупным шагам. 8×8 = 64 положения по цене 16 — вместо отдельных «призраков» сплошной смаз.
const PASS = 8
function drawMotion(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  w: number,
  h: number,
  p: number,
  shutter: number,
  alpha: number,
  place: (c: CanvasRenderingContext2D, u: number) => void
): void {
  const at = (i: number): number => (i + 0.5) / PASS - 0.5
  const pose = (u: number): DOMMatrix => {
    smearCtx.setTransform(1, 0, 0, 1, 0, 0)
    place(smearCtx, u)
    return smearCtx.getTransform()
  }
  const back = pose(p).inverse()
  const fine = Array.from({ length: PASS }, (_, i) => back.multiply(pose(p + (shutter / PASS) * at(i))))
  const coarse = Array.from({ length: PASS }, (_, i) => pose(p + shutter * at(i)))
  const accumulate = (c: CanvasRenderingContext2D, image: HTMLCanvasElement, poses: DOMMatrix[]): void => {
    resetCtx(c, w, h)
    poses.forEach((m, i) => {
      c.setTransform(m)
      c.globalAlpha = 1 / (i + 1) // накопительное среднее: каждый следующий слой весит 1/n
      drawMirrored(c, image, w, h)
    })
  }
  accumulate(smearCtx, src, fine)
  accumulate(tmpCtx, smearCtx.canvas, coarse)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.drawImage(tmp, 0, 0)
  ctx.restore()
}

// Масштаб вокруг центра кадра
function scaleAt(c: CanvasRenderingContext2D, w: number, h: number, s: number): void {
  c.translate(w / 2, h / 2)
  c.scale(s, s)
  c.translate(-w / 2, -h / 2)
}

// Псевдослучайное число 0..1 по целому зерну (детерминированно)
function rnd(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

// Честное растворение: A·(1−p) + B·p. Суммирование ('lighter') вместо наложения двух
// полупрозрачных кадров — поэтому в середине перехода не просвечивает фон.
function mix(ctx: CanvasRenderingContext2D, a: HTMLCanvasElement, b: HTMLCanvasElement, p: number): void {
  ctx.save()
  ctx.globalAlpha = 1 - p
  ctx.drawImage(a, 0, 0)
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = p
  ctx.drawImage(b, 0, 0)
  ctx.restore()
}

// Показать B сквозь мягкую маску поверх A. paintMask рисует альфу маски в кадре.
function reveal(
  ctx: CanvasRenderingContext2D,
  a: HTMLCanvasElement,
  b: HTMLCanvasElement,
  w: number,
  h: number,
  paintMask: (c: CanvasRenderingContext2D) => void
): void {
  // A вырезаем той же маской, B добавляем сложением — прозрачные места клипов не двоятся
  const c = resetTmp(w, h)
  c.drawImage(a, 0, 0)
  c.globalCompositeOperation = 'destination-out'
  paintMask(c)
  ctx.drawImage(tmp, 0, 0)
  const c2 = resetTmp(w, h)
  c2.drawImage(b, 0, 0)
  c2.globalCompositeOperation = 'destination-in'
  paintMask(c2)
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.drawImage(tmp, 0, 0)
  ctx.restore()
}

// Канальный сдвиг (RGB-split) + сдвиг горизонтальных полос
function drawGlitch(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  w: number,
  h: number,
  amount: number,
  seed: number
): void {
  const shift = amount * w * 0.035
  const channels: [string, number][] = [
    ['#ff0000', -shift],
    ['#00ff00', 0],
    ['#0000ff', shift]
  ]
  const bands = 9
  for (const [color, dx] of channels) {
    const c = resetTmp(w, h)
    // чёрная подложка: иначе прозрачные места после умножения на цвет канала стали бы белыми
    c.fillStyle = '#000000'
    c.fillRect(0, 0, w, h)
    let y = 0
    for (let i = 0; i < bands; i++) {
      const bh = i === bands - 1 ? h - y : Math.max(1, Math.round((h / bands) * (0.5 + rnd(seed * 31 + i))))
      if (y >= h) break
      const hh = Math.min(bh, h - y)
      // двигаем не все полосы: часть кадра остаётся на месте, иначе теряется читаемость
      const r = rnd(seed * 17 + i * 5)
      const off = r > 0.45 ? (rnd(seed * 7 + i * 3) - 0.5) * 2 * amount * w * 0.16 : 0
      c.drawImage(src, 0, y, w, hh, off + dx, y, w, hh)
      // вернуть ушедший за край кусок с другой стороны, чтобы не было дыр
      const o = off + dx
      if (o !== 0) c.drawImage(src, 0, y, w, hh, o > 0 ? o - w : o + w, y, w, hh)
      y += hh
    }
    c.globalCompositeOperation = 'multiply'
    c.fillStyle = color
    c.fillRect(0, 0, w, h)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(tmp, 0, 0)
    ctx.restore()
  }
}

// Плёнка засвечена: тёплый свет наползает с края, выбеливает кадр на склейке и уходит в другую сторону.
// Пятно света — от белого через жёлтый и оранжевый к тёмно-красному краю, как на настоящей плёнке
const BURN: [number, string][] = [[0, '255,250,236'], [0.22, '255,226,150'], [0.42, '255,150,44'], [0.66, '224,52,16'], [0.86, '96,8,10']]
const SPOTS = [ // где стоит пятно, насколько вытянуто, размер, когда загорается
  { x: 0.02, y: 0.3, tall: 1.5, size: 1.05, at: 0 },
  { x: 0.2, y: 0.92, tall: 0.8, size: 0.85, at: 0.1 },
  { x: 0.62, y: 0.06, tall: 0.75, size: 0.8, at: 0.2 },
  { x: 1.02, y: 0.62, tall: 1.6, size: 1.1, at: 0.24 }
]
const BURN_CUT = 0.46
function drawBurn(ctx: CanvasRenderingContext2D, a: HTMLCanvasElement, b: HTMLCanvasElement, w: number, h: number, p: number): void {
  const heat = p < BURN_CUT ? easeIn(p / BURN_CUT) : 1 - easeOut((p - BURN_CUT) / (1 - BURN_CUT))
  ctx.save()
  ctx.filter = `brightness(${(1 + heat * 0.9).toFixed(3)}) contrast(${(1 - heat * 0.2).toFixed(3)}) sepia(${(heat * 0.45).toFixed(3)})`
  scaleAt(ctx, w, h, 1 + heat * 0.03)
  ctx.drawImage(p < BURN_CUT ? a : b, 0, 0)
  ctx.restore()
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  for (const s of SPOTS) {
    const u = clamp01((p - s.at * 0.6) / 0.86)
    const k = Math.sin(u * Math.PI) ** 1.4
    if (k < 0.01) continue
    ctx.save()
    ctx.translate((s.x + (u - 0.5) * 0.34) * w, (s.y + (u - 0.5) * 0.1) * h)
    const r = Math.max(w, h) * 0.62 * s.size * (0.35 + 0.65 * k)
    ctx.scale(r, r * s.tall)
    const f = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    // пока света мало, видны только красные края, белая середина разгорается последней
    for (const [at, color] of BURN) f.addColorStop(at, `rgba(${color},${clamp01(k * (0.55 + at * 0.75)).toFixed(3)})`)
    f.addColorStop(1, 'rgba(60,0,8,0)')
    ctx.fillStyle = f
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = heat ** 2 * 0.92
  ctx.fillStyle = '#fff3da'
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

// Плёнку сорвало с зубьев: кадры проскакивают вниз, между ними чёрная межкадровая полоса, новый встаёт с отскоком
const ROLL = 3 // сколько кадров проскочит
const rollAt = (u: number): number => {
  const v = clamp01(u)
  if (v < 0.1) return -0.012 * Math.sin((v / 0.1) * Math.PI) // дёрнулась назад перед срывом
  const s = clamp01((v - 0.1) / 0.62)
  if (s < 1) return ROLL * easeInOut(s) + 0.05 * s * s
  const t = (v - 0.72) / 0.28
  return ROLL + 0.05 * Math.cos(t * Math.PI * 2.5) * (1 - t) ** 2
}
function drawRoll(ctx: CanvasRenderingContext2D, a: HTMLCanvasElement, b: HTMLCanvasElement, w: number, h: number, p: number): void {
  const gap = h * 0.055
  const pitch = h + gap
  const shutter = 0.03
  const [from, to] = [rollAt(p - shutter / 2), rollAt(p + shutter / 2)]
  const run = Math.abs(to - from) * pitch
  const n = Math.max(1, Math.min(14, Math.ceil(run / (h * 0.008))))
  const step = run / n
  // шаг смаза прячем сжатием по высоте: копии не читаются лесенкой
  const low = Math.max(24, Math.round(h / Math.max(1, step)))
  const soft = step > 3
  const pics = [a, b].map((src, i) => {
    if (!soft) return src
    const c = resetCtx(i ? smearCtx : tmpCtx, w, low)
    c.imageSmoothingQuality = 'high'
    c.drawImage(src, 0, 0, w, low)
    return c.canvas
  })
  const sway = Math.sin(p * 40) * Math.sin(p * Math.PI) * w * 0.006
  ctx.save()
  for (let i = 0; i < n; i++) {
    const at = from + ((to - from) * (i + 0.5)) / n
    ctx.globalAlpha = 1 / (i + 1)
    ctx.fillStyle = '#050403'
    for (let f = Math.floor(at); f <= Math.floor(at) + 1; f++) {
      const y = (at - f) * pitch
      // полоса закрашивается отдельно: чёрное под кадром при усреднении затемнило бы его
      ctx.fillRect(0, y + h, w, gap)
      if (y >= h || y <= -h) continue
      // боковое дрожание не должно открыть край кадра
      const wide = w * (1 + 0.014 * Math.sin(p * Math.PI))
      ctx.drawImage(pics[f >= 2 ? 1 : 0], 0, 0, w, soft ? low : h, (w - wide) / 2 + sway, y, wide, h)
    }
  }
  ctx.restore()
  // в проекторе мелькает лампа
  const lamp = Math.sin(p * Math.PI) ** 2
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  ctx.globalAlpha = lamp * (0.1 + 0.12 * rnd(Math.floor(p * 14) + 5))
  ctx.fillStyle = '#ffc98a'
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

// Метель налетает на камеру: хлопья летят по ветру, в середине всё белое, под пеленой меняется клип
const FLAKES = 420
let flake: HTMLCanvasElement | null = null
function flakeSprite(): HTMLCanvasElement {
  if (flake) return flake
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const f = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  for (const [at, a] of [[0, 1], [0.28, 0.85], [0.6, 0.28], [1, 0]]) f.addColorStop(at, `rgba(246,250,255,${a})`)
  g.fillStyle = f
  g.fillRect(0, 0, 64, 64)
  return (flake = c)
}
function drawSnow(ctx: CanvasRenderingContext2D, a: HTMLCanvasElement, b: HTMLCanvasElement, w: number, h: number, p: number, dx: number, dy: number): void {
  const storm = Math.sin(p * Math.PI)
  const m = clamp01((p - 0.44) / 0.12)
  // кадр чуть сносит ветром и он холодеет
  const c = resetTmp(w, h)
  mix(c, a, b, m)
  ctx.save()
  ctx.filter = `saturate(${(1 - storm * 0.55).toFixed(3)}) brightness(${(1 + storm * 0.25).toFixed(3)})`
  scaleAt(ctx, w, h, 1 + storm * 0.05)
  ctx.translate(dx * storm * w * 0.012, dy * storm * h * 0.012)
  ctx.drawImage(tmp, 0, 0)
  ctx.restore()
  const sprite = flakeSprite()
  const side = Math.max(w, h)
  const wrap = (v: number, len: number, pad: number): number => ((((v + pad) % (len + pad * 2)) + len + pad * 2) % (len + pad * 2)) - pad
  // ветер дует по направлению перехода и всегда немного вниз
  const [vx, vy] = [dx || 0.25, dy || 0.3]
  const turn = Math.atan2(vy, vx)
  ctx.save()
  // клубы пелены: крупные мягкие пятна
  for (let i = 0; i < 16; i++) {
    const r = side * (0.45 + rnd(i + 900) * 0.4)
    const run = p * (1.1 + rnd(i + 40) * 0.7)
    const x = wrap(rnd(i + 1) * w + vx * run * side, w, r * 0.6)
    const y = wrap(rnd(i + 60) * h + vy * run * side, h, r * 0.6)
    ctx.globalAlpha = clamp01(storm * 1.25 - rnd(i + 200) * 0.45) * 0.55
    ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2)
  }
  ctx.globalAlpha = clamp01((storm - 0.35) / 0.6) ** 1.6 * 0.97
  ctx.fillStyle = '#eef4fb'
  ctx.fillRect(0, 0, w, h)
  // хлопья: ближние крупнее, быстрее и вытянуты по ветру
  for (let i = 0; i < FLAKES; i++) {
    const near = rnd(i + 3000) ** 3
    const born = rnd(i + 5000) * 0.85
    const seen = clamp01((storm - born) / 0.15)
    if (seen <= 0) continue
    const r = side * (0.0022 + near * 0.016)
    const run = p * (0.7 + near * 2.4)
    const x = wrap(rnd(i + 7000) * w + vx * run * side + Math.sin(p * 9 + i) * r * 2, w, r * 6)
    const y = wrap(rnd(i + 9000) * h + vy * run * side + Math.cos(p * 7 + i * 2) * r * 2, h, r * 6)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(turn)
    ctx.globalAlpha = seen * (0.95 - near * 0.4)
    ctx.drawImage(sprite, -r * (1.6 + near * 2.2), -r, r * (3.2 + near * 4.4), r * 2)
    ctx.restore()
  }
  ctx.restore()
}

// Отрисовать кадр перехода на ctx (ctx должен быть чистым — рисуем в изоляции).
export function drawTransition(
  ctx: CanvasRenderingContext2D,
  a: HTMLCanvasElement,
  b: HTMLCanvasElement,
  w: number,
  h: number,
  progress: number,
  def: TransitionDef
): void {
  const p = clamp01(progress)
  // края точные: на p=0 — ровно A, на p=1 — ровно B (без субпиксельного «дрожания» на стыке)
  if (p <= 0) {
    ctx.drawImage(a, 0, 0)
    return
  }
  if (p >= 1) {
    ctx.drawImage(b, 0, 0)
    return
  }
  const [dx, dy] = dirVec(def.dir)

  switch (def.type) {
    case 'dip':
    case 'flash': {
      const color = def.type === 'dip' ? '#000000' : '#ffffff'
      ctx.drawImage(p < 0.5 ? a : b, 0, 0)
      ctx.save()
      // вспышка бьёт резко и гаснет плавно; затемнение симметрично
      const k = def.type === 'flash' ? (p < 0.5 ? easeIn(p * 2) : 1 - easeOut((p - 0.5) * 2)) : 1 - Math.abs(p * 2 - 1)
      ctx.globalAlpha = clamp01(k)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
      return
    }
    case 'blur': {
      const r = Math.sin(p * Math.PI) * Math.min(w, h) * 0.045
      const c = resetTmp(w, h)
      mix(c, a, b, clamp01((p - 0.25) * 2))
      ctx.save()
      ctx.filter = r > 0.2 ? `blur(${r.toFixed(2)}px)` : 'none'
      // чуть увеличиваем кадр, чтобы размытые края не уходили в прозрачность
      const s = 1 + (r * 4) / Math.min(w, h)
      scaleAt(ctx, w, h, s)
      ctx.drawImage(tmp, 0, 0)
      ctx.restore()
      return
    }
    case 'slide': {
      const e = easeInOut(p)
      ctx.drawImage(a, dx * e * w * 0.25, dy * e * h * 0.25) // уходящий отъезжает медленнее — глубина
      ctx.save()
      ctx.globalAlpha = e * 0.45
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
      ctx.drawImage(b, -dx * (1 - e) * w, -dy * (1 - e) * h)
      return
    }
    case 'push': {
      const e = easeInOut(p)
      ctx.drawImage(a, Math.round(dx * e * w), Math.round(dy * e * h))
      ctx.drawImage(b, Math.round(dx * e * w) - dx * w, Math.round(dy * e * h) - dy * h)
      return
    }
    case 'wipe': {
      const e = easeInOut(p)
      const soft = 0.06
      // фронт идёт вдоль направления; координата 0 — край, с которого открывается B
      const front = e * (1 + soft)
      reveal(ctx, a, b, w, h, (c) => {
        const x0 = dx < 0 ? w : 0
        const y0 = dy < 0 ? h : 0
        const g = c.createLinearGradient(x0, y0, x0 + dx * w, y0 + dy * h)
        g.addColorStop(clamp01(front - soft), 'rgba(0,0,0,1)')
        g.addColorStop(clamp01(front), 'rgba(0,0,0,0)')
        c.fillStyle = g
        c.fillRect(0, 0, w, h)
      })
      return
    }
    case 'iris': {
      const e = easeInOut(p)
      const R = (Math.hypot(w, h) / 2) * 1.08
      const r1 = Math.max(0.01, e * R)
      const r0 = Math.max(0, r1 - R * 0.07)
      reveal(ctx, a, b, w, h, (c) => {
        const g = c.createRadialGradient(w / 2, h / 2, r0, w / 2, h / 2, r1)
        g.addColorStop(0, 'rgba(0,0,0,1)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        c.fillStyle = g
        c.fillRect(0, 0, w, h)
      })
      return
    }
    case 'clock': {
      const e = easeInOut(p)
      const R = Math.hypot(w, h)
      reveal(ctx, a, b, w, h, (c) => {
        c.fillStyle = '#000000'
        c.beginPath()
        c.moveTo(w / 2, h / 2)
        c.arc(w / 2, h / 2, R, -Math.PI / 2, -Math.PI / 2 + e * Math.PI * 2)
        c.closePath()
        c.fill()
      })
      return
    }
    case 'zoom-in':
    case 'zoom-out': {
      // Камера непрерывно летит вперёд (или назад): A разгоняется, B подхватывает скорость и тормозит.
      const k = 2.4
      const sign = def.type === 'zoom-in' ? 1 : -1
      const scaleA = (u: number): number => Math.pow(k, sign * easeIn(clamp01(u * 1.7)))
      const scaleB = (u: number): number => Math.pow(k, -sign * (1 - easeOut(clamp01((u - 0.41) * 1.7))))
      const m = clamp01((p - 0.42) / 0.16)
      const speed = Math.sin(p * Math.PI) * 0.09
      if (m < 1) drawMotion(ctx, a, w, h, p, speed, 1, (c, u) => scaleAt(c, w, h, scaleA(u)))
      if (m > 0) drawMotion(ctx, b, w, h, p, speed, m, (c, u) => scaleAt(c, w, h, scaleB(u)))
      return
    }
    case 'whip': {
      const move = (u: number): number => easeIn(clamp01(u * 1.8))
      const land = (u: number): number => 1 - easeOut(clamp01((u - 0.44) * 1.8))
      const m = clamp01((p - 0.45) / 0.1)
      const speed = Math.sin(p * Math.PI) * 0.12
      if (m < 1)
        drawMotion(ctx, a, w, h, p, speed, 1, (c, u) => c.translate(dx * move(u) * w, dy * move(u) * h))
      if (m > 0)
        drawMotion(ctx, b, w, h, p, speed, m, (c, u) => c.translate(-dx * land(u) * w, -dy * land(u) * h))
      return
    }
    case 'spin': {
      const rot = (c: CanvasRenderingContext2D, ang: number, s: number): void => {
        c.translate(w / 2, h / 2)
        c.rotate(ang)
        c.scale(s, s)
        c.translate(-w / 2, -h / 2)
      }
      const A = (u: number): number => easeIn(clamp01(u * 1.7))
      const B = (u: number): number => 1 - easeOut(clamp01((u - 0.41) * 1.7))
      const m = clamp01((p - 0.44) / 0.12)
      const speed = Math.sin(p * Math.PI) * 0.1
      if (m < 1)
        drawMotion(ctx, a, w, h, p, speed, 1, (c, u) => rot(c, (A(u) * Math.PI) / 2, 1 + A(u) * 0.35))
      if (m > 0)
        drawMotion(ctx, b, w, h, p, speed, m, (c, u) => rot(c, (-B(u) * Math.PI) / 2, 1 + B(u) * 0.35))
      return
    }
    case 'glitch': {
      const step = Math.floor(p * 12) // рывки «ступеньками», а не плавный дрейф
      const amount = Math.sin(clamp01((step + 0.5) / 12) * Math.PI)
      const showB = p > 0.5 ? rnd(step + 3) > 0.12 : rnd(step + 3) > 0.88
      drawGlitch(ctx, showB ? b : a, w, h, amount, step + 1)
      return
    }
    case 'split': {
      // Половины кадра по очереди вспыхивают негативом, и каждая вспышка приносит новый клип
      const HALF = 0.5
      const parts = [0, 1].map((side) => {
        const u = clamp01(p / 0.72 - side * 0.39) // вторая половина догоняет первую
        return { side, next: u >= HALF, neg: u > 0.12 && u < 0.9, k: Math.sin(clamp01(u) * Math.PI) }
      })
      for (const { side, next, neg, k } of parts) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(side ? Math.round(w / 2) : 0, 0, side ? w - Math.round(w / 2) : Math.round(w / 2), h)
        ctx.clip()
        if (neg) ctx.filter = 'invert(1) grayscale(1) contrast(1.35)'
        scaleAt(ctx, w, h, 1 + k * 0.12) // толчок камеры под вспышку
        ctx.drawImage(next ? b : a, 0, 0)
        ctx.restore()
      }
      return
    }
    case 'burn':
      return drawBurn(ctx, a, b, w, h, p)
    case 'roll':
      return drawRoll(ctx, a, b, w, h, p)
    case 'snow':
      return drawSnow(ctx, a, b, w, h, p, dx, dy)
    case 'dissolve':
    default:
      mix(ctx, a, b, p)
  }
}
