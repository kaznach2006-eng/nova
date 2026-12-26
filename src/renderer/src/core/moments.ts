// «Найти моменты»: громкие места длинной записи (выстрелы, крики, смех) — метками на шкале, чтобы быстро найти хайлайты.
// Громкость — из рисунка волны той звуковой дорожки, что звучит у клипа; считаем по полусекундам, сравниваем с обычным уровнем записи.
import { bus } from './appBus'
import { peaksOf, PEAK_RATE } from './waveform'
import { speedOf, type Layer } from './document'
import { layerOut } from './scenes'
import { mediaPath } from '../../../shared/media'

export interface Moment {
  t: number // секунда ролика
  lift: number // насколько громче обычного, дБ
}

const db = (v: number): number => 20 * Math.log10(Math.max(1e-6, v))
const WIN = 0.5 // окно громкости, секунды

export async function findMoments(l: Layer, o: { count?: number; gap?: number; lift?: number } = {}): Promise<Moment[]> {
  if (!['video', 'audio'].includes(l.kind) || !mediaPath(l.src ?? '')) throw new Error('моменты ищутся в клипе или звуке с файлом')
  if (l.ramp) throw new Error('у клипа с кривой скорости нет звука')
  const peaks = await peaksOf(l.src as string, l.audioTrack ?? 0)
  if (!peaks) throw new Error('у записи нет звука')
  const count = Math.max(1, Math.min(30, o.count ?? 8))
  const gap = Math.max(1, o.gap ?? 4) // моменты не ближе друг к другу, секунды ролика
  const need = o.lift ?? 8
  const doc = bus.getDocument()
  const sp = speedOf(l)
  const inP = l.inPoint ?? 0
  const outP = layerOut(l, doc.duration)
  const a = (l.trim ?? 0) + (inP - (l.clipStart ?? inP)) * sp
  const b = a + (outP - inP) * sp
  const step = Math.round(WIN * PEAK_RATE)
  const i0 = Math.max(0, Math.floor(a * PEAK_RATE))
  const i1 = Math.min(peaks.data.length, Math.ceil(b * PEAK_RATE))
  const wins: { t: number; v: number }[] = []
  for (let i = i0; i + step <= i1; i += step) {
    let sum = 0
    for (let k = i; k < i + step; k++) sum += peaks.data[k] * peaks.data[k]
    wins.push({ t: inP + (i / PEAK_RATE - a) / sp, v: db(Math.sqrt(sum / step)) })
  }
  if (wins.length < 4) return []
  const sorted = wins.map((w) => w.v).sort((x, y) => x - y)
  const usual = sorted[Math.floor(sorted.length / 2)] // обычный уровень записи — медиана
  const picked: Moment[] = []
  for (const w of [...wins].sort((x, y) => y.v - x.v)) {
    if (picked.length >= count || w.v - usual < need) break
    if (picked.some((p) => Math.abs(p.t - w.t) < gap)) continue
    picked.push({ t: +w.t.toFixed(2), lift: Math.round(w.v - usual) })
  }
  return picked.sort((x, y) => x.t - y.t)
}

// Поставить метки на найденных моментах (одна отмена). Метки «громко» прежнего поиска заменяются
export async function markMoments(id: string, o: { count?: number; gap?: number; lift?: number } = {}): Promise<Moment[]> {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l) throw new Error(`нет слоя ${id}`)
  const found = await findMoments(l, o)
  bus.beginTransaction()
  try {
    for (const m of bus.getDocument().marks ?? []) if (m.label?.startsWith('громко')) bus.apply({ type: 'mark.remove', payload: { id: m.id } })
    for (const m of found) bus.apply({ type: 'mark.add', payload: { t: m.t, label: `громко +${m.lift} дБ`, color: 'red' } })
  } finally {
    bus.endTransaction()
  }
  return found
}

// у клипа нарезки своё время: всё, что связано со временем прежнего клипа, не переносим
const TIMED: (keyof Layer)[] = ['id', '_img', '_video', '_h', '_trail', '_shot', 'clipStart', 'trim', 'speed', 'reversed', 'ramp', 'subject', 'front', 'transition', 'inPoint', 'outPoint', 'fadeIn', 'fadeOut', 'keys', 'beats', 'duck', 'trackClip']

// «Собрать нарезку»: каждый громкий момент — кусок записи (pre секунд до, post после), встык в новой сцене.
// Пересекающиеся куски сливаются. Исходная сцена не трогается; одна отмена.
export async function buildHighlights(
  id: string,
  o: { count?: number; pre?: number; post?: number; lift?: number } = {}
): Promise<{ scene: string; clips: number; length: number; moments: Moment[] }> {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l) throw new Error(`нет слоя ${id}`)
  if (l.kind !== 'video') throw new Error('нарезка собирается из клипа с записью')
  const moments = await findMoments(l, { count: o.count, lift: o.lift, gap: 3 })
  if (!moments.length) throw new Error('заметно громких мест не нашлось — нарезать нечего')
  const pre = Math.max(0.5, Math.min(15, o.pre ?? 3))
  const post = Math.max(0.5, Math.min(15, o.post ?? 2.5))
  const sp = speedOf(l)
  const full = l.vduration ?? Infinity
  const srcOf = (t: number): number => (t - (l.clipStart ?? l.inPoint ?? 0)) * sp + (l.trim ?? 0)
  const spans: [number, number][] = []
  for (const m of moments) {
    const c = srcOf(m.t)
    const span: [number, number] = [Math.max(0, c - pre), Math.min(full, c + post)]
    const last = spans[spans.length - 1]
    if (last && span[0] <= last[1] + 0.3) last[1] = Math.max(last[1], span[1])
    else spans.push(span)
  }
  const look: Partial<Layer> = { ...l }
  for (const k of TIMED) delete look[k]
  bus.beginTransaction()
  try {
    bus.apply({ type: 'scene.add', payload: { name: `Нарезка · ${l.name ?? 'запись'}` } })
    for (const [a, b] of spans) bus.apply({ type: 'track.add', payload: { ...look, kind: 'video', trim: +a.toFixed(3), length: +(b - a).toFixed(3) } })
  } finally {
    bus.endTransaction()
  }
  const doc = bus.getDocument()
  return { scene: doc.activeSceneId ?? '', clips: spans.length, length: +doc.duration.toFixed(2), moments }
}
