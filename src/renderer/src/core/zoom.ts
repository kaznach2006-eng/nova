// Движение камеры внутри клипа: плавный наезд или отъезд на всю длину и резкий рывок в точке.
// Пишется обычными ключами масштаба, поэтому дальше его можно править на таймлайне.
import { sampleProp, upsertKey } from './anim'
import type { Keyframe, Layer, NovaDocument } from './document'

export type ZoomKind = 'in' | 'out' | 'punch' | 'none'

const SLOW = 1.1 // наезд на весь клип: заметно, но не отвлекает
const PUNCH = 1.18
const PUNCH_SEC = 0.14
const SNAP: Keyframe['bezier'] = [0.16, 1, 0.3, 1] // резкий старт, мягкая остановка

export function zoomKeys(doc: NovaDocument, l: Layer, kind: ZoomKind, time: number): Keyframe[] | undefined {
  if (kind === 'none') return undefined
  const base = l.scale
  const from = l.inPoint ?? 0
  const to = l.outPoint ?? doc.duration
  if (kind !== 'punch') {
    const [a, b] = kind === 'in' ? [base, base * SLOW] : [base * SLOW, base]
    return [
      { t: from, v: a },
      { t: to, v: b }
    ]
  }
  // второй рывок возвращает крупность назад: так их можно ставить подряд под удары
  const t = Math.min(Math.max(time, from), Math.max(from, to - PUNCH_SEC))
  const now = sampleProp(l, 'scale', t)
  const next = now > base * 1.05 ? base : base * PUNCH
  const before = (l.keys?.scale ?? []).filter((k) => k.t < t - 1e-4)
  const start: Keyframe = { t: +t.toFixed(4), v: now, bezier: SNAP }
  return [...upsertKey(before, start.t, start.v).map((k) => (k.t === start.t ? start : k)), { t: +(t + PUNCH_SEC).toFixed(4), v: next }]
}

// Что сейчас с камерой; null — масштаб анимирован руками
export function zoomOf(l: Layer): ZoomKind | null {
  const keys = l.keys?.scale
  if (!keys?.length) return 'none'
  if (keys.some((k) => k.bezier?.every((v, i) => v === SNAP?.[i]))) return 'punch'
  if (keys.length !== 2) return null
  const near = (v: number, want: number): boolean => Math.abs(v / want - 1) < 0.005
  if (near(keys[0].v, l.scale) && near(keys[1].v, l.scale * SLOW)) return 'in'
  if (near(keys[0].v, l.scale * SLOW) && near(keys[1].v, l.scale)) return 'out'
  return null
}

// ---- Наезд в место: камера подъезжает туда, о чём речь, стоит и возвращается ----

export interface Spot {
  x: number // куда смотреть, пиксели кадра в том виде, какой он в момент t
  y: number
  k?: number // во сколько раз ближе обычного; без него — по размеру обведённого места или 1.5
  sec?: number // сколько едет
  hold?: number // сколько стоит
  back?: boolean // вернуться к общему виду (по умолчанию да)
  box?: { w: number; h: number } // обведённое место
}
export const SPOT = { k: 1.5, sec: 0.9, hold: 1.8 }
export const SPOT_RANGE = { k: [1.05, 4], sec: [0.15, 4], hold: [0, 60] } as const
const GLIDE: Keyframe['bezier'] = [0.5, 0, 0.18, 1]
const PROPS = ['x', 'y', 'scale'] as const

type Rect = { x: number; y: number; w: number; h: number } // видимая часть слоя от его центра, без масштаба
const between = (v: number, [lo, hi]: readonly [number, number]): number => Math.max(lo, Math.min(hi, v))

// Крупность для обведённого места: оно занимает около 60% кадра
export const boxZoom = (doc: { width: number; height: number }, box: { w: number; h: number }): number =>
  between(Math.min((doc.width * 0.62) / Math.max(1, box.w), (doc.height * 0.62) / Math.max(1, box.h)), [1.15, 2.2]) // ближе запись 1080p уже мылит

// Где встанет слой, чтобы точка (x, y) оказалась в центре кадра при увеличении grow.
// К краю записи камера не подъезжает: иначе в кадр вошло бы пустое место.
export function aimAt(doc: { width: number; height: number }, at: { x: number; y: number; scale: number }, to: { x: number; y: number }, grow: number, box: Rect | null): { x: number; y: number; scale: number } {
  const scale = at.scale * grow
  let x = doc.width / 2 - (to.x - at.x) * grow
  let y = doc.height / 2 - (to.y - at.y) * grow
  if (box) {
    const fit = (c: number, a: number, len: number, side: number): number => {
      const [lo, hi] = [side - (a + len) * scale, -a * scale]
      return lo > hi ? c : Math.max(lo, Math.min(hi, c))
    }
    x = fit(x, box.x, box.w, doc.width)
    y = fit(y, box.y, box.h, doc.height)
  }
  return { x: +x.toFixed(2), y: +y.toFixed(2), scale: +scale.toFixed(5) }
}

// Есть ли в слое наезды в место; ключи без них (движение, сделанное руками, остаётся)
const isGlide = (k: Keyframe): boolean => !!k.bezier && k.bezier.every((v, i) => v === GLIDE?.[i])
export const hasSpot = (l: Layer): boolean => !!l.keys?.x?.some(isGlide)
export function withoutSpots(keys: Layer['keys']): Layer['keys'] {
  if (!keys?.x?.some(isGlide)) return keys
  const next = { ...keys }
  for (const p of PROPS) {
    const left = keys[p]?.filter((k, i, all) => !isGlide(k) && !(i > 0 && isGlide(all[i - 1])))
    if (left?.length) next[p] = left
    else delete next[p]
  }
  return next
}

export interface SpotMove {
  keys: Partial<Record<(typeof PROPS)[number], Keyframe[]>>
  start: number // камера тронулась
  there: number // приехала
  leave: number // поехала назад
  end: number
}
export function spotKeys(doc: NovaDocument, l: Layer, s: Spot, time: number, box: Rect | null): SpotMove {
  const from = l.inPoint ?? 0
  const to = l.outPoint ?? doc.duration
  const start = Math.min(Math.max(time, from), Math.max(from, to - 0.3))
  const back = s.back !== false
  const room = Math.max(0.1, to - start)
  let sec = between(s.sec ?? SPOT.sec, SPOT_RANGE.sec)
  let hold = between(s.hold ?? SPOT.hold, SPOT_RANGE.hold)
  // клип короткий: сначала короче стоим, потом быстрее едем
  sec = Math.min(sec, back ? room / 2 : room)
  hold = back ? Math.min(hold, room - sec * 2) : room - sec
  const at = { x: sampleProp(l, 'x', start), y: sampleProp(l, 'y', start), scale: sampleProp(l, 'scale', start) }
  const grow = s.k !== undefined ? (l.scale * between(s.k, SPOT_RANGE.k)) / at.scale : s.box ? boxZoom(doc, s.box) : (l.scale * SPOT.k) / at.scale
  const near = aimAt(doc, at, s, grow, box)
  const t = [start, start + sec, start + sec + hold, start + sec * 2 + hold].map((v) => +v.toFixed(4))
  const end = back ? t[3] : to
  // после наезда камера возвращается к тому движению, что шло дальше; если дальше ничего — к общему виду
  const later = (l.keys?.scale ?? []).some((k) => k.t > end)
  const zoomed = !later && sampleProp(l, 'scale', end) > l.scale * 1.02
  const keys: SpotMove['keys'] = {}
  for (const p of PROPS) {
    const old = l.keys?.[p] ?? []
    const rest = zoomed ? l[p] : old.length ? sampleProp(l, p, end) : at[p]
    keys[p] = [
      ...old.filter((k) => k.t < t[0] - 1e-3),
      { t: t[0], v: at[p], bezier: GLIDE },
      { t: t[1], v: near[p] },
      ...(back ? [{ t: t[2], v: near[p], bezier: GLIDE }, { t: t[3], v: rest }, ...old.filter((k) => k.t > t[3] + 1e-3)] : [])
    ].filter((k, i, all) => !i || k.t > all[i - 1].t + 1e-4)
  }
  return { keys, start: t[0], there: t[1], leave: back ? t[2] : to, end }
}
