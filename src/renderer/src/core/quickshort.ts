// «Быстрый шортс»: из длинной записи — готовая основа вертикального ролика в новой сцене:
// громкие моменты встык → каждый кусок ведётся за действием → на ударах метки и толчки камерой → автоцвет.
// Всё — обычные клипы, ключи и метки: дальше монтажёр правит руками. Одна отмена на всё.
import { bus } from './appBus'
import { buildHighlights } from './moments'
import { autoReframe } from './reframe'
import { punchOnMarks } from './punch'
import { autoColorAll } from './autocolor'
import { getTrackClips } from './track'
import { speedOf } from './document'

export interface QuickShort {
  clips: number
  length: number
  hits: number
  steps: string[] // что не удалось (ролик всё равно собран)
}

export async function quickShort(id: string, onStep?: (text: string) => void): Promise<QuickShort> {
  const src = bus.getDocument().layers.find((x) => x.id === id)
  if (!src || src.kind !== 'video') throw new Error('быстрый шортс собирается из клипа с записью')
  const sp = speedOf(src)
  const srcOf = (t: number): number => (t - (src.clipStart ?? src.inPoint ?? 0)) * sp + (src.trim ?? 0)
  const mark = bus.undoMark()
  const steps: string[] = []
  try {
    onStep?.('Ищу громкие моменты…')
    const h = await buildHighlights(id, { count: 8 })
    const peaks = h.moments.map((m) => srcOf(m.t))
    let doc = bus.getDocument()
    const clips = getTrackClips(doc).filter((c) => c.kind === 'video')
    // где каждый громкий момент оказался в новой сцене
    const hits: number[] = []
    for (const c of clips) {
      const a = c.trim ?? 0
      const len = ((c.outPoint ?? 0) - (c.inPoint ?? 0)) * speedOf(c)
      for (const p of peaks) if (p >= a && p <= a + len) hits.push((c.clipStart ?? c.inPoint ?? 0) + (p - a) / speedOf(c))
    }
    if (doc.height > doc.width * 1.05 || doc.width > doc.height * 1.05) {
      for (let i = 0; i < clips.length; i++) {
        onStep?.(`Веду кадр за действием: кусок ${i + 1} из ${clips.length}…`)
        try {
          await autoReframe(clips[i].id)
        } catch (e) {
          if (i === 0) steps.push('авто-кадр: ' + (e instanceof Error ? e.message : String(e)))
          break // запись той же формы, что кадр, — дальше тоже нечего вести
        }
      }
    }
    if (hits.length) {
      bus.beginTransaction()
      try {
        for (const t of hits) bus.apply({ type: 'mark.add', payload: { t: +t.toFixed(3), label: 'удар', color: 'red' } })
      } finally {
        bus.endTransaction()
      }
      onStep?.('Ставлю толчки камерой…')
      doc = bus.getDocument()
      for (const c of getTrackClips(doc).filter((x) => x.kind === 'video')) {
        const mine = hits.filter((t) => t > (c.inPoint ?? 0) + 0.05 && t < (c.outPoint ?? 0) - 0.1)
        if (mine.length) await punchOnMarks(c.id, 0.1, mine)
      }
    }
    onStep?.('Подтягиваю цвет…')
    try {
      await autoColorAll(0.8)
    } catch (e) {
      steps.push('автоцвет: ' + (e instanceof Error ? e.message : String(e)))
    }
    doc = bus.getDocument()
    return { clips: h.clips, length: +doc.duration.toFixed(1), hits: hits.length, steps }
  } finally {
    bus.squashUndo(mark)
  }
}
