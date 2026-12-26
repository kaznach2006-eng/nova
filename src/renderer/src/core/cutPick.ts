// Выбор объекта на холсте перед вырезанием: щелчки, маска на кадре, ход счёта.
// Живёт отдельно от панели: пока объект вырезается, можно монтировать дальше.
import { useSyncExternalStore } from 'react'
import { bus } from './appBus'
import { cutObject, pickObject, reuse, type CutPoint, type CutTarget } from './cutout'
import { layerSize, placedLayer } from './renderer'
import { matrixOf, project, type Mat3 } from './place'
import type { NovaDocument } from './document'

export interface CutPick {
  target: CutTarget
  points: CutPoint[]
  mask: HTMLImageElement | null
  box: number[] | null // рамка выбранного, доли кадра
  busy: boolean // маска считается
  error: string
  part: number | null // доля готового; null — ещё выбираем
  left?: number // сколько ещё ждать, с
}

let state: CutPick | null = null
const subs = new Set<() => void>()
function set(next: CutPick | null): void {
  state = next
  for (const f of subs) f()
}
const patch = (p: Partial<CutPick>): void => {
  if (state) set({ ...state, ...p })
}
export const cutState = (): CutPick | null => state
export const useCutPick = (): CutPick | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => state
  )

let seq = 0
async function look(): Promise<void> {
  if (!state) return
  const n = ++seq
  const { target, points } = state
  patch({ busy: true, error: '' })
  try {
    const r = await pickObject(target, points)
    const mask = r.box ? new Image() : null
    if (mask) {
      mask.src = r.mask
      await mask.decode()
    }
    if (n === seq) patch({ mask, box: r.box, busy: false })
  } catch (e) {
    if (n === seq) patch({ busy: false, error: e instanceof Error ? e.message : String(e) })
  }
}

export function openCut(target: CutTarget): void {
  if (reuse(bus.getDocument(), target)) return
  set({ target, points: [], mask: null, box: null, busy: true, error: '', part: null })
  void look()
}

export function closeCut(): void {
  seq++
  set(null)
  window.novaCutout?.release()
}

// Бегунок ушёл на другой кадр: там объект стоит иначе, выбираем заново
let moving = 0
export function moveCut(time: number): void {
  if (!state || state.part !== null || Math.abs(state.target.at - time) < 1e-3) return
  window.clearTimeout(moving)
  moving = window.setTimeout(() => {
    if (!state || state.part !== null) return
    patch({ target: { ...state.target, at: time }, points: [], mask: null })
    void look()
  }, 300)
}

export function undoPoint(): void {
  if (!state?.points.length || state.part !== null) return
  patch({ points: state.points.slice(0, -1) })
  void look()
}

export async function runCut(): Promise<void> {
  if (!state?.mask || !state.box || state.busy || state.part !== null) return
  const { target, points, box } = state
  patch({ part: 0, left: undefined, error: '' })
  let mark: { part: number; at: number } | null = null // первые проценты — загрузка нейросети, скорость считаем после них
  try {
    const { lost } = await cutObject(target, points, box, (part) => {
      const now = performance.now() / 1000
      if (part > 0.02) mark ??= { part, at: now }
      const speed = mark && now - mark.at > 4 ? (part - mark.part) / (now - mark.at) : 0
      patch({ part, left: speed > 0 ? (1 - part) / speed : undefined })
    })
    if (lost > 0.1) patch({ part: null, error: `Готово, но в ${Math.round(lost * 100)}% кадров объекта не видно: проверь эти места` })
    else set(null)
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e)
    if (text.includes('отменено')) set(null)
    else patch({ part: null, error: text })
  }
}

// ---- холст

const inverse = (m: Mat3): Mat3 => {
  const [a, b, c, d, e, f, g, h, i] = m
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d]
}

// Щелчок по холсту: точка документа → доля кадра записи
export function clickCut(doc: NovaDocument, x: number, y: number, remove: boolean): void {
  if (!state || state.part !== null) return
  const host = doc.layers.find((l) => l.id === state?.target.host)
  if (!host) return
  const s = placedLayer(doc, host)
  const { w, h } = layerSize(s)
  const [px, py] = project(inverse(matrixOf(s)), x, y)
  const [u, v] = [px / w + 0.5, py / h + 0.5]
  if (u <= 0 || v <= 0 || u >= 1 || v >= 1) return
  patch({ points: [...state.points, [+u.toFixed(4), +v.toFixed(4), remove ? 0 : 1]] })
  void look()
}

const veil = document.createElement('canvas')
const line = document.createElement('canvas')

// Всё, что не вошло, затемнено; объект обведён. px — пикселей документа в пикселе экрана
export function drawCut(ctx: CanvasRenderingContext2D, doc: NovaDocument, p: CutPick, px: number): void {
  const host = doc.layers.find((l) => l.id === p.target.host)
  if (!host || p.part !== null) return
  const s = placedLayer(doc, host)
  const { w, h } = layerSize(s)
  const m = matrixOf(s)
  const fresh = (c: HTMLCanvasElement): CanvasRenderingContext2D => {
    c.width = doc.width
    c.height = doc.height
    return c.getContext('2d') as CanvasRenderingContext2D
  }
  const v = fresh(veil)
  v.fillStyle = 'rgba(10, 11, 13, 0.68)'
  v.fillRect(0, 0, doc.width, doc.height)
  const mask = p.mask
  if (mask) {
    const put = (c: CanvasRenderingContext2D, dx: number, dy: number): void => {
      c.setTransform(m[0], m[3], m[1], m[4], m[2] + dx, m[5] + dy)
      c.drawImage(mask, -w / 2, -h / 2, w, h)
      c.setTransform(1, 0, 0, 1, 0, 0)
    }
    v.globalCompositeOperation = 'destination-out'
    put(v, 0, 0)
    const l = fresh(line)
    for (let a = 0; a < 12; a++) put(l, Math.cos((a * Math.PI) / 6) * 2 * px, Math.sin((a * Math.PI) / 6) * 2 * px)
    l.globalCompositeOperation = 'source-in'
    l.fillStyle = '#4c8dff'
    l.fillRect(0, 0, doc.width, doc.height)
    l.globalCompositeOperation = 'destination-out'
    put(l, 0, 0)
    ctx.drawImage(veil, 0, 0)
    ctx.drawImage(line, 0, 0)
  } else ctx.drawImage(veil, 0, 0)
  ctx.save()
  for (const [u, t, add] of p.points) {
    const [x, y] = project(m, (u - 0.5) * w, (t - 0.5) * h)
    ctx.beginPath()
    ctx.arc(x, y, 7 * px, 0, Math.PI * 2)
    ctx.fillStyle = add ? '#4c8dff' : '#e5484d'
    ctx.fill()
    ctx.lineWidth = 1.75 * px
    ctx.strokeStyle = '#fff'
    ctx.beginPath()
    ctx.moveTo(x - 3.5 * px, y)
    ctx.lineTo(x + 3.5 * px, y)
    if (add) {
      ctx.moveTo(x, y - 3.5 * px)
      ctx.lineTo(x, y + 3.5 * px)
    }
    ctx.stroke()
  }
  ctx.restore()
}

// Запись, из которой вырезали, удалили или сменили сцену — выбирать больше не из чего
bus.subscribe((d) => {
  if (state && state.part === null && !d.layers.some((l) => l.id === state?.target.host)) closeCut()
})
