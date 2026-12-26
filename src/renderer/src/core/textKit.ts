// Общее для титров и субтитров: перенос строк, кривые движения, цвет букв.
type Ctx = CanvasRenderingContext2D

const BALANCED = 6 // до стольких строк — титр, его строки делаем одной длины; дальше обычный абзац

// Где переносить: куски [от, до) слов. Предлог не остаётся в конце строки, тире не начинает новую
export function balance(words: string[], room: number, width: (from: number, to: number) => number): [number, number][] {
  const chunks: [number, number][] = []
  let glue = false
  words.forEach((w, i) => {
    const last = chunks[chunks.length - 1]
    if (last && (glue || /^[—–-]$/.test(w)) && width(last[0], i + 1) <= room) last[1] = i + 1
    else chunks.push([i, i + 1])
    glue = /^[«"(]?\p{L}{1,2}$/u.test(w)
  })
  const fill = (max: number): [number, number][] => {
    const lines: [number, number][] = []
    for (const [from, to] of chunks) {
      const last = lines[lines.length - 1]
      if (last && width(last[0], to) <= max) last[1] = to
      else lines.push([from, to])
    }
    return lines
  }
  let best = fill(room)
  if (best.length < 2 || best.length > BALANCED) return best
  // самая узкая ширина, при которой строк столько же: последнее слово не висит в одиночестве
  let lo = width(0, words.length) / best.length
  let hi = room
  while (hi - lo > 2) {
    const mid = (lo + hi) / 2
    const lines = fill(mid)
    if (lines.length === best.length && lines.every(([a, b]) => width(a, b) <= mid)) {
      best = lines
      hi = mid
    } else lo = mid
  }
  return best
}

export const clamp = (v: number): number => Math.max(0, Math.min(1, v))
export const outCubic = (p: number): number => 1 - (1 - p) ** 3
export const outBack = (p: number): number => 1 + 2.6 * (p - 1) ** 3 + 1.6 * (p - 1) ** 2 // чуть дальше цели и назад

// Во сколько раз холст крупнее системы координат слоя (4K-экспорт, масштаб слоя)
export function pixelScale(ctx: Ctx): number {
  const m = ctx.getTransform()
  return Math.max(0.1, Math.min(8, Math.hypot(m.a, m.b)))
}

export const rgbOf = (hex: string): number[] => {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
export const mix = (hex: string, to: number, part: number): string =>
  `rgb(${rgbOf(hex).map((v) => Math.round(v + (to - v) * part))})`
// Буквы на цветной рамке: тёмные на светлой, белые на тёмной
export function inkOn(hex: string): string {
  const [r, g, b] = rgbOf(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#ffffff'
}
