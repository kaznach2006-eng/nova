// Анимация (Motion): вычисление значений свойств слоя в заданный момент времени.
import { cueAt } from './captions'
import { followGrow, followOffset } from './follow'
import { Layer, AnimProp, Keyframe, ANIM_PROPS, ZERO_DEFAULT_PROPS } from './document'

const EPS = 1e-4 // допуск совпадения времени ключа

// Кубическая кривая Безье как функция плавности (аналог CSS cubic-bezier): по x∈[0,1] вернуть y.
// Решаем x(u)=f относительно параметра u (Ньютон + бисекция), затем считаем y(u).
export function cubicBezierEase(x1: number, y1: number, x2: number, y2: number, f: number): number {
  if (f <= 0) return 0
  if (f >= 1) return 1
  const cx = (u: number): number => ((1 - u) ** 2 * 3 * u * x1) + ((1 - u) * 3 * u * u * x2) + u ** 3
  const cy = (u: number): number => ((1 - u) ** 2 * 3 * u * y1) + ((1 - u) * 3 * u * u * y2) + u ** 3
  // поиск u: x(u) ≈ f
  let lo = 0
  let hi = 1
  let u = f
  for (let i = 0; i < 24; i++) {
    const x = cx(u) - f
    if (Math.abs(x) < 1e-4) break
    if (x > 0) hi = u
    else lo = u
    u = (lo + hi) / 2
  }
  return cy(u)
}

// Применить плавность к нормированной доле f∈[0,1] по данным ключа. Безье важнее пресета.
// Пустой режим — линейно. 'smooth' поддерживаем для совместимости (= inout).
function easeFraction(f: number, key: Keyframe): number {
  const b = key.bezier
  if (b && b.length === 4 && b.every((n) => Number.isFinite(n))) {
    return cubicBezierEase(b[0], b[1], b[2], b[3], f)
  }
  switch (key.ease as string | undefined) {
    case 'in':
      return f * f // ускорение
    case 'out':
      return f * (2 - f) // замедление
    case 'inout':
    case 'smooth':
      return f * f * (3 - 2 * f) // smoothstep
    default:
      return f
  }
}

// статическое значение свойства слоя (фолбэк, если нет ключей)
function staticValue(layer: Layer, prop: AnimProp): number {
  const v = layer[prop]
  return typeof v === 'number' ? v : ZERO_DEFAULT_PROPS.includes(prop) ? 0 : 1
}

// есть ли у свойства ключи
export function hasKeys(layer: Layer, prop: AnimProp): boolean {
  const k = layer.keys?.[prop]
  return !!k && k.length > 0
}

// значение свойства в момент t: линейная интерполяция между ключами, с зажимом по краям
export function sampleProp(layer: Layer, prop: AnimProp, t: number): number {
  const keys = layer.keys?.[prop]
  if (!keys || keys.length === 0) return staticValue(layer, prop)
  if (keys.length === 1) return keys[0].v
  if (t <= keys[0].t) return keys[0].v
  const last = keys[keys.length - 1]
  if (t >= last.t) return last.v
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (t >= a.t && t <= b.t) {
      const span = b.t - a.t
      if (span <= EPS) return b.v
      const f = easeFraction((t - a.t) / span, a)
      return a.v + (b.v - a.v) * f
    }
  }
  return last.v
}

// Видимость и прозрачность слоя по таймингу/переходам на момент time.
// Возвращает множитель прозрачности 0..1, либо null если слой вне своего окна [inPoint,outPoint]
// (тогда его не рисуем и не ловим мышью). inPoint по умолчанию 0, outPoint — длительность документа.
export function timingAlpha(layer: Layer, time: number, duration: number): number | null {
  const inP = layer.inPoint ?? 0
  const outP = layer.outPoint ?? duration
  if (time < inP - EPS || time > outP + EPS) return null
  let a = 1
  const fi = layer.fadeIn ?? 0
  if (fi > 0) {
    const f = (time - inP) / fi
    if (f < 1) a = Math.min(a, Math.max(0, f))
  }
  const fo = layer.fadeOut ?? 0
  if (fo > 0) {
    const f = (outP - time) / fo
    if (f < 1) a = Math.min(a, Math.max(0, f))
  }
  return a
}

// слой с подставленными значениями анимируемых свойств на момент t (для рендера/хит-теста/ручек)
export function sampleLayer(src: Layer, t: number): Layer {
  const layer =
    src.kind === 'captions'
      ? { ...src, _cue: cueAt(src.cues ?? [], t - (src.clipStart ?? 0)) }
      : src.count && src.kind === 'text'
        ? { ...src, text: countText(src, t - (src.inPoint ?? 0)), _age: t - (src.inPoint ?? 0), ...(src.title ? { _left: src.outPoint != null ? src.outPoint - t : undefined } : {}) }
      : src.air || src.doodle || (src.kind === 'text' && (src.textIn || src.mark))
        ? { ...src, _age: t - (src.inPoint ?? 0) }
        : src.title
          ? { ...src, _age: t - (src.inPoint ?? 0), _left: src.outPoint != null ? src.outPoint - t : undefined }
          : src
  if (!layer.keys) return layer.follow ? follow(layer, t) : layer
  const out: Layer = { ...layer }
  for (const prop of ANIM_PROPS) {
    if (hasKeys(layer, prop)) out[prop] = sampleProp(layer, prop, t)
  }
  return out.follow ? follow(out, t) : out
}

// слой, приклеенный к объекту: к его месту добавляется путь объекта с момента приклейки
function follow(l: Layer, t: number): Layer {
  const f = l.follow as NonNullable<Layer['follow']>
  const [dx, dy] = followOffset(f, t)
  const fit = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)))
  const k = f.keep
  return { ...l, scale: l.scale * followGrow(f, t), x: k ? fit(l.x + dx, k[0], k[1]) : l.x + dx, y: k ? fit(l.y + dy, k[2], k[3]) : l.y + dy }
}

// вставить/обновить ключ по времени (возвращает новый отсортированный массив)
export function upsertKey(keys: Keyframe[] | undefined, t: number, v: number): Keyframe[] {
  const arr = keys ? keys.slice() : []
  const i = arr.findIndex((k) => Math.abs(k.t - t) <= EPS)
  if (i >= 0) arr[i] = { t: arr[i].t, v, ease: arr[i].ease, bezier: arr[i].bezier } // сохраняем сглаживание/кривую
  else arr.push({ t, v })
  arr.sort((a, b) => a.t - b.t)
  return arr
}

// найти индекс ключа рядом со временем t (для удаления/подсветки), или -1
export function keyIndexAt(keys: Keyframe[] | undefined, t: number): number {
  if (!keys) return -1
  return keys.findIndex((k) => Math.abs(k.t - t) <= EPS)
}

// Бегущее число: от from к to с торможением в конце; # в тексте заменяется числом,
// разряды разделены неразрывным пробелом (100 000 000)
export function countText(l: Layer, age: number): string {
  const c = l.count as NonNullable<Layer['count']>
  const dur = Math.max(0.05, c.dur ?? 1.2)
  const f = Math.max(0, Math.min(1, age / dur))
  const k = 1 - (1 - f) ** 3
  const dec = Math.max(0, Math.min(3, Math.round(c.dec ?? 0)))
  const v = c.from + (c.to - c.from) * k
  const [whole, part] = Math.abs(v).toFixed(dec).split('.')
  const num = (v < 0 && Number(Math.abs(v).toFixed(dec)) > 0 ? '−' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (part ? ',' + part : '')
  const text = l.text ?? ''
  return text.includes('#') ? text.replace('#', num) : num
}
