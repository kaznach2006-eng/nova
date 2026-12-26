// Стили титров: пара шрифтов, выделенное слово, раскладка и своё движение на входе и выходе.
// Кадр зависит только от времени слоя, поэтому просмотр, перемотка и экспорт совпадают.
import type { Layer } from './document'
import { balance, clamp, inkOn, pixelScale } from './textKit'

type Ctx = CanvasRenderingContext2D

export type TitleId = 'poster' | 'mag' | 'cinema' | 'punch' | 'hand' | 'echo' | 'log' | 'glitch' | 'bars' | 'brush' | 'neon'

interface Face {
  family: string
  weight: number
  italic?: boolean
  caps?: boolean
  size: number // доля кегля слоя
  track?: number // разрядка, доля кегля
}

export interface TitleStyle {
  name: string
  hint: string
  sample: { text: string; hot: number } // что написано на карточке в панели
  main: Face
  hot: Face // выделенное слово
  color: string
  accent: string
  align: 'left' | 'center'
  lead: number // расстояние между строками в высотах прописной буквы
  below?: number // сколько места оставить над и под выделенной строкой, доля её прописной
  after?: number // добавка только под выделенной строкой: там проходит дуга
  solo?: boolean // выделенное слово стоит отдельной строкой
  stack?: boolean // каждая строка растянута на всю ширину
  size: number // кегль нового титра, доля короткой стороны кадра
  wide: number // ширина строки, доля кадра
  y: number // куда встаёт новый титр, доля высоты кадра
  inTime: number // сколько собирается одна часть
  step: number // через сколько начинается следующая
  outTime: number
  by: 'line' | 'word' | 'letter'
}

const SOFIA = 'Sofia Sans Extra Condensed'

export const TITLES: Record<TitleId, TitleStyle> = {
  poster: {
    name: 'Афиша', hint: 'Узкие жирные строки встают во всю ширину и выезжают одна за другой', sample: { text: 'НОЧЬ ГОРОДА', hot: 1 },
    main: { family: SOFIA, weight: 900, caps: true, size: 1, track: -0.005 },
    hot: { family: SOFIA, weight: 900, caps: true, size: 1, track: -0.005 },
    color: '#f6f3ec', accent: '#ffcf3f', align: 'center', lead: 1.16, stack: true,
    size: 0.2, wide: 0.8, y: 0.3, inTime: 0.6, step: 0.075, outTime: 0.32, by: 'line'
  },
  mag: {
    name: 'Журнал', hint: 'Спокойный шрифт, главное слово крупным курсивом', sample: { text: 'Мой город', hot: 1 },
    main: { family: 'Manrope', weight: 600, size: 0.66, track: -0.035 },
    hot: { family: 'Playfair Display', weight: 500, italic: true, size: 1.42, track: -0.03 },
    color: '#ffffff', accent: '#ffe9c9', align: 'left', lead: 1.5, after: 0.34,
    size: 0.118, wide: 0.84, y: 0.3, inTime: 0.6, step: 0.03, outTime: 0.35, by: 'letter'
  },
  cinema: {
    name: 'Кино', hint: 'Широко расставленные буквы проступают, как в заставке фильма', sample: { text: 'первая зима', hot: 1 },
    main: { family: 'Montserrat', weight: 500, caps: true, size: 0.3, track: 0.44 },
    hot: { family: 'Cormorant', weight: 500, caps: true, size: 1.5, track: 0.1 },
    color: '#f2efe9', accent: '#f2efe9', align: 'center', lead: 2.1, solo: true,
    size: 0.125, wide: 0.88, y: 0.42, inTime: 1.1, step: 0.05, outTime: 0.6, by: 'letter'
  },
  punch: {
    name: 'Удар', hint: 'Слова впечатываются по одному, главное на цветной плашке', sample: { text: 'жми газ', hot: 1 },
    main: { family: 'Unbounded', weight: 900, caps: true, size: 0.72, track: -0.04 },
    hot: { family: 'Unbounded', weight: 900, caps: true, size: 1.06, track: -0.045 },
    color: '#ffffff', accent: '#ff4b2b', align: 'center', lead: 1.62, solo: true,
    size: 0.115, wide: 0.88, y: 0.3, inTime: 0.2, step: 0.13, outTime: 0.16, by: 'word'
  },
  hand: {
    name: 'Росчерк', hint: 'Жирный текст, а поверх него слово от руки', sample: { text: 'почти даром', hot: 1 },
    main: { family: 'Oswald', weight: 700, caps: true, size: 1, track: -0.01 },
    hot: { family: 'Caveat', weight: 700, size: 1.75 },
    color: '#ffffff', accent: '#ffd23f', align: 'center', lead: 1.34, solo: true, below: 0.42,
    size: 0.125, wide: 0.86, y: 0.3, inTime: 0.5, step: 0.07, outTime: 0.3, by: 'word'
  },
  echo: {
    name: 'Эхо', hint: 'За главным словом расходятся его контуры', sample: { text: 'эхо', hot: 0 },
    main: { family: 'Montserrat', weight: 700, caps: true, size: 0.34, track: 0.06 },
    hot: { family: SOFIA, weight: 900, caps: true, size: 2.5, track: -0.005 },
    color: '#ffffff', accent: '#d8ff3e', align: 'center', lead: 1.5, solo: true, below: 0.62,
    size: 0.14, wide: 0.86, y: 0.34, inTime: 0.7, step: 0.08, outTime: 0.3, by: 'line'
  },
  log: {
    name: 'Хроника', hint: 'Место и время: печатается, как запись с камеры', sample: { text: 'LS 22:21', hot: 1 },
    main: { family: 'JetBrains Mono', weight: 600, size: 0.5 },
    hot: { family: 'JetBrains Mono', weight: 800, caps: true, size: 0.5 },
    color: '#ffffff', accent: '#ffffff', align: 'left', lead: 2.25,
    size: 0.125, wide: 0.84, y: 0.22, inTime: 0.001, step: 0.035, outTime: 0.2, by: 'letter'
  },
  glitch: {
    name: 'Сбой', hint: 'Собирается из сдвинутых полос и изредка дёргается', sample: { text: 'сбой', hot: 0 },
    main: { family: 'Tektur', weight: 800, caps: true, size: 0.8, track: -0.01 },
    hot: { family: 'Tektur', weight: 900, caps: true, size: 1.25, track: -0.02 },
    color: '#ffffff', accent: '#3dffd0', align: 'center', lead: 1.42,
    size: 0.12, wide: 0.86, y: 0.3, inTime: 0.5, step: 0, outTime: 0.22, by: 'line'
  },
  bars: {
    name: 'Плашка', hint: 'Каждая строка на своей полосе, полосы выезжают слева', sample: { text: 'Мой итог', hot: 1 },
    main: { family: 'Manrope', weight: 800, size: 0.62, track: -0.03 },
    hot: { family: 'Manrope', weight: 800, size: 0.95, track: -0.04 },
    color: '#ffffff', accent: '#ffcf3f', align: 'left', lead: 2.22, solo: true,
    size: 0.12, wide: 0.8, y: 0.7, inTime: 0.5, step: 0.1, outTime: 0.3, by: 'line'
  },
  brush: {
    name: 'Кисть', hint: 'Жирные буквы маркером со свечением влетают по одной и чуть пляшут, как в инфографике', sample: { text: 'крупный куш', hot: 1 },
    main: { family: 'Shantell Sans', weight: 800, caps: true, size: 1, track: -0.02 },
    hot: { family: 'Shantell Sans', weight: 800, caps: true, size: 1.12, track: -0.02 },
    color: '#ffffff', accent: '#ffffff', align: 'center', lead: 1.3,
    size: 0.11, wide: 0.86, y: 0.3, inTime: 0.42, step: 0.045, outTime: 0.35, by: 'letter'
  },
  neon: {
    name: 'Неон', hint: 'Вывеска: буквы загораются по одной и мигают. Для сумм, призов и цен', sample: { text: 'приз 250.000$', hot: 1 },
    main: { family: SOFIA, weight: 700, italic: true, caps: true, size: 0.62, track: 0.03 },
    hot: { family: SOFIA, weight: 800, italic: true, caps: true, size: 1.3, track: 0.015 },
    color: '#f2faff', accent: '#2f9dff', align: 'center', lead: 1.34, solo: true,
    size: 0.15, wide: 0.86, y: 0.3, inTime: 0.5, step: 0.07, outTime: 0.4, by: 'letter'
  }
}
export const TITLE_IDS = Object.keys(TITLES) as TitleId[]

// ---- Какие слова выделены ----

const bare = (w: string): string => w.replace(/[^\p{L}\p{N}]/gu, '')
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean)

// Пока слова не выбраны руками, выделяется самое длинное: обычно оно и главное
export function hotWords(l: Layer): number[] {
  if (l.title?.hot) return l.title.hot
  const words = wordsOf(l.text ?? '')
  let best = -1
  words.forEach((w, i) => {
    if (best < 0 || bare(w).length >= bare(words[best]).length) best = i
  })
  return best < 0 ? [] : [best]
}

// Текст поправили: выделение остаётся на своих словах
export function keepHot(hot: number[], was: string, now: string): number[] | undefined {
  const a = wordsOf(was)
  const b = wordsOf(now)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const shift = b.length - a.length
  const left = [...new Set(hot.map((i) => (i >= a.length - tail ? i + shift : Math.min(i, b.length - 1 - tail))))].filter(
    (i) => i >= 0 && i < b.length
  )
  return hot.length && !left.length ? undefined : left // всё выделенное стёрли: снова выбираем сами
}

// ---- Раскладка ----

interface Word {
  text: string
  hot: boolean
  size: number
  x: number // левый край
  w: number
  line: number
}
interface Line {
  words: Word[]
  x: number
  y: number // базовая линия
  w: number
  cap: number // высота прописной
  up: number // запас сверху под «Ё» и «Й» и выносные строчных
  size: number
}
interface Layout {
  lines: Line[]
  w: number
  h: number
  letters: number
  words: number
}

const ruler = document.createElement('canvas').getContext('2d') as Ctx
const fontOf = (f: Face, size: number): string => `${f.italic ? 'italic ' : ''}${f.weight} ${size}px "${f.family}", sans-serif`
function pen(ctx: Ctx, f: Face, size: number): void {
  ctx.font = fontOf(f, size)
  ctx.letterSpacing = `${((f.track ?? 0) * size).toFixed(3)}px`
}
function widthOf(text: string, f: Face, size: number): number {
  pen(ruler, f, size)
  return ruler.measureText(text).width - (f.track ?? 0) * size // разрядка после последней буквы не в счёт
}
const caps = new Map<string, number>()
function capOf(f: Face): number {
  let c = caps.get(f.family)
  if (!c) {
    ruler.font = fontOf(f, 200)
    ruler.letterSpacing = '0px'
    caps.set(f.family, (c = ruler.measureText('Н').actualBoundingBoxAscent / 200))
  }
  return c
}

const layouts = new Map<string, Layout>()
export function forgetTitles(): void {
  layouts.clear()
  caps.clear()
}

const short = (w: string): boolean => /^[«"(]?\p{L}{1,2}$/u.test(w)

function layoutOf(l: Layer, st: TitleStyle): Layout {
  const base = l.fontSize ?? 48
  const hot = hotWords(l)
  const key = [l.title?.style, base, l.wrap, l.align, hot.join(), l.text].join('|')
  const have = layouts.get(key)
  if (have) return have
  const room = l.wrap ?? (st.stack ? base * 5 : Infinity)
  let n = 0
  const rows: { text: string; hot: boolean }[][] = []
  for (const p of (l.text ?? '').split('\n')) {
    const words = wordsOf(p).map((w) => {
      const marked = hot.includes(n++)
      return { text: (marked ? st.hot : st.main).caps ? w.toUpperCase() : w, hot: marked }
    })
    // выделенное слово отдельной строкой: режем абзац вокруг него
    const parts: (typeof words)[] = []
    for (const w of words) {
      const last = parts[parts.length - 1]
      if (last && !(st.solo && last[last.length - 1].hot !== w.hot)) last.push(w)
      else parts.push([w])
    }
    if (st.stack && words.length) rows.push(...stackRows(words, st, room))
    else
      for (const part of parts) {
        const gap = gapOf(part, st, base)
        const ws = part.map((w) => widthOf(w.text, w.hot ? st.hot : st.main, faceOf(w, st).size * base))
        const width = (from: number, to: number): number => ws.slice(from, to).reduce((s, x) => s + x, gap * (to - from - 1))
        rows.push(...balance(part.map((w) => w.text), room + 0.5, width).map(([from, to]) => part.slice(from, to)))
      }
  }
  const align = l.align ?? st.align
  const lines: Line[] = rows.map((row, line) => {
    let scale = 1
    const measure = (): Line => {
      let x = 0
      let size = 0
      let cap = 0
      let at = 0
      const words = row.map((w): Word => {
        const f = faceOf(w, st)
        const s = f.size * base * scale
        const width = widthOf(w.text, f, s)
        const word = { text: w.text, hot: w.hot, size: s, x, w: width, line }
        x += width + gapOf(row, st, base) * scale
        // курсив заваливается на соседа: рядом с другим шрифтом просвет шире
        const next = row[++at]
        if (next && next.hot !== w.hot && st.main.family !== st.hot.family) x += base * scale * 0.13
        size = Math.max(size, s)
        cap = Math.max(cap, s * capOf(f))
        return word
      })
      return { words, x: 0, y: 0, w: x - gapOf(row, st, base) * scale, cap, up: 0, size }
    }
    let made = measure()
    const most = st.stack ? Math.min(room / made.w, (room * 0.42) / made.cap) : Math.min(1, room / made.w)
    if (Math.abs(most - 1) > 1e-3) {
      scale = most
      made = measure()
    }
    made.up = made.words.some((w) => /[ЁЙ]/.test(w.text)) ? made.size * 0.2 : made.words.some((w) => /[а-яёa-z]/.test(w.text)) ? made.size * 0.08 : 0
    return made
  })
  const w = Math.max(10, ...lines.map((x) => x.w))
  let y = 0
  lines.forEach((line, i) => {
    if (i) {
      const prev = lines[i - 1]
      // просвет считаем от меньшей из соседних строк: рядом с огромным словом мелкая не улетает
      y += line.cap + (st.lead - 1) * (st.stack ? 0.14 * w : Math.min(line.cap, prev.cap) * 0.6 + Math.max(line.cap, prev.cap) * 0.25)
      if (st.stack) y += line.up * 0.8
      if (st.after && isHot(prev)) y += st.after * prev.cap
      if (st.below) y += st.below * (isHot(prev) ? prev.cap : isHot(line) ? line.cap * (st.hot.family === 'Caveat' ? 0.15 : 1) : 0)
    } else y = line.cap
    line.y = y
    line.x = align === 'left' ? -w / 2 : align === 'right' ? w / 2 - line.w : -line.w / 2
    for (const word of line.words) word.x += line.x
  })
  const h = y
  for (const line of lines) line.y -= h / 2
  const made = {
    lines, w, h: Math.max(10, h),
    letters: lines.reduce((s, x) => s + x.words.reduce((k, v) => k + Array.from(v.text).length, 0), 0),
    words: lines.reduce((s, x) => s + x.words.length, 0)
  }
  if (layouts.size > 200) layouts.clear()
  layouts.set(key, made)
  return made
}

const isHot = (line: Line): boolean => line.words.some((w) => w.hot)
const faceOf = (w: { hot: boolean }, st: TitleStyle): Face => (w.hot ? st.hot : st.main)
function gapOf(row: { hot: boolean }[], st: TitleStyle, base: number): number {
  const f = row.some((w) => !w.hot) ? st.main : st.hot
  return widthOf(' ', f, f.size * base) + 2 * (f.track ?? 0) * f.size * base
}

// Афиша: перебираем, где порвать фразу, чтобы строки во всю ширину вышли разной высоты, а главное слово — самым крупным
function stackRows<T extends { text: string; hot: boolean }>(words: T[], st: TitleStyle, room: number): T[][] {
  const one = words.map((w) => widthOf(w.text, st.main, 100))
  const gap = widthOf(' ', st.main, 100)
  const cut = (list: T[], ws: number[], mask: number): { rows: T[][]; caps: number[] } => {
    const rows: T[][] = [[]]
    const widths = [0]
    list.forEach((w, i) => {
      const k = rows.length - 1
      widths[k] += ws[i] + (rows[k].length ? gap : 0)
      rows[k].push(w)
      if (mask & (1 << i) && i < list.length - 1) {
        rows.push([])
        widths.push(0)
      }
    })
    return { rows, caps: widths.map((w) => (room / w) * 100 * capOf(st.main)) }
  }
  const out: T[][] = []
  // длинную фразу собираем кусками по десять слов: перебор остаётся мгновенным
  for (let from = 0; from < words.length; from += 10) {
    const list = words.slice(from, from + 10)
    const ws = one.slice(from, from + 10)
    // чем длиннее фраза, тем мельче строки: вся афиша остаётся примерно квадратом
    const tall = room * (words.length > 10 ? (1.15 * list.length) / words.length : 0.85)
    const thin = room * (words.length > 10 ? 0.06 : 0.09)
    let best: T[][] = [list]
    let least = Infinity
    for (let mask = 0; mask < 1 << (list.length - 1); mask++) {
      const { rows, caps: hs } = cut(list, ws, mask)
      const real = hs.map((h) => Math.min(h, room * 0.42))
      const total = real.reduce((s, h) => s + h, 0)
      let cost = 1.6 * Math.abs(Math.log(total / tall))
      const top = Math.max(...real)
      rows.forEach((row, i) => {
        cost += hs[i] > real[i] ? Math.log(hs[i] / real[i]) * 2.5 : 0
        if (real[i] < thin) cost += 1.2
        if (i < rows.length - 1 && short(row[row.length - 1].text)) cost += 2
        const marked = row.filter((w) => w.hot).length
        if (marked && marked < row.length) cost += 1.4
        if (marked) cost += Math.log(top / real[i]) * 0.9
      })
      if (cost < least) {
        least = cost
        best = rows
      }
    }
    out.push(...best)
  }
  return out
}

// ---- Время ----

const styleOf = (l: Layer): TitleStyle => TITLES[l.title?.style ?? 'poster']
function partsOf(st: TitleStyle, box: Layout): number {
  return st.by === 'line' ? box.lines.length : st.by === 'word' ? box.words : box.letters
}
// длинный текст собирается не дольше двух секунд
const stepOf = (st: TitleStyle, n: number): number => Math.min(st.step, 1.8 / Math.max(1, n))

export function titleTime(l: Layer): number {
  const st = styleOf(l)
  const n = partsOf(st, layoutOf(l, st))
  const late = l.title?.style === 'hand' ? 0.55 : l.title?.style === 'mag' ? 0.3 : l.title?.style === 'echo' ? 0.4 : 0
  const wait = l.stage?.kind === 'frame' && (l.inPoint ?? 0) > 0 ? 0.42 : 0 // см. FRAME_WAIT в stage.ts
  return stepOf(st, n) * (n - 1) + st.inTime + late + wait
}
export function titleSize(l: Layer): { w: number; h: number } {
  const { w, h } = layoutOf(l, styleOf(l))
  return { w: Math.ceil(w), h: Math.ceil(h) }
}

// Сколько над первой строкой занимают точки «Ё» и дужка «Й»
export const titleUp = (l: Layer): number => layoutOf(l, styleOf(l)).lines[0]?.up ?? 0

// Высота, на которой новый титр целиком стоит в кадре и по возможности на месте, заданном стилем
export function titleY(l: Layer, frameHeight: number): number {
  const half = (titleSize(l).h * l.scale) / 2 + frameHeight * 0.05
  const want = frameHeight * styleOf(l).y
  return Math.round(half * 2 > frameHeight ? frameHeight / 2 : Math.max(half, Math.min(frameHeight - half, want)))
}

const outExpo = (p: number): number => (p >= 1 ? 1 : 1 - 2 ** (-10 * p))
const inCubic = (p: number): number => p * p * p
const rand = (n: number): number => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return x - Math.floor(x)
}

// ---- Отрисовка ----

const INK = '#17181c'
const FLAME = '#f5700c'

interface Shot {
  ctx: Ctx
  st: TitleStyle
  box: Layout
  t: number // секунд от начала
  left: number // секунд до конца
  color: string
  accent: string
  k: number // пикселей холста на единицу слоя
  alpha: number
  ink: string // цвет тонких выделенных слов: на светлой сцене они тёмные, цветным остаётся росчерк
  lit: boolean // буквы светятся
  light: string
}

export function drawTitle(ctx: Ctx, l: Layer): void {
  const st = styleOf(l)
  const box = layoutOf(l, st)
  if (!box.letters) return
  // короткий титр: вход и выход ужимаются, чтобы осталось время прочитать
  const age = l._age ?? Infinity
  const left = l._left ?? Infinity
  const life = age + left
  if (age < 0) return
  const pace = Math.max(1, (titleTime(l) + st.outTime) / Math.max(0.2, life * 0.6))
  const id = l.title?.style ?? 'poster'
  const plates = id === 'bars' || id === 'log' // буквы стоят на своих полосах
  const day = l.stage?.kind === 'studio' && !plates
  // на светлом фоне белые буквы пропали бы; цвет, выбранный руками, не трогаем
  const color = day && (l.color ?? st.color) === st.color ? INK : (l.color ?? st.color)
  const accent = day && (l.accent ?? st.accent) === st.accent ? FLAME : (l.accent ?? st.accent)
  const s: Shot = {
    ctx, st, box, t: age * pace, left: left * pace, color, accent, k: pixelScale(ctx), alpha: ctx.globalAlpha,
    ink: day ? color : accent,
    lit: !plates && (l.stage?.kind === 'film' || l.stage?.kind === 'glow'),
    light: l.stage?.kind === 'glow' ? accent : 'rgba(255, 214, 170, 0.55)' // на плёнке свет тёплый, а не цветной
  }
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.textRendering = 'geometricPrecision' // медленный наезд без дрожи букв
  const on = clamp(s.t / 0.4) * clamp(s.left / Math.max(0.15, st.outTime))
  if (!plates && !l.stage) scrim(s, on)
  // после сборки титр едва заметно приближается: кадр не стоит мёртвым
  const drift = plates || age === Infinity ? 1 : 1 + 0.035 * (1 - Math.exp(-age / 3.5))
  ctx.scale(drift, drift)
  if (s.lit) {
    // пока строка едет из прорези, свечение срезалось бы по её краю: разгорается, когда буквы встали
    const late = id === 'poster' || id === 'hand' ? titleTime(l) - 0.25 : 0.1
    const power = clamp((s.t - late) / 0.5) * clamp((s.left - st.outTime) / 0.15 + 1) * (late > 0.1 && s.left < st.outTime + 0.15 ? clamp((s.left - st.outTime) / 0.15) : 1)
    ctx.shadowColor = s.light
    ctx.shadowBlur = power * Math.min(box.h * 0.4, (l.fontSize ?? 48) * 0.42) * s.k
  }
  DRAW[id](s)
  ctx.restore()
}

// Мягкое затемнение под буквами вместо обводки: читается на любом кадре и не бросается в глаза
function scrim({ ctx, box, alpha }: Shot, on: number): void {
  const r = 1
  ctx.save()
  ctx.scale(box.w * 0.78, box.h * 0.75 + box.w * 0.16)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
  for (const [at, a] of [[0, 0.42], [0.45, 0.3], [0.75, 0.1], [1, 0]]) g.addColorStop(at, `rgba(6, 8, 14, ${a})`)
  ctx.fillStyle = g
  ctx.globalAlpha = alpha * on
  ctx.fillRect(-r, -r, 2 * r, 2 * r)
  ctx.restore()
}

function put(s: Shot, w: Word, y: number, color?: string, x = w.x): void {
  pen(s.ctx, faceOf(w, s.st), w.size)
  s.ctx.fillStyle = color ?? (w.hot ? s.accent : s.color)
  s.ctx.fillText(w.text, x, y)
}
// 0..1: насколько часть n уже собралась и насколько ещё не ушла
const inAt = (s: Shot, n: number, of: number, time = s.st.inTime): number => clamp((s.t - n * stepOf(s.st, of)) / time)
const outAt = (s: Shot, n = 0, step = 0): number => 1 - clamp((s.left - (n ? n * step : 0)) / s.st.outTime)
const eachWord = (s: Shot, fn: (w: Word, line: Line, n: number) => void): void => {
  let n = 0
  for (const line of s.box.lines) for (const w of line.words) fn(w, line, n++)
}
// Прорезь, из которой выезжает строка
function slot(s: Shot, line: Line): void {
  if (s.lit && s.ctx.shadowBlur > 0) return // строка уже стоит на месте
  const pad = line.size * 0.12
  s.ctx.beginPath()
  s.ctx.rect(line.x - pad, line.y - line.cap - Math.max(line.up, line.size * 0.05), line.w + pad * 2, line.cap + Math.max(line.up, line.size * 0.05) + line.size * 0.24)
  s.ctx.clip()
}

// Яркость неоновой буквы за первые доли секунды: вспыхнула, погасла, вспыхнула ярче, загорелась
const STRIKE: [number, number][] = [[0, 0], [0.08, 0.7], [0.18, 0.08], [0.34, 1.15], [0.44, 0.25], [0.56, 0.9], [0.7, 0.75], [1, 1]]
function strike(a: number): number {
  if (a <= 0) return 0
  for (let i = 1; i < STRIKE.length; i++) {
    const [t1, v1] = STRIKE[i]
    const [t0, v0] = STRIKE[i - 1]
    if (a <= t1) return v0 + (v1 - v0) * ((a - t0) / (t1 - t0))
  }
  return 1
}

const DRAW: Record<TitleId, (s: Shot) => void> = {
  neon(s) {
    // незажжённая трубка видна тускло; горящая — белая сердцевина и два ореола цвета акцента
    const out = outAt(s)
    if (out >= 1) return
    const show = clamp(s.t / 0.25) * (1 - inCubic(out))
    const life = Math.min(s.t, 1e4)
    const weak = Math.floor(rand(s.box.letters + 3) * s.box.letters) // у вывески всегда барахлит одна буква
    const tubes: { ch: string; x: number; y: number; w: Word; on: number }[] = []
    for (const line of s.box.lines) {
      for (const w of line.words) {
        pen(s.ctx, faceOf(w, s.st), w.size)
        let head = ''
        for (const ch of Array.from(w.text)) {
          const k = tubes.length
          let on = strike(inAt(s, k, s.box.letters))
          if (on >= 1 && k === weak && s.t < 1e4) {
            const beat = life % 3.1
            if (beat > 2.72 && beat < 2.98) on = Math.floor(beat * 30) % 2 ? 0.35 : 1
          }
          // на выходе буквы гаснут вразнобой
          on *= 1 - strike(clamp((out - rand(k + 11) * 0.5) / 0.5))
          tubes.push({ ch, x: w.x + s.ctx.measureText(head).width, y: line.y, w, on })
          head += ch
        }
      }
    }
    s.ctx.save()
    s.ctx.shadowColor = 'transparent'
    // сначала все ореолы, потом все сердцевины: свет соседней буквы не ложится поверх белого
    for (const glow of [true, false]) {
      for (const { ch, x, y, w, on } of tubes) {
        pen(s.ctx, faceOf(w, s.st), w.size)
        if (glow) {
          s.ctx.shadowColor = 'transparent'
          s.ctx.fillStyle = s.accent
          s.ctx.globalAlpha = s.alpha * show * 0.3
          s.ctx.fillText(ch, x, y)
        }
        if (on <= 0.02) continue
        s.ctx.globalAlpha = s.alpha * Math.min(1, on)
        if (glow) {
          s.ctx.shadowColor = s.accent
          for (const r of [0.42, 0.16, 0.05]) {
            s.ctx.shadowBlur = w.size * r * s.k * (0.6 + 0.4 * on)
            s.ctx.fillText(ch, x, y)
          }
        } else {
          s.ctx.shadowColor = 'transparent'
          s.ctx.fillStyle = s.color
          s.ctx.fillText(ch, x, y)
        }
      }
    }
    s.ctx.restore()
  },

  brush(s) {
    // каждая буква прилетает из глубины с поворотом и встаёт чуть наискось, как написанная от руки;
    // свечение мягкое и белое; на выходе буквы разлетаются вперёд, на зрителя
    const out = outAt(s)
    if (out >= 1) return
    const glow = Math.min(s.box.h * 0.5, s.box.w * 0.05) * s.k
    let n = 0
    for (const line of s.box.lines) {
      for (const w of line.words) {
        pen(s.ctx, faceOf(w, s.st), w.size)
        let head = ''
        for (const ch of Array.from(w.text)) {
          const x = w.x + s.ctx.measureText(head).width
          const cw = s.ctx.measureText(ch).width
          head += ch
          const k = n++
          const a = inAt(s, k, s.box.letters)
          if (a <= 0) continue
          const e = outExpo(a)
          const tilt = (rand(k) - 0.5) * 0.16 + Math.sin(s.t * 2.2 + k) * 0.015
          const spin = (1 - e) * (rand(k + 7) > 0.5 ? 1 : -1) * 1.1
          const big = 1 + (1 - e) * 1.4 + inCubic(out) * 2.2
          const lift = (1 - e) * w.size * (0.6 + rand(k + 3) * 0.5) - (rand(k + 5) - 0.5) * w.size * 0.06
          s.ctx.save()
          s.ctx.globalAlpha = s.alpha * clamp(a * 3) * (1 - out)
          s.ctx.translate(x + cw / 2, line.y - line.cap / 2 + lift)
          s.ctx.rotate(tilt + spin)
          s.ctx.scale(big, big)
          s.ctx.shadowColor = 'rgba(255, 255, 255, 0.75)'
          s.ctx.shadowBlur = glow * (0.6 + 0.4 * e)
          s.ctx.fillStyle = w.hot ? s.accent : s.color
          s.ctx.fillText(ch, -cw / 2, line.cap / 2)
          s.ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
          s.ctx.shadowBlur = glow * 0.35
          s.ctx.shadowOffsetY = glow * 0.12
          s.ctx.fillText(ch, -cw / 2, line.cap / 2)
          s.ctx.restore()
        }
      }
    }
  },

  poster(s) {
    s.box.lines.forEach((line, i) => {
      const a = inAt(s, i, s.box.lines.length)
      if (a <= 0) return
      const far = line.cap + line.size * 0.3
      const dy = (1 - outExpo(a)) * far - inCubic(outAt(s, s.box.lines.length - 1 - i, 0.04)) * far
      s.ctx.save()
      slot(s, line)
      for (const w of line.words) put(s, w, line.y + dy)
      s.ctx.restore()
    })
  },

  mag(s) {
    const out = outAt(s)
    if (out >= 1) return
    let n = 0
    eachWord(s, (w, line) => {
      const chars = Array.from(w.text)
      const first = n
      n += chars.length
      const color = w.hot ? s.ink : s.color
      const y = line.y - out * w.size * 0.08
      s.ctx.save()
      s.ctx.globalAlpha = s.alpha * (1 - out)
      // слово собралось — рисуем его целиком, так межбуквенные пары точнее
      if (inAt(s, n - 1, s.box.letters) >= 1) {
        soft(s, out * 0.12 * w.size)
        put(s, w, y, color)
      } else {
        // буквы поднимаются волной, каждая из своего расфокуса
        pen(s.ctx, faceOf(w, s.st), w.size)
        s.ctx.fillStyle = color
        let head = ''
        chars.forEach((ch, i) => {
          const x = w.x + s.ctx.measureText(head).width
          head += ch
          const a = inAt(s, first + i, s.box.letters)
          if (a <= 0) return
          const e = outExpo(a)
          s.ctx.save()
          s.ctx.globalAlpha *= clamp(a * 2.4)
          soft(s, (1 - e) * 0.09 * w.size)
          s.ctx.fillText(ch, x, y + (1 - e) * w.size * 0.42)
          s.ctx.restore()
        })
      }
      s.ctx.restore()
      if (w.hot) stroke(s, w, line, clamp((s.t - n * stepOf(s.st, s.box.letters) - 0.1) / 0.55), out)
    })
  },

  cinema(s) {
    const out = outAt(s)
    const spread = 1 + 0.07 * (1 - Math.exp(-Math.min(s.t, 60) / 2.6)) // буквы всё время чуть расходятся
    let n = 0
    for (const line of s.box.lines) {
      for (const w of line.words) {
        pen(s.ctx, faceOf(w, s.st), w.size)
        let head = ''
        for (const ch of Array.from(w.text)) {
          const x = w.x + s.ctx.measureText(head).width
          head += ch
          // буквы проступают вразнобой, а не строем
          const a = clamp((s.t - rand(n++) * 0.8) / s.st.inTime)
          if (a <= 0) continue
          s.ctx.save()
          s.ctx.globalAlpha = s.alpha * a * a * (3 - 2 * a) * (1 - out)
          soft(s, ((1 - a) ** 2 * 0.14 + out * 0.06) * w.size)
          s.ctx.fillStyle = w.hot ? s.ink : s.color
          s.ctx.fillText(ch, x * spread, line.y)
          s.ctx.restore()
        }
      }
    }
  },

  punch(s) {
    const out = outAt(s)
    let shake = 0
    eachWord(s, (_w, _l, n) => {
      const since = s.t - n * stepOf(s.st, s.box.words) - s.st.inTime * 0.6
      if (since > 0) shake += Math.exp(-since * 16) * Math.cos(since * 70)
    })
    s.ctx.translate(0, shake * s.box.w * 0.008)
    eachWord(s, (w, line, n) => {
      const a = inAt(s, n, s.box.words)
      if (a <= 0 || out >= 1) return
      const big = 1 + 0.9 * (1 - outExpo(a)) + 0.12 * inCubic(out)
      const cx = w.x + w.w / 2
      const cy = line.y - line.cap / 2
      const stamp = (scale: number, alpha: number): void => {
        s.ctx.save()
        s.ctx.globalAlpha = s.alpha * alpha * (1 - out)
        s.ctx.translate(cx, cy)
        s.ctx.rotate(w.hot ? -0.035 : 0)
        s.ctx.scale(scale, scale)
        if (w.hot) {
          const px = w.size * 0.2
          const py = w.size * 0.2
          s.ctx.fillStyle = s.accent
          s.ctx.fillRect(-w.w / 2 - px, -line.cap / 2 - py - line.up, w.w + px * 2, line.cap + py * 2 + line.up)
          s.ctx.shadowBlur = 0 // светится плашка, буквы на ней чёткие
        }
        put(s, w, line.cap / 2, w.hot ? inkOn(s.accent) : undefined, -w.w / 2)
        s.ctx.restore()
      }
      // след от налёта: то же слово мгновением раньше
      if (a < 1) for (let i = 4; i > 0; i--) stamp(big + i * 0.1 * (1 - a), 0.12)
      stamp(big, clamp(a * 3))
    })
  },

  hand(s) {
    const out = outAt(s)
    const plain = s.box.lines.reduce((k, line) => k + line.words.filter((w) => !w.hot).length, 0)
    let n = 0
    for (const line of s.box.lines) {
      for (const w of line.words) {
        if (w.hot) continue
        const a = inAt(s, n++, s.box.words)
        if (a <= 0) continue
        const far = line.cap + line.size * 0.3
        s.ctx.save()
        slot(s, line)
        put(s, w, line.y + (1 - outExpo(a)) * far + inCubic(out) * far)
        s.ctx.restore()
      }
    }
    // слово от руки ложится сверху и пишется слева направо
    let order = 0
    for (const line of s.box.lines) {
      const words = line.words.filter((w) => w.hot)
      if (!words.length) continue
      const from = Math.min(plain, 4) * stepOf(s.st, s.box.words) + 0.12 + order++ * 0.3
      const a = clamp((s.t - from) / 0.7)
      if (a <= 0 || out >= 1) continue
      const reach = 1 - (1 - a) ** 2.2
      s.ctx.save()
      s.ctx.globalAlpha = s.alpha * (1 - out)
      s.ctx.translate(line.x + line.w / 2, line.y - line.cap / 2)
      s.ctx.rotate(-0.085)
      const pad = line.size * 0.35
      const x0 = -line.w / 2 - pad
      s.ctx.beginPath()
      // край пера скошен по наклону букв
      const edge = x0 + (line.w + pad * 2) * reach
      s.ctx.moveTo(x0, -line.size * 1.2)
      s.ctx.lineTo(edge + line.size * 0.25, -line.size * 1.2)
      s.ctx.lineTo(edge - line.size * 0.25, line.size * 1.2)
      s.ctx.lineTo(x0, line.size * 1.2)
      s.ctx.clip()
      for (const w of words) put(s, w, line.cap / 2, undefined, w.x - line.x - line.w / 2)
      s.ctx.restore()
      swash(s, line, clamp((s.t - from - 0.5) / 0.4), out)
    }
  },

  echo(s) {
    const out = outAt(s)
    s.box.lines.forEach((line, i) => {
      const a = inAt(s, i, s.box.lines.length)
      if (a <= 0 || out >= 1) return
      const e = outExpo(a)
      const hot = line.words.some((w) => w.hot)
      s.ctx.save()
      if (!hot) {
        s.ctx.globalAlpha = s.alpha * clamp(a * 2) * (1 - out)
        for (const w of line.words) put(s, w, line.y + (1 - e) * line.size * 0.8)
        s.ctx.restore()
        return
      }
      const open = outExpo(clamp((s.t - i * stepOf(s.st, s.box.lines.length) - 0.18) / 0.9)) * (1 - inCubic(out))
      const breath = 1 + 0.08 * Math.sin(Math.min(s.t, 1e4) * 1.7)
      const zoom = 0.86 + 0.14 * e
      s.ctx.translate(0, line.y)
      s.ctx.scale(zoom, zoom)
      s.ctx.lineWidth = Math.max(line.size * 0.011, 1.2 / s.k)
      for (let c = 3; c > 0; c--) {
        s.ctx.globalAlpha = s.alpha * clamp(a * 2) * open * [0, 0.9, 0.5, 0.22][c]
        for (const w of line.words) {
          pen(s.ctx, faceOf(w, s.st), w.size)
          s.ctx.strokeStyle = s.accent
          for (const side of [-1, 1]) s.ctx.strokeText(w.text, w.x, side * c * line.cap * 0.19 * open * breath)
        }
      }
      s.ctx.globalAlpha = s.alpha * clamp(a * 3) * (1 - out)
      for (const w of line.words) put(s, w, 0)
      s.ctx.restore()
    })
  },

  log(s) {
    const out = outAt(s)
    const step = stepOf(s.st, s.box.letters)
    let n = 0
    s.ctx.globalAlpha = s.alpha * (Math.floor(out * 6) % 2 ? 0.35 : 1) * (out >= 1 ? 0 : 1)
    let caret: { x: number; line: Line } | null = null
    for (const line of s.box.lines) {
      const first = n
      const shown = line.words.map((w) => {
        const chars = Array.from(w.text)
        const count = Math.max(0, Math.min(chars.length, Math.floor((s.t - n * step) / step + 1e-6)))
        n += chars.length
        return { w, text: chars.slice(0, count).join(''), full: count === chars.length }
      })
      if (s.t < first * step) break
      const last = shown.filter((x) => x.text).at(-1)
      const end = last ? last.w.x + widthOf(last.text, faceOf(last.w, s.st), last.w.size) : line.x
      const [px, py] = [line.size * 0.36, line.size * 0.34]
      s.ctx.fillStyle = 'rgba(8, 10, 14, 0.66)'
      s.ctx.fillRect(line.x - px, line.y - line.cap - py, end - line.x + px * 2 + line.size * 0.55, line.cap + py * 2)
      for (const x of shown) {
        if (!x.text) continue
        if (x.w.hot) {
          const p = line.size * 0.16
          s.ctx.fillStyle = s.accent
          s.ctx.fillRect(x.w.x - p, line.y - line.cap - p * 1.1, widthOf(x.text, s.st.hot, x.w.size) + p * 2, line.cap + p * 2.2)
        }
        pen(s.ctx, faceOf(x.w, s.st), x.w.size)
        s.ctx.fillStyle = x.w.hot ? inkOn(s.accent) : s.color
        s.ctx.fillText(x.text, x.w.x, line.y)
      }
      caret = { x: end + line.size * (last?.w.hot ? 0.3 : 0.14), line }
    }
    const done = s.t > s.box.letters * step
    if (caret && (!done || Math.floor(Math.min(s.t, 1e4) * 2) % 2 === 0)) {
      s.ctx.fillStyle = s.color
      s.ctx.fillRect(caret.x, caret.line.y - caret.line.cap, caret.line.size * 0.45, caret.line.cap)
    }
  },

  glitch(s) {
    const a = clamp(s.t / s.st.inTime)
    const out = outAt(s)
    if (a <= 0 || out >= 1) return
    const tick = Math.floor(Math.min(s.t, 1e4) * 24)
    // изредка кадр сбивается на три тика, между сбоями буквы стоят ровно
    const beat = Math.floor(tick / 62)
    const rare = s.t > s.st.inTime + 0.8 && tick % 62 < 4 && s.t < 1e4 ? 0.28 : 0
    const force = Math.max((1 - a) ** 1.5, out, rare)
    const { w, h } = s.box
    const top = -h / 2 - s.box.lines[0].size * 0.25
    const tall = h + s.box.lines[0].size * 0.55
    const text = (dx: number, color?: string): void => {
      for (const line of s.box.lines) for (const word of line.words) put(s, word, line.y, color, word.x + dx)
    }
    if (force < 0.01) return text(0)
    const slices = 9
    for (let i = 0; i < slices; i++) {
      const r = rand(i * 3.1 + tick * 7.7 + beat)
      if (a < 1 && rand(i + tick * 1.9) > a * 2.2 + 0.25) continue
      const dx = (r - 0.5) * w * 0.5 * force * (r > 0.35 ? 1 : 0.15)
      const split = w * 0.022 * (0.4 + force)
      s.ctx.save()
      s.ctx.beginPath()
      s.ctx.rect(-w * 2, top + (tall * i) / slices, w * 4, tall / slices + 0.5)
      s.ctx.clip()
      if (s.ink === s.accent) s.ctx.globalCompositeOperation = 'lighter'
      s.ctx.globalAlpha = s.alpha * 0.8
      text(dx - split, '#ff2a5f')
      text(dx + split, '#19c8ff')
      s.ctx.globalCompositeOperation = 'source-over'
      s.ctx.globalAlpha = s.alpha
      text(dx)
      s.ctx.restore()
    }
  },

  bars(s) {
    s.box.lines.forEach((line, i) => {
      const a = inAt(s, i, s.box.lines.length)
      const out = outAt(s, s.box.lines.length - 1 - i, 0.05)
      if (a <= 0 || out >= 1) return
      const hot = line.words.some((w) => w.hot)
      const px = Math.min(...s.box.lines.map((x) => x.size)) * 0.42
      const py = line.cap * 0.5
      const x = line.x - px
      const width = line.w + px * 2
      const from = x + width * inCubic(out)
      const to = x + width * outExpo(a)
      if (to <= from) return
      const under = line.size * 0.1 // место под «у» и «р»
      s.ctx.save()
      s.ctx.beginPath()
      s.ctx.rect(from, line.y - line.cap - py, to - from, line.cap + py * 2 + under)
      s.ctx.clip()
      const paint = hot ? s.accent : '#0d0f14'
      s.ctx.fillStyle = paint
      s.ctx.fillRect(x, line.y - line.cap - py, width, line.cap + py * 2 + under)
      const rise = 1 - outExpo(clamp(a * 1.5 - 0.3))
      for (const w of line.words) put(s, w, line.y + under / 2 + rise * line.cap * 1.6, hot ? inkOn(s.accent) : s.color)
      s.ctx.restore()
    })
  }
}

function soft(s: Shot, r: number): void {
  if (r * s.k < 0.4) return
  const blur = `blur(${(r * s.k).toFixed(2)}px)`
  s.ctx.filter = s.ctx.filter && s.ctx.filter !== 'none' ? `${s.ctx.filter} ${blur}` : blur
}

// Тонкая дуга под курсивом: сужается к обоим концам
function stroke(s: Shot, w: Word, line: Line, part: number, out: number): void {
  if (part <= 0) return
  const go = 1 - (1 - part) ** 3
  const [x0, len, y] = [w.x + w.w * 0.06, w.w * 0.94, line.y + w.size * 0.235]
  const n = 40
  const at = (u: number): number => y - Math.sin(u * Math.PI * 0.86) * w.size * 0.075 + u * w.size * 0.02
  const half = (u: number): number => w.size * 0.019 * Math.sin(Math.PI * Math.min(1, u * 0.94 + 0.06)) ** 0.7
  s.ctx.save()
  s.ctx.globalAlpha = s.alpha * (1 - out)
  s.ctx.fillStyle = s.accent
  s.ctx.beginPath()
  for (let k = 0; k <= n; k++) s.ctx.lineTo(x0 + len * go * (k / n), at(go * (k / n)) - half(k / n))
  for (let k = n; k >= 0; k--) s.ctx.lineTo(x0 + len * go * (k / n), at(go * (k / n)) + half(k / n))
  s.ctx.fill()
  s.ctx.restore()
}

// Росчерк под словом: ведётся одним движением, к концу тоньше
function swash(s: Shot, line: Line, part: number, out: number): void {
  if (part <= 0) return
  const go = 1 - (1 - part) ** 3
  const len = line.w * 0.82
  s.ctx.save()
  s.ctx.globalAlpha = s.alpha * (1 - out)
  s.ctx.translate(line.x + line.w / 2, line.y - line.cap / 2)
  s.ctx.rotate(-0.085)
  s.ctx.strokeStyle = s.accent
  s.ctx.lineCap = 'round'
  const n = 36
  const at = (k: number): [number, number] => {
    const u = k / n
    return [-len * 0.45 + len * u, line.cap * (0.92 - 0.13 * Math.sin(u * Math.PI * 0.9) + 0.06 * u)]
  }
  for (let k = 0; k < n * go; k++) {
    s.ctx.lineWidth = line.size * (0.018 + 0.045 * Math.sin(Math.PI * Math.min(1, (k / n) * 0.9 + 0.12)))
    s.ctx.beginPath()
    s.ctx.moveTo(...at(k))
    s.ctx.lineTo(...at(Math.min(k + 1, n * go)))
    s.ctx.stroke()
  }
  s.ctx.restore()
}

