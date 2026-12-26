// «Монтаж по тексту» (как в Descript): речь клипов монтажа превращается в слова со временем;
// отметил слова — их кусок вырезается из ролика, остальное встаёт встык. Одна отмена возвращает всё.
import { bus } from './appBus'
import { tighten, type Word } from './captions'
import { speechSound } from './speech'
import { getTrackClips } from './track'

const LEAD = 0.05 // столько оставляем перед следующим словом, чтобы не съесть его начало
const TAIL = 0.12 // после последнего слова ролика (или куска) оставляем хвост
const MIN_CUT = 0.08 // короче не режем: разрез не встанет

// Слова-паразиты: отмечаются кнопкой, дальше человек сам решает. Сравниваем без знаков и регистра
const FILLERS = new Set(['э', 'ээ', 'эээ', 'эм', 'эмм', 'м', 'мм', 'ммм', 'а-а', 'ну', 'короче', 'типа', 'как бы', 'это самое', 'блин', 'вот'])
export const clean = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, '')
export const isFiller = (w: string): boolean => FILLERS.has(clean(w))

let last: Word[] = [] // последний разбор: нейросеть режет по номерам слов из него

export const lastWords = (): Word[] => last

// Распознать речь клипов монтажа. null — отменили
export async function transcribe(lang = 'ru', onProgress: (part: number) => void = () => undefined): Promise<Word[] | null> {
  const api = window.novaSpeech
  if (!api?.ready()) throw new Error('распознавание речи не установлено')
  if (!getTrackClips(bus.getDocument()).some((c) => c.kind === 'video' && !c.muted)) throw new Error('в монтаже нет клипов со звуком')
  const sound = await speechSound('video', 16000)
  if (!sound) throw new Error('у клипов монтажа нет звука')
  const pcm = sound.getChannelData(0)
  const words = await api.recognize(pcm.slice().buffer as ArrayBuffer, lang, onProgress)
  if (!words) return null
  last = tighten(words, pcm, sound.sampleRate).filter((w) => w[2].trim())
  return last
}

// Куски ролика под отмеченными словами. Соседние отмеченные слова — один кусок вместе с паузой после
export function rangesOf(words: Word[], picked: Set<number>): [number, number][] {
  const out: [number, number][] = []
  const end = bus.getDocument().duration
  for (let i = 0; i < words.length; i++) {
    if (!picked.has(i)) continue
    let j = i
    while (j + 1 < words.length && picked.has(j + 1)) j++
    const prev = words[i - 1]
    const next = words[j + 1]
    const a = Math.max(prev ? prev[1] : 0, words[i][0] - LEAD)
    const b = next ? Math.max(words[j][1], next[0] - LEAD) : Math.min(end, words[j][1] + TAIL)
    if (b - a >= MIN_CUT) out.push([+a.toFixed(3), +b.toFixed(3)])
    i = j
  }
  return out
}

// Сдвинуть слова после выреза: вырезанные пропадают, поздние едут влево на длину вырезанного до них
export function shiftWords(words: Word[], cuts: [number, number][]): Word[] {
  const sorted = [...cuts].sort((x, y) => x[0] - y[0])
  const before = (t: number): number => sorted.reduce((s, [a, b]) => s + Math.max(0, Math.min(t, b) - a), 0)
  return words
    .filter((w) => !sorted.some(([a, b]) => (w[0] + w[1]) / 2 > a && (w[0] + w[1]) / 2 < b))
    .map((w) => [+(w[0] - before(w[0])).toFixed(3), +(w[1] - before(w[1])).toFixed(3), w[2]] as Word)
}

// Вырезать куски таймлайна из монтажа одной отменой. С конца к началу: сдвиг не трогает ещё не обработанное.
// Кусок может задеть несколько клипов: режем по краям и убираем всё, что внутри
export function cutRanges(cuts: [number, number][]): { removed: number; saved: number; done: [number, number][] } {
  const before = bus.getDocument().duration
  const clipsIn = (a: number, b: number) =>
    getTrackClips(bus.getDocument()).filter((c) => (c.inPoint ?? 0) >= a - 0.002 && (c.outPoint ?? 0) <= b + 0.002)
  let removed = 0
  const done: [number, number][] = []
  bus.beginTransaction()
  try {
    for (const [a, b] of [...cuts].sort((x, y) => y[0] - x[0])) {
      bus.apply({ type: 'track.split', payload: { t: b } })
      bus.apply({ type: 'track.split', payload: { t: a } })
      const inside = clipsIn(a, b)
      if (!inside.length) continue // разрез не встал (слишком близко к краю клипа) — кусок оставляем
      for (const c of inside) bus.apply({ type: 'track.remove', payload: { id: c.id } })
      removed++
      done.push([a, b])
    }
  } finally {
    bus.endTransaction()
  }
  return { removed, saved: +(before - bus.getDocument().duration).toFixed(2), done }
}

// Вырезать слова по номерам последнего разбора; разбор сдвигается вместе с роликом
export function cutWords(picked: Iterable<number>): { removed: number; saved: number; words: Word[] } {
  if (!last.length) throw new Error('сначала распознай речь')
  const set = new Set([...picked].filter((i) => i >= 0 && i < last.length))
  if (!set.size) throw new Error('не отмечено ни одного слова')
  const { removed, saved, done } = cutRanges(rangesOf(last, set))
  last = shiftWords(last, done)
  return { removed, saved, words: last }
}
