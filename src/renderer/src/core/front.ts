// Объект из записи, вырезанный по контуру и нарисованный ещё раз над слоем: титр встаёт за спину персонажа.
// Сам файл готовит cutout.ts, здесь — только где и когда его показывать.
import { timingAlpha } from './anim'
import { speedOf, type Layer } from './document'

// Объект из записи, который стоит перед слоем: file — сама запись, src — вырезанный отрезок с секунды from
export interface Front {
  file: string
  src: string
  from: number
  length: number
}

// Секунда исходника, которую клип показывает в момент t
export const sourceAt = (l: Layer, t: number): number => (t - (l.clipStart ?? 0)) * speedOf(l) + (l.trim ?? 0)

// Записи, перед которыми стоит слой: те же, из чьего файла вырезан объект. После разреза клипа их может быть несколько.
export const frontHosts = (layers: Layer[], l: Layer): Layer[] => {
  const f = l.front
  if (!f) return []
  return layers.slice(0, layers.indexOf(l)).filter((h) => h.kind === 'video' && h.visible !== false && h.src === f.file)
}
export const frontKey = (path: string, l: Layer, host: Layer): string => `${path}${l.id}#${host.id}`

// Персонаж самого клипа, у которого фон меняется отдельно
export const selfKey = (path: string, l: Layer): string => `${path}${l.id}#`

// Клип, объект которого нужно нарисовать над слоем прямо сейчас
export function frontNow(layers: Layer[], l: Layer, t: number, duration: number): { host: Layer; alpha: number } | null {
  for (const host of frontHosts(layers, l).reverse()) {
    const alpha = timingAlpha(host, t, duration)
    const s = sourceAt(host, t) - (l.front as Front).from
    if (alpha !== null && s > -0.02 && s < (l.front as Front).length + 0.02) return { host, alpha: host.trackClip ? 1 : alpha }
  }
  return null
}
