// Главы для YouTube: метки с подписью превращаются в список «0:00 Название» для описания ролика.
import type { NovaDocument } from './document'

const MIN_COUNT = 3 // правила YouTube: не меньше трёх глав, первая с нуля, каждая от 10 секунд
const MIN_SEC = 10

export interface Chapters {
  list: { t: number; name: string }[]
  text: string // готово к вставке в описание
  problem?: string // почему YouTube их не покажет
}

const clock = (t: number, long: boolean): string => {
  const two = (n: number): string => String(n).padStart(2, '0')
  const [h, m, s] = [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
  return long ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

export function chaptersOf(doc: Pick<NovaDocument, 'marks' | 'duration'>): Chapters {
  const list = (doc.marks ?? [])
    .filter((m) => m.label?.trim())
    .map((m) => ({ t: Math.floor(m.t + 1e-6), name: (m.label as string).trim() }))
    .sort((a, b) => a.t - b.t)
  if (!list.length) return { list, text: '' }
  if (list[0].t > 0) {
    // первая метка почти в начале — это и есть начало
    if (list[0].t < 3) list[0].t = 0
    else list.unshift({ t: 0, name: 'Начало' })
  }
  const text = list.map((c) => `${clock(c.t, doc.duration >= 3600)} ${c.name}`).join('\n')
  const short = list.find((c, i) => (list[i + 1]?.t ?? doc.duration) - c.t < MIN_SEC)
  const problem =
    list.length < MIN_COUNT
      ? `YouTube показывает главы, когда их хотя бы ${MIN_COUNT}, сейчас ${list.length}`
      : short
        ? `Глава «${short.name}» короче ${MIN_SEC} секунд, YouTube такие не принимает`
        : undefined
  return { list, text, problem }
}
