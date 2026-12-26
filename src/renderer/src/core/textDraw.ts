// Буквы на холсте: текстовый слой с появлением и пометками, субтитры во всех видах.
// Всё зависит только от времени слоя, поэтому просмотр, перемотка и экспорт дают один и тот же кадр.
import type { Cue, Layer, TextIn } from './document'
import { hideSwear } from './swear'
import { balance, clamp, inkOn, mix, outBack, outCubic, pixelScale } from './textKit'
import { drawTitle, forgetTitles, titleSize, titleTime } from './titles'

type Ctx = CanvasRenderingContext2D

// Отдельный ctx только для измерения текста (габариты слоя обязаны совпадать с отрисовкой).
const measureCtx = document.createElement('canvas').getContext('2d') as Ctx

export function textFont(l: Layer, size = l.fontSize ?? 48, weight = l.fontWeight === 'bold' || typeof l.fontWeight === 'number' ? `${l.fontWeight} ` : ''): string {
  return `${l.fontStyle === 'italic' ? 'italic ' : ''}${weight}${size}px ${l.fontFamily ?? 'Segoe UI, sans-serif'}`
}
const gapOf = (l: Layer, size: number): number => (l.tracking ?? 0) * size
const lineHeight = (l: Layer, size = l.fontSize ?? 48): number => size * 1.25

// ---- Перенос титра по ширине ----

interface TextLayout {
  lines: string[]
  size: number // кегль; меньше заданного, если самое длинное слово не влезает в строку
}
const layouts = new Map<string, TextLayout>()
// Шрифты догрузились: всё, что измерено до этого, неверно
export function forgetLayouts(): void {
  layouts.clear()
  forgetTitles()
}

function layoutText(l: Layer): TextLayout {
  const text = l.text ?? ''
  const base = l.fontSize ?? 48
  if (!l.wrap) return { lines: text.split('\n'), size: base }
  const key = [textFont(l), l.wrap, text].join('|')
  const have = layouts.get(key)
  if (have) return have
  const width = (s: string): number => measureCtx.measureText(s).width
  measureCtx.font = textFont(l)
  const longest = Math.max(1, ...text.split(/\s+/).map(width))
  const size = longest > l.wrap ? (base * l.wrap) / longest : base
  measureCtx.font = textFont(l, size)
  const made = { lines: text.split('\n').flatMap((p) => wrapLine(p, (l.wrap as number) + 0.5, width)), size }
  if (layouts.size > 200) layouts.clear()
  layouts.set(key, made)
  return made
}

function wrapLine(text: string, room: number, width: (s: string) => number): string[] {
  if (width(text) <= room) return [text]
  const words = text.split(/\s+/).filter(Boolean)
  return balance(words, room, (a, b) => width(words.slice(a, b).join(' '))).map(([a, b]) => words.slice(a, b).join(' '))
}

// Места букв или слов надписи: центр каждой от центра слоя. Для титров, где каждая буква — свой слой
export function splitText(l: Layer, by: 'letters' | 'words'): { text: string; x: number; y: number }[] {
  const { lines, size } = layoutText(l)
  const { w: blockW } = textSize(l)
  const gap = gapOf(l, size)
  const lh = lineHeight(l, size)
  measureCtx.font = textFont(l, size)
  const width = (s: string): number => measureCtx.measureText(s).width + gap * [...s].length
  const align = l.align ?? 'center'
  return lines.flatMap((line, i) => {
    const w = width(line) - gap
    const from = align === 'left' ? -blockW / 2 : align === 'right' ? blockW / 2 - w : -w / 2
    let head = ''
    return unitsOf(line, by).flatMap((unit) => {
      const x = from + width(head)
      head += unit
      const text = unit.trimEnd()
      return text ? [{ text, x: x + (width(text) - gap) / 2, y: -(lh * lines.length) / 2 + lh * (i + 0.5) }] : []
    })
  })
}

// ---- Текстовый слой ----

const LETTER = 0.34 // сколько поднимается одна буква или слово
const unitsOf = (text: string, kind: TextIn): string[] =>
  kind === 'words' ? (text.match(/\S+\s*/g) ?? []) : Array.from(text)
const stepOf = (n: number, kind: TextIn): number =>
  kind === 'type' ? Math.min(0.045, 2.5 / n) : Math.min(kind === 'words' ? 0.12 : 0.03, 0.9 / n)

// Сколько секунд длится появление текста
export function textInTime(l: Layer): number {
  if (!l.textIn) return 0
  if (l.textIn === 'pop') return 0.28
  if (l.textIn === 'blur') return 0.5
  const n = Math.max(1, layoutText(l).lines.reduce((s, t) => s + unitsOf(t, l.textIn as TextIn).length, 0))
  return n * stepOf(n, l.textIn) + (l.textIn === 'type' ? 0 : LETTER)
}

const MARK = 0.4 // сколько рисуется черта на одной строке
export const textFxTime = (l: Layer): number =>
  l.title ? titleTime(l) : textInTime(l) * (l.mark ? 0.75 : 1) + (l.mark ? MARK * layoutText(l).lines.length : 0)

export function textSize(l: Layer): { w: number; h: number } {
  if (l.title) return titleSize(l)
  const { lines, size } = layoutText(l)
  measureCtx.font = textFont(l, size)
  const gap = gapOf(l, size)
  const w = Math.max(...lines.map((ln) => measureCtx.measureText(ln || ' ').width + gap * ([...ln].length - 1)))
  return { w: Math.max(10, Math.ceil(w)), h: Math.ceil(lineHeight(l, size) * lines.length) }
}

export function drawText(ctx: Ctx, l: Layer): void {
  if (l.title) return drawTitle(ctx, l)
  const { lines, size } = layoutText(l)
  const lh = lineHeight(l, size)
  const stroke = ((l.strokeWidth ?? 0) * size) / (l.fontSize ?? 48)
  const age = l._age ?? Infinity
  const full = textInTime(l)
  const kind = age < full ? l.textIn : undefined
  const gap = gapOf(l, size)
  ctx.letterSpacing = `${gap.toFixed(3)}px`
  ctx.font = textFont(l, size)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  ctx.lineWidth = stroke
  ctx.strokeStyle = l.strokeColor ?? '#000000'
  const color = l.color ?? '#ffffff'
  // блок центрируется на слое; строки выравниваются внутри по ширине блока
  const { w: blockW } = textSize(l)
  const align = l.align ?? 'center'
  const place = lines.map((text, i) => {
    const w = ctx.measureText(text).width - gap // за последней буквой промежутка нет
    const x = align === 'left' ? -blockW / 2 : align === 'right' ? blockW / 2 - w : -w / 2
    return { text, w, x, y: -(lh * lines.length) / 2 + lh * (i + 0.5) }
  })
  const write = (fill: string): void => {
    ctx.fillStyle = fill
    for (const p of place) {
      if (stroke > 0) ctx.strokeText(p.text, p.x, p.y)
      ctx.fillText(p.text, p.x, p.y)
    }
  }

  ctx.save()
  if (kind === 'letters' || kind === 'words' || kind === 'type') {
    drawUnits(ctx, place, kind, age, size, stroke > 0, color)
  } else {
    if (kind) {
      const p = clamp(age / full)
      ctx.globalAlpha *= clamp(p * 2.5)
      if (kind === 'pop') {
        const s = 0.5 + 0.5 * outBack(p)
        ctx.scale(s, s)
      } else {
        const blur = `blur(${((1 - outCubic(p)) * size * 0.3 * pixelScale(ctx)).toFixed(2)}px)`
        ctx.filter = ctx.filter && ctx.filter !== 'none' ? `${ctx.filter} ${blur}` : blur
      }
    }
    write(color)
  }
  ctx.restore()
  ctx.letterSpacing = '0px'

  if (!l.mark) return
  const hue = l.markColor ?? (l.mark === 'line' ? '#ff8a3d' : '#ffe14d')
  place.forEach((p, i) => {
    const part = clamp((age - full * 0.75) / MARK - i)
    if (!p.text.trim() || part <= 0) return
    if (l.mark === 'line') underline(ctx, p, size, outCubic(part), hue)
    else {
      // маркер закрашивает строку слева направо, буквы под ним сразу меняют цвет на читаемый
      const pad = size * 0.16
      const to = p.x - pad + (p.w + pad * 2) * outCubic(part)
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(p.x - pad, p.y - size * 0.66) // выше строчных: у «Ё» и «Й» есть верх
      ctx.lineTo(to + size * 0.07, p.y - size * 0.7)
      ctx.lineTo(to - size * 0.03, p.y + size * 0.48)
      ctx.lineTo(p.x - pad * 0.7, p.y + size * 0.52)
      ctx.closePath()
      ctx.fillStyle = hue
      ctx.fill()
      ctx.clip()
      ctx.fillStyle = inkOn(hue)
      ctx.fillText(p.text, p.x, p.y)
      ctx.restore()
    }
  })
}

interface Placed {
  text: string
  w: number
  x: number
  y: number
}

// Буквы или слова по очереди: поднимаются и проявляются, либо печатаются с курсором
function drawUnits(ctx: Ctx, place: Placed[], kind: TextIn, age: number, size: number, stroke: boolean, color: string): void {
  const total = Math.max(1, place.reduce((s, p) => s + unitsOf(p.text, kind).length, 0))
  const step = stepOf(total, kind)
  const alpha = ctx.globalAlpha
  const units: { text: string; x: number; y: number; a: number }[] = []
  let n = 0
  let caret: { x: number; y: number } | null = null
  for (const line of place) {
    let head = ''
    if (n * step <= age) caret = { x: line.x, y: line.y }
    for (const text of unitsOf(line.text, kind)) {
      const p = clamp((age - n++ * step) / (kind === 'type' ? 1e-6 : LETTER))
      const x = line.x + ctx.measureText(head).width // место с учётом кернинга целой строки
      head += text
      if (p <= 0) continue
      const e = outCubic(p)
      units.push({ text, x, y: line.y + (1 - e) * size * 0.6, a: clamp(p * 1.6) })
      caret = { x: line.x + ctx.measureText(head).width, y: line.y }
    }
  }
  // сначала все обводки: обводка соседа не должна наезжать на букву
  for (const u of stroke ? units : []) {
    ctx.globalAlpha = alpha * u.a
    ctx.strokeText(u.text, u.x, u.y)
  }
  ctx.fillStyle = color
  for (const u of units) {
    ctx.globalAlpha = alpha * u.a
    ctx.fillText(u.text, u.x, u.y)
  }
  ctx.globalAlpha = alpha
  if (kind === 'type' && caret) ctx.fillRect(caret.x + size * 0.06, caret.y - size * 0.42, size * 0.07, size * 0.84)
}

// Черта «от руки»: слегка гуляет и сужается к концу
function underline(ctx: Ctx, p: Placed, size: number, part: number, color: string): void {
  const n = 24
  const from = p.x - size * 0.08
  const len = p.w + size * 0.16
  const at = (k: number): [number, number] => {
    const u = k / n
    return [from + len * u, p.y + size * (0.6 + 0.035 * Math.sin(u * 5.2 + 0.6) - 0.05 * u)]
  }
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  for (let k = 0; k < n * part; k++) {
    const b = Math.min(k + 1, n * part)
    ctx.lineWidth = size * 0.1 * (1 - 0.45 * (k / n))
    ctx.beginPath()
    ctx.moveTo(...at(k))
    ctx.lineTo(...at(b))
    ctx.stroke()
  }
  ctx.restore()
}

// ---- Субтитры ----

const shown = (l: Layer, word: string): string => (l.hideSwear ? hideSwear(word) : word)

// Текущая реплика, разложенная по строкам не шире layer.width; x — левый край слова от начала строки
interface CaptionLine {
  words: { text: string; x: number; w: number; i: number }[]
  width: number
}
function captionLines(l: Layer): CaptionLine[] {
  measureCtx.font = textFont(l)
  const space = measureCtx.measureText(' ').width
  const lines: CaptionLine[] = []
  ;(l._cue?.cue?.words ?? []).forEach(([, word], i) => {
    const text = shown(l, word)
    const w = measureCtx.measureText(text).width
    let line = lines[lines.length - 1]
    if (!line || line.width + space + w > (l.width ?? Infinity)) lines.push((line = { words: [], width: -space }))
    const x = line.width + space
    line.words.push({ text, x, w, i })
    line.width = x + w
  })
  return lines
}

export function captionSize(l: Layer): { w: number; h: number } {
  const size = l.fontSize ?? 48
  if (l.captionStyle === 'pop') {
    const text = popNow(l)?.text ?? popWords(l._cue?.cue ?? null)[0]?.text ?? ''
    const fit = popFit(l, text)
    return { w: Math.ceil(Math.max(40, fit.w) + size * 0.5), h: Math.ceil(fit.size * 1.2) }
  }
  const lines = captionLines(l)
  const w = Math.max(40, ...lines.map((x) => x.width))
  return { w: Math.ceil(w + size * 0.7), h: Math.ceil(lineHeight(l) * Math.max(1, lines.length)) }
}

export function drawCaptions(ctx: Ctx, l: Layer): void {
  if (!l._cue || l._cue.silent) return
  if (l.captionStyle === 'pop') return drawPop(ctx, l)
  const now = l._cue.word
  const lines = captionLines(l)
  const size = l.fontSize ?? 48
  const lh = lineHeight(l)
  const style = l.captionStyle ?? 'word'
  const accent = l.accent ?? '#ffd84d'
  const stroke = l.strokeWidth ?? 0
  ctx.font = textFont(l)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  ctx.lineWidth = stroke
  ctx.strokeStyle = l.strokeColor ?? '#000000'
  const plate = (x: number, y: number, w: number, color: string, pad: number): void => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x - pad, y - lh / 2, w + pad * 2, lh, size * 0.18)
    ctx.fill()
  }
  const place = lines.map((line, i) => ({ line, x0: -line.width / 2, y: lh * (i + 0.5 - lines.length / 2) }))
  if (style === 'plate') for (const p of place) plate(p.x0, p.y, p.line.width, 'rgba(0, 0, 0, 0.62)', size * 0.32)
  // сначала все обводки, потом буквы: обводка соседа не должна наезжать на слово
  const boxed = (i: number): boolean => style === 'box' && i === now
  for (const { line, x0, y } of place) {
    if (stroke > 0) for (const w of line.words) if (!boxed(w.i)) ctx.strokeText(w.text, x0 + w.x, y)
  }
  for (const { line, x0, y } of place) {
    for (const w of line.words) {
      if (boxed(w.i)) plate(x0 + w.x, y, w.w, accent, size * 0.14)
      ctx.fillStyle = boxed(w.i) ? inkOn(accent) : style === 'word' && w.i === now ? accent : l.color ?? '#ffffff'
      ctx.fillText(w.text, x0 + w.x, y)
    }
  }
}

// ---- Вид «По слову»: крупно одно слово, выстреливает из узкой полоски и дальше медленно растёт ----

const POP = 1.9 // во сколько раз крупнее обычных субтитров
const SHOT = 0.15 // за сколько слово раскрывается
const POP_CHARS = 14

interface PopWord {
  from: number
  words: string[]
  text: string
}
const letters = (w: string): number => w.replace(/[^\p{L}\p{N}]/gu, '').length

// Предлоги и частицы не мелькают отдельно, а идут со следующим словом: «НЕ ПО ПЛАНУ»
const popCache = new WeakMap<Cue, PopWord[]>()
function popWords(cue: Cue | null): PopWord[] {
  if (!cue) return []
  let out = popCache.get(cue)
  if (out) return out
  out = []
  for (const [from, word] of cue.words) {
    const last = out[out.length - 1]
    const tail = last?.words[last.words.length - 1]
    const joins =
      last &&
      (letters(tail) <= 3 || from - last.from < 0.18) &&
      !/[.,!?…:;]$/.test(tail) &&
      last.text.length + 1 + word.length <= POP_CHARS
    if (joins) {
      last.words.push(word)
      last.text = last.words.join(' ')
    } else out.push({ from, words: [word], text: word })
  }
  popCache.set(cue, out)
  return out
}

function popNow(l: Layer): { text: string; age: number } | null {
  const t = l._cue?.t ?? 0
  let now: PopWord | null = null
  for (const w of popWords(l._cue?.cue ?? null)) if (w.from <= t + 1e-4) now = w
  if (!now) return null
  const text = now.words.map((w) => shown(l, w)).join(' ').replace(/[.,:;…—-]+$/, '')
  return { text, age: Math.max(0, t - now.from) }
}

// Кегль слова: длинное ужимается до ширины строки
function popFit(l: Layer, text: string): { size: number; w: number } {
  let size = (l.fontSize ?? 48) * POP
  measureCtx.font = textFont(l, size, '900 ')
  let w = measureCtx.measureText(text.toUpperCase()).width
  const room = l.width ?? Infinity
  if (w > room) {
    size *= room / w
    w = room
  }
  return { size, w }
}

// Объёмное слово рисуется один раз и дальше только растягивается: десятки проходов на кадр не нужны
interface Sprite {
  img: HTMLCanvasElement
  w: number
  h: number
}
const sprites = new Map<string, Sprite>()
function popSprite(l: Layer, raw: string, k: number): Sprite {
  const { size, w } = popFit(l, raw)
  const text = raw.toUpperCase()
  const font = textFont(l, size * k, '900 ')
  const accent = l.accent ?? '#ffd84d'
  const edge = ((l.strokeWidth ?? 0) * size) / (l.fontSize ?? 48)
  const key = [text, font, accent, l.strokeColor, edge.toFixed(2)].join('|')
  const have = sprites.get(key)
  if (have) return have
  const pad = size * 0.6
  const depth = size * 0.075
  const img = document.createElement('canvas')
  const [sw, sh] = [w + pad * 2, size * 1.2 + pad * 2]
  img.width = Math.ceil(sw * k)
  img.height = Math.ceil(sh * k)
  const c = img.getContext('2d') as Ctx
  c.font = font
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  const [x, y, d] = [img.width / 2, img.height / 2, depth * k]
  // свечение цветом слова
  c.shadowColor = accent
  c.shadowBlur = size * 0.5 * k
  c.fillStyle = accent
  c.globalAlpha = 0.75
  c.fillText(text, x, y + d / 2)
  c.globalAlpha = 1
  c.shadowBlur = 0
  c.shadowColor = 'transparent'
  // тёмный контур вокруг букв вместе с их боковой гранью
  if (edge > 0) {
    c.strokeStyle = l.strokeColor ?? '#000000'
    c.lineWidth = edge * k
    for (let i = Math.ceil(d); i >= 0; i -= 2) c.strokeText(text, x, y + i)
  }
  c.fillStyle = mix(accent, 0, 0.55)
  for (let i = Math.ceil(d); i > 0; i--) c.fillText(text, x, y + i)
  const face = c.createLinearGradient(0, y - size * 0.4 * k, 0, y + size * 0.4 * k)
  face.addColorStop(0, mix(accent, 255, 0.65))
  face.addColorStop(0.55, accent)
  face.addColorStop(1, mix(accent, 0, 0.12))
  c.fillStyle = face
  c.fillText(text, x, y)
  if (sprites.size >= 24) sprites.delete(sprites.keys().next().value as string)
  const made = { img, w: sw, h: sh }
  sprites.set(key, made)
  return made
}

function drawPop(ctx: Ctx, l: Layer): void {
  const now = popNow(l)
  if (!now?.text) return
  const s = popSprite(l, now.text, +pixelScale(ctx).toFixed(2))
  const p = clamp(now.age / SHOT)
  const grow = 1 + 0.07 * clamp(now.age / 1.4)
  const sy = (1.14 - 0.14 * outCubic(p)) * grow
  const alpha = ctx.globalAlpha
  const stamp = (sx: number, a: number): void => {
    ctx.globalAlpha = alpha * a
    ctx.drawImage(s.img, (-s.w / 2) * sx, (-s.h / 2) * sy, s.w * sx, s.h * sy)
  }
  const width = (age: number): number => (0.35 + 0.65 * outBack(clamp(age / SHOT))) * grow
  // смаз движения: те же буквы в соседние мгновения, пока слово раскрывается
  if (p < 1) for (let i = 9; i > 0; i--) stamp(width(now.age + i * 0.005), 0.1)
  stamp(width(now.age), clamp(0.45 + p))
  ctx.globalAlpha = alpha
}
