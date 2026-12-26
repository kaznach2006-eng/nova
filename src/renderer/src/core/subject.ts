// Персонаж и фон клипа по отдельности: персонаж вырезан (cutout.ts), поэтому фон можно размыть, затемнить, обесцветить,
// убрать совсем, а камеру провести так, что персонаж движется отдельно от фона.
// Кадр собирается в размере записи до остальной обработки: маска, цветокор, переходы и наезд работают поверх как обычно.
import type { Layer } from './document'

export const MOVES = ['in', 'out', 'left', 'right'] as const
export type SubjectMove = (typeof MOVES)[number]

export interface SubjectLook {
  gone?: boolean // фона нет, под персонажем видны нижние слои
  blur?: number // 0..1
  dim?: number // 0..1, 1 — чёрный фон
  gray?: number // 0..1
  fit?: number // 0..1, персонаж без фона берёт цвет и свет того, что под ним, и отбрасывает тень
  light?: number // 0..1, светлее только сам персонаж
  move?: SubjectMove // объёмный пролёт на весь клип
  power?: number // сила пролёта, 0..1
}
export interface Subject extends SubjectLook {
  file: string // запись, из которой вырезали
  src: string // персонаж на прозрачном фоне: отрезок записи с секунды from
  from: number
  length: number
  box: [number, number, number, number] // где он стоял, доли кадра: слева, сверху, справа, снизу
}

export const PLAIN: Required<Omit<SubjectLook, 'move'>> & { move?: SubjectMove } = { gone: false, blur: 0, dim: 0, gray: 0, fit: 0, light: 0, move: undefined, power: 0.6 }

const part = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d)
export function cleanSubject(s: Subject): Subject {
  return {
    ...s,
    gone: !!s.gone,
    blur: part(s.blur, 0),
    dim: part(s.dim, 0),
    gray: part(s.gray, 0),
    fit: part(s.fit, 0),
    light: part(s.light, 0),
    move: s.move && MOVES.includes(s.move) ? s.move : undefined,
    power: part(s.power, PLAIN.power)
  }
}

export const subjectOn = (l: Layer): boolean => {
  const s = l.subject
  return !!s && s.file === l.src && !!(s.gone || s.blur || s.dim || s.gray || s.light || s.move)
}

// Сдвиг и рост персонажа и фона. k — доля клипа, 0..1. Ближнее движется сильнее дальнего, как при настоящем проезде камеры.
interface Shift {
  scale: number
  dx: number // доли ширины
}
export function parallax(s: SubjectLook, k: number): { near: Shift; far: Shift } {
  const p = s.power ?? PLAIN.power
  const t = Math.max(0, Math.min(1, k))
  const e = (t + t * t * (3 - 2 * t)) / 2 // почти ровный ход с мягкими краями
  if (s.move === 'in' || s.move === 'out') {
    const f = s.move === 'in' ? e : 1 - e
    return { near: { scale: 1 + 0.27 * p * f, dx: 0 }, far: { scale: 1 + 0.1 * p * f, dx: 0 } }
  }
  if (s.move === 'left' || s.move === 'right') {
    const side = (s.move === 'left' ? 1 : -1) * (e * 2 - 1)
    return { near: { scale: 1 + 0.06 * p, dx: side * 0.07 * p }, far: { scale: 1 + 0.1 * p, dx: side * 0.025 * p } }
  }
  return { near: { scale: 1, dx: 0 }, far: { scale: 1, dx: 0 } }
}

const make = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas')
  return [c, c.getContext('2d') as CanvasRenderingContext2D]
}
const size = (c: HTMLCanvasElement, x: CanvasRenderingContext2D, w: number, h: number): void => {
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
  } else {
    x.setTransform(1, 0, 0, 1, 0, 0)
    x.globalCompositeOperation = 'source-over'
    x.filter = 'none'
    x.clearRect(0, 0, w, h)
  }
  x.imageSmoothingQuality = 'high'
}

let levels: [HTMLCanvasElement, CanvasRenderingContext2D][] | null = null
let cover: [HTMLCanvasElement, CanvasRenderingContext2D] | null = null
// Кадр без персонажа и полосы px вокруг него. Маска копится отдельно и вычитается один раз:
// если стирать кадр по чуть-чуть, почти прозрачные пиксели округляются и вокруг персонажа проступает линия.
function without(to: [HTMLCanvasElement, CanvasRenderingContext2D], frame: CanvasImageSource, object: CanvasImageSource, w: number, h: number, px: number): void {
  const [mask, m] = (cover ??= make())
  size(mask, m, w, h)
  m.filter = `blur(${Math.max(1, Math.round(px))}px)`
  for (let i = 0; i < 6; i++) m.drawImage(object, 0, 0, w, h)
  m.filter = 'none'
  const [c, x] = to
  size(c, x, w, h)
  x.drawImage(frame, 0, 0, w, h)
  x.globalCompositeOperation = 'destination-out'
  x.drawImage(mask, 0, 0)
  x.globalCompositeOperation = 'source-over'
}

// Фон без персонажа: на его месте — цвета вокруг, от крупных пятен к мелким. Нужен, чтобы за размытым фоном
// и за сдвинувшимся персонажем не осталось его двойника.
function plate(frame: CanvasImageSource, object: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  levels ??= Array.from({ length: 10 }, make)
  const side = Math.min(w, h)
  // цвета берём подальше от контура: на самом краю пиксели смешаны с персонажем
  without(levels[0], frame, object, w, h, side / 150)
  let n = 0
  let [cw, ch] = [w, h]
  while (n < levels.length - 1 && Math.min(cw, ch) > 6) {
    const from = levels[n][0]
    n++
    cw = Math.max(2, Math.round(cw / 2))
    ch = Math.max(2, Math.round(ch / 2))
    const [c, x] = levels[n]
    size(c, x, cw, ch)
    x.drawImage(from, 0, 0, cw, ch)
  }
  // самый мелкий уровень доводим до непрозрачного, дальше каждый следующий ложится на растянутый предыдущий
  const [last, lx] = levels[n]
  for (let i = 0; i < 5; i++) lx.drawImage(last, 0, 0)
  for (let i = n - 1; i >= 1; i--) {
    const [c, x] = levels[i]
    x.globalCompositeOperation = 'destination-over'
    x.drawImage(levels[i + 1][0], 0, 0, c.width, c.height)
    x.globalCompositeOperation = 'source-over'
  }
  // а сам фон остаётся настоящим почти до контура
  without(levels[0], frame, object, w, h, side / 450)
  const [c0, x0] = levels[0]
  x0.globalCompositeOperation = 'destination-over'
  x0.drawImage(levels[1][0], 0, 0, w, h)
  x0.globalCompositeOperation = 'source-over'
  return c0
}

// Свет места, куда встал персонаж: то, что под клипом, крупными пятнами и в координатах самого клипа
const AMB = 48
export function ambient(under: HTMLCanvasElement, docW: number, docH: number, l: Layer, w: number, h: number): HTMLCanvasElement {
  const k = AMB / Math.max(w, h)
  const [cw, ch] = [Math.max(4, Math.round(w * k)), Math.max(4, Math.round(h * k))]
  const [raw, r] = make()
  size(raw, r, cw, ch)
  r.imageSmoothingQuality = 'high'
  r.setTransform(cw / w, 0, 0, ch / h, 0, 0)
  r.translate(w / 2, h / 2)
  r.scale(1 / (l.scale || 1), 1 / (l.scale || 1))
  r.rotate((-l.rotation * Math.PI) / 180)
  r.translate(-l.x, -l.y)
  r.drawImage(under, 0, 0, docW, docH)
  const [c, x] = make()
  size(c, x, cw, ch)
  x.filter = 'blur(2.5px)'
  x.drawImage(raw, 0, 0)
  x.filter = 'none'
  return c
}

const rooms: [HTMLCanvasElement, CanvasRenderingContext2D][] = []
// Персонаж из чужой съёмки на новом месте: общий тон и яркость от фона, свет фона на контуре, тень на земле
function settleIn(out: CanvasRenderingContext2D, w: number, h: number, amb: HTMLCanvasElement, k: number, feet: number | null, put: (c: CanvasRenderingContext2D, squash?: number) => void): void {
  while (rooms.length < 2) rooms.push(make())
  const [[body, b], [rim, r]] = rooms
  size(body, b, w, h)
  size(rim, r, w, h)
  const side = Math.min(w, h)
  if (feet !== null) {
    // широкая мягкая тень и плотная у самых подошв
    for (const [squash, blur, a] of [[0.2, 0.02, 0.62], [0.05, 0.007, 0.95]] as const) {
      out.save()
      out.globalAlpha = a * k
      out.filter = `brightness(0) blur(${(side * blur).toFixed(1)}px)`
      put(out, squash)
      out.restore()
    }
  }
  put(b)
  b.imageSmoothingQuality = r.imageSmoothingQuality = 'high'
  b.globalCompositeOperation = 'soft-light'
  // тёмный фон не должен гасить лицо: берём только перепады света по фигуре
  b.globalAlpha = 0.28 * k
  b.drawImage(amb, 0, 0, w, h)
  b.globalCompositeOperation = 'color'
  b.globalAlpha = 0.42 * k
  b.drawImage(amb, 0, 0, w, h)
  // свет фона заходит на край фигуры: от контура внутрь
  put(r)
  r.globalCompositeOperation = 'destination-out'
  r.filter = `blur(${(side * 0.005).toFixed(1)}px)`
  put(r)
  r.filter = 'none'
  r.globalCompositeOperation = 'source-in'
  r.filter = 'contrast(1.7)' // светят только яркие места: окна, небо, фонари
  r.drawImage(amb, 0, 0, w, h)
  r.filter = 'none'
  r.globalCompositeOperation = 'source-over'
  b.globalCompositeOperation = 'screen'
  b.globalAlpha = 0.9 * k
  b.drawImage(rim, 0, 0)
  b.globalAlpha = 1
  b.globalCompositeOperation = 'destination-in'
  put(b)
  b.globalCompositeOperation = 'source-over'
  out.drawImage(body, 0, 0)
}

// Собрать кадр клипа: frame — запись, object — персонаж того же размера (null — в этом месте его нет).
// only — один персонаж, но на своём месте с учётом пролёта: так он встаёт перед титром.
export function composeSubject(out: CanvasRenderingContext2D, w: number, h: number, frame: CanvasImageSource | null, object: CanvasImageSource | null, s: SubjectLook & Pick<Subject, 'box'>, k: number, only = false, amb: HTMLCanvasElement | null = null): void {
  out.imageSmoothingQuality = 'high'
  const alone = only || !!s.gone
  if (!object) {
    if (frame && !alone) out.drawImage(frame, 0, 0, w, h)
    return
  }
  const { near, far } = parallax(s, k)
  // растут оба вокруг ног персонажа: земля под ним не уезжает
  const ax = ((s.box[0] + s.box[2]) / 2) * w
  const ay = Math.min(1, s.box[3] > 0.97 ? 1 : s.box[3]) * h
  // голова не уходит за верх кадра: вся картинка опускается, пока фону хватает запаса сверху
  const drop = Math.min((ay - s.box[1] * h) * (near.scale - 1) * 0.9, ay * (far.scale - 1))
  // и вбок фон не сдвигается дальше своего края
  far.dx = Math.max(-(1 - ax / w) * (far.scale - 1), Math.min((ax / w) * (far.scale - 1), far.dx))
  const put = (img: CanvasImageSource, m: Shift): void => {
    out.save()
    out.translate(ax + m.dx * w, ay + drop)
    out.scale(m.scale, m.scale)
    out.drawImage(img, -ax, -ay, w, h)
    out.restore()
  }
  if (!alone && frame) {
    const back = s.blur || s.move ? plate(frame, object, w, h) : frame
    const px = (s.blur ?? 0) * Math.min(w, h) * 0.022
    const parts = [px > 0.3 ? `blur(${px.toFixed(1)}px)` : '', s.gray ? `grayscale(${s.gray})` : '', s.dim ? `brightness(${(1 - s.dim).toFixed(3)})` : ''].filter(Boolean)
    // край кадра при размытии светлеет от прозрачности за ним, поэтому снизу лежит неразмытый
    if (px > 0.3) {
      out.filter = parts.slice(1).join(' ') || 'none'
      put(back, far)
    }
    out.filter = parts.join(' ') || 'none'
    put(back, far)
    out.filter = 'none'
  }
  if (amb && s.gone && s.fit) {
    const light = s.light ? `brightness(${(1 + s.light).toFixed(3)})` : 'none'
    settleIn(out, w, h, amb, s.fit, !only && s.box[3] < 0.97 ? ay : null, (c, squash) => {
      c.save()
      if (c.filter === 'none' && c.globalCompositeOperation === 'source-over') c.filter = light
      c.translate(ax + near.dx * w, ay + drop)
      if (squash) c.transform(1, 0, 1.4, 1, 0, 0) // тень чуть ложится в сторону
      c.scale(near.scale, near.scale * (squash ?? 1))
      c.drawImage(object, -ax, -ay, w, h)
      c.restore()
    })
    return
  }
  if (s.light) out.filter = `brightness(${(1 + s.light).toFixed(3)})`
  put(object, near)
  out.filter = 'none'
}
