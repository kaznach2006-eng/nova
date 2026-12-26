// Ссылки слоёв на файлы: какие есть и как заменить. Всё, что хранит путь к файлу, должно быть перечислено здесь —
// иначе после переезда проекта файл потеряется.
import type { Layer, NovaDocument } from './document'

export const linksOf = (l: Layer): (string | undefined)[] => [l.src, l.subject?.src, l.front?.src]
// Исходник перевёрнутого клипа и запись, из которой вырезали: нужны только чтобы вернуть как было
export const spareOf = (l: Layer): (string | undefined)[] => [l.reversed?.src, l.ramp?.src, l.clean?.src, l.improved?.src, l.subject?.file, l.front?.file]

function relinkLayer(l: Layer, map: Record<string, string>): Layer {
  const to = (s: string): string => map[s] ?? s
  if (![...linksOf(l), ...spareOf(l)].some((s) => s && map[s])) return l
  const n = { ...l }
  if (l.src && map[l.src]) {
    n.src = map[l.src]
    // кэш картинки снимаем вместе со ссылкой
    n._img = undefined
    n._video = undefined
  }
  if (l.subject) n.subject = { ...l.subject, file: to(l.subject.file), src: to(l.subject.src) }
  if (l.front) n.front = { ...l.front, file: to(l.front.file), src: to(l.front.src) }
  if (l.reversed) n.reversed = { ...l.reversed, src: to(l.reversed.src) }
  if (l.ramp) n.ramp = { ...l.ramp, src: to(l.ramp.src) }
  if (l.clean) n.clean = { ...l.clean, src: to(l.clean.src) }
  if (l.improved) n.improved = { ...l.improved, src: to(l.improved.src) }
  return n
}

export function relinkDoc(doc: NovaDocument, map: Record<string, string>): NovaDocument {
  const fix = (ls: Layer[]): Layer[] => ls.map((l) => relinkLayer(l, map))
  return { ...doc, layers: fix(doc.layers), scenes: doc.scenes?.map((s) => ({ ...s, layers: fix(s.layers) })) }
}
