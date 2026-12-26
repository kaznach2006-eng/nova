// Магнит на холсте: края и середина слоя, который тащат, прилипают к краям и серединам остальных слоёв и кадра.
import type { Layer, NovaDocument } from './document'
import { isUnseen } from './document'
import { timingAlpha } from './anim'
import { layerHandles, placedLayer } from './renderer'
import { groupOf } from './place'

interface Span {
  x: [number, number]
  y: [number, number]
}
export interface SnapLines {
  x: number[]
  y: number[]
}

const seen = (doc: NovaDocument, l: Layer): boolean =>
  l.visible !== false && !isUnseen(l) && !l.air && timingAlpha(l, doc.time, doc.duration) !== null

function spanOf(doc: NovaDocument, layers: Layer[]): Span | null {
  const pts = layers.map((l) => placedLayer(doc, l)).filter((l) => l.opacity > 0).flatMap((l) => layerHandles(l).corners)
  if (!pts.length) return null
  const [xs, ys] = [pts.map((p) => p.x), pts.map((p) => p.y)]
  return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] }
}

const three = ([a, b]: [number, number]): number[] => [a, (a + b) / 2, b]

// Что едет вместе со слоем: он сам, его группа и все, кто к нему привязан
function riders(doc: NovaDocument, id: string): Set<string> {
  const all = new Set(groupOf(doc.layers, id))
  for (let grown = true; grown; ) {
    grown = false
    for (const l of doc.layers)
      if (l.parent && all.has(l.parent) && !all.has(l.id)) {
        all.add(l.id)
        grown = true
      }
  }
  return all
}

// Готовится один раз, в начале перетаскивания: остальные слои в это время стоят.
// x, y — где слой сейчас; reach — на сколько px кадра действует магнит. Возвращает новое место и линии, к которым прилипло.
export function snapper(doc: NovaDocument, id: string, at: { x: number; y: number }): (x: number, y: number, reach: number) => { x: number; y: number; lines: SnapLines } {
  const mine = riders(doc, id)
  const me = doc.layers.find((l) => l.id === id)
  const group = me?.kind === 'null' && me.folded ? doc.layers.filter((l) => mine.has(l.id) && seen(doc, l)) : me && me.kind !== 'null' ? [me] : []
  const span = spanOf(doc, group)
  const own = {
    x: span ? three(span.x).map((v) => v - at.x) : [0],
    y: span ? three(span.y).map((v) => v - at.y) : [0]
  }
  const to: SnapLines = { x: [doc.width / 2, 0, doc.width], y: [doc.height / 2, 0, doc.height] }
  for (const l of doc.layers) {
    if (mine.has(l.id) || !seen(doc, l)) continue
    const s = spanOf(doc, [l])
    if (!s) continue
    to.x.push(...three(s.x))
    to.y.push(...three(s.y))
  }
  const axis = (v: number, k: 'x' | 'y', reach: number): { v: number; lines: number[] } => {
    let best = Infinity
    for (const o of own[k]) for (const t of to[k]) if (Math.abs(t - v - o) < Math.abs(best)) best = t - v - o
    if (Math.abs(best) > reach) return { v, lines: [] }
    const put = v + best
    // совпало сразу несколько краёв — показываем все линии
    const lines = to[k].filter((t) => own[k].some((o) => Math.abs(put + o - t) < 0.5))
    return { v: put, lines: [...new Set(lines.map((t) => +t.toFixed(1)))] }
  }
  return (x, y, reach) => {
    const [ax, ay] = [axis(x, 'x', reach), axis(y, 'y', reach)]
    return { x: ax.v, y: ay.v, lines: { x: ax.lines, y: ay.lines } }
  }
}
