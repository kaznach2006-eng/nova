// «Убрать паузы» (как в CapCut): тишина внутри клипа монтажа вырезается, остальное сдвигается встык.
// Громкость берём из рисунка волны (максимум сигнала на каждые 10 мс) той звуковой дорожки файла, что звучит у клипа.
import { bus } from './appBus'
import { getTrackClips } from './track'
import { peaksOf, PEAK_RATE } from './waveform'
import { speedOf, type Layer } from './document'

export interface PauseOpts {
  minPause?: number // паузы короче не трогаем, секунды
  pad?: number // столько тишины оставляем у слов с каждой стороны
  threshold?: number // тише этого — пауза, dBFS; без него порог по самому клипу
}

const db = (v: number): number => 20 * Math.log10(Math.max(1e-6, v))
const pct = (sorted: Float32Array, q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]

// Паузы клипа во времени ролика: [начало, конец] того, что вырезать
export async function findPauses(l: Layer, o: PauseOpts = {}): Promise<{ cuts: [number, number][]; threshold: number }> {
  if (!l.trackClip || !l.src) throw new Error('паузы убираются у клипа монтажа с записью')
  if (l.ramp) throw new Error('у клипа с кривой скорости нет звука')
  const minPause = Math.max(0.15, o.minPause ?? 0.5)
  const pad = Math.max(0, Math.min(0.5, o.pad ?? 0.12))
  const peaks = await peaksOf(l.src, l.audioTrack ?? 0)
  if (!peaks) throw new Error('у записи нет звука')
  const sp = speedOf(l)
  const inP = l.inPoint ?? 0
  const outP = l.outPoint ?? inP
  const a = (l.trim ?? 0) + (inP - (l.clipStart ?? inP)) * sp
  const b = a + (outP - inP) * sp
  const i0 = Math.max(0, Math.floor(a * PEAK_RATE))
  const i1 = Math.min(peaks.data.length, Math.ceil(b * PEAK_RATE))
  if (i1 - i0 < 10) return { cuts: [], threshold: -99 }
  const lv = new Float32Array(i1 - i0)
  for (let i = i0; i < i1; i++) lv[i - i0] = db(peaks.data[i])
  const sorted = Float32Array.from(lv).sort()
  const loud = pct(sorted, 0.9)
  const floor = pct(sorted, 0.1)
  // порог между шумом и речью: ближе к шуму, но не выше «на 12 дБ тише громкой речи»
  const thr = o.threshold ?? Math.max(-60, Math.min(loud - 12, Math.max(floor + 8, loud - 30)))
  const quiet = Array.from(lv, (v) => v < thr)
  // короткий щелчок посреди тишины (до 60 мс) — тоже тишина
  const blip = Math.round(0.06 * PEAK_RATE)
  for (let i = 0; i < quiet.length; ) {
    if (quiet[i]) {
      i++
      continue
    }
    let j = i
    while (j < quiet.length && !quiet[j]) j++
    if (i > 0 && j < quiet.length && j - i <= blip) for (let k = i; k < j; k++) quiet[k] = true
    i = j
  }
  const toT = (bin: number): number => inP + (bin / PEAK_RATE) / sp // бин от начала клипа → секунда ролика
  const cuts: [number, number][] = []
  for (let i = 0; i < quiet.length; ) {
    if (!quiet[i]) {
      i++
      continue
    }
    let j = i
    while (j < quiet.length && quiet[j]) j++
    const head = i === 0
    const tail = j === quiet.length
    const s = toT(i) + (head ? 0 : pad / sp)
    const e = toT(j) - (tail ? 0 : pad / sp)
    if ((j - i) / PEAK_RATE / sp >= minPause && e - s > 0.1) cuts.push([+(head ? inP : s).toFixed(3), +(tail ? outP : e).toFixed(3)])
    i = j
  }
  // от клипа должно что-то остаться
  if (cuts.length === 1 && cuts[0][0] <= inP + 1e-3 && cuts[0][1] >= outP - 1e-3) return { cuts: [], threshold: thr }
  return { cuts, threshold: thr }
}

// Вырезать паузы одной отменой. С конца к началу: сдвиг после выреза не трогает ещё не обработанные места
export async function removePauses(id: string, o: PauseOpts = {}): Promise<{ removed: number; saved: number; threshold: number }> {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l) throw new Error(`нет слоя ${id}`)
  const { cuts, threshold } = await findPauses(l, o)
  const before = bus.getDocument().duration
  const at = (t: number): Layer | undefined => getTrackClips(bus.getDocument()).find((c) => Math.abs((c.inPoint ?? 0) - t) < 0.002)
  let removed = 0
  bus.beginTransaction()
  try {
    for (const [t1, t2] of [...cuts].reverse()) {
      const inP = l.inPoint ?? 0
      if (t1 > inP + 1e-3) bus.apply({ type: 'track.split', payload: { t: t1 } })
      const piece = t1 > inP + 1e-3 ? at(t1) : at(inP)
      if (!piece) continue
      if (t2 < (piece.outPoint ?? 0) - 1e-3) bus.apply({ type: 'track.split', payload: { t: t2 } })
      const mid = at(t1 > inP + 1e-3 ? t1 : inP)
      if (!mid || (mid.outPoint ?? 0) - t2 > 0.01) continue // разрез не встал (слишком короткий кусок) — паузу оставляем
      bus.apply({ type: 'track.remove', payload: { id: mid.id } })
      removed++
    }
  } finally {
    bus.endTransaction()
  }
  return { removed, saved: +(before - bus.getDocument().duration).toFixed(2), threshold: +threshold.toFixed(1) }
}
