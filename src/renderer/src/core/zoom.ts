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
