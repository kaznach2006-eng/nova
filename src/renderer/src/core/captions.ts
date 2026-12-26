// Субтитры: один слой держит все реплики, поэтому вид и место настраиваются сразу для всех.
// Время реплик — от начала слоя (clipStart): сдвинули полосу — сдвинулись все.
import type { CaptionStyle, Cue, Layer, NovaDocument } from './document'

export type Word = [number, number, string] // начало, конец, текст

export const CAPTION_STYLES: { id: CaptionStyle; name: string; accent: string; stroke: boolean }[] = [
  { id: 'pop', name: 'По слову', accent: '#ffd84d', stroke: true },
  { id: 'word', name: 'Слово цветом', accent: '#ffd84d', stroke: true },
  { id: 'box', name: 'Слово в рамке', accent: '#4c8dff', stroke: true },
  { id: 'plain', name: 'С обводкой', accent: '#ffd84d', stroke: true },
  { id: 'plate', name: 'На плашке', accent: '#ffd84d', stroke: false }
]

const PAUSE = 0.45 // пауза, после которой начинается новая реплика
const LONGEST = 3.5
const HOLD = 0.3 // сколько реплика ещё видна после последнего слова

export const cueText = (c: Cue): string => c.words.map((w) => w[1]).join(' ')

const STEP = 0.01 // шаг огибающей громкости
const GAP = 0.15 // тишина такой длины — уже пауза между словами

// Whisper прихватывает паузу перед словом в само слово, и оно загоралось бы раньше, чем звучит.
// Отрезаем тишину по громкости. Под музыкой тишины нет — там время остаётся как есть.
export function tighten(words: Word[], pcm: Float32Array, rate: number): Word[] {
  const size = Math.round(rate * STEP)
  const env = new Float32Array(Math.ceil(pcm.length / size))
  for (let i = 0; i < env.length; i++) {
    const from = i * size
    const to = Math.min(pcm.length, from + size)
    let sum = 0
    for (let j = from; j < to; j++) sum += pcm[j] * pcm[j]
    env[i] = Math.sqrt(sum / (to - from))
  }
  const loud = Float32Array.from(env).sort()[Math.floor(env.length * 0.95)] ?? 0
  const quiet = (i: number): boolean => (env[i] ?? 0) < loud * 0.04
  return words.map(([from, to, text]) => {
    let a = Math.round(from / STEP)
    let b = Math.round(to / STEP)
    // последняя пауза внутри слова: звук после неё и есть слово
    let run = 0
    for (let i = a; i < b; i++) {
      run = quiet(i) ? run + 1 : 0
      if (run * STEP < GAP - 1e-6) continue
      let end = i + 1
      while (end < b && quiet(end)) end++
      if ((b - end) * STEP >= 0.06) a = end
      else b = Math.max(a + 5, i + 1 - run)
      i = end
      run = 0
    }
    while (a < b - 5 && quiet(a)) a++
    return [+(a * STEP).toFixed(2), +(b * STEP).toFixed(2), text]
  })
}

// Мелкие огрехи Whisper: «-то» приходит отдельным словом, а «не» перед долгой тишиной
// остаётся в прошлой фразе, хотя сказано вместе со следующим словом
function mend(words: Word[]): Word[] {
  const out: Word[] = []
  words.forEach(([from, to, text], i) => {
    const last = out[out.length - 1]
    const next = words[i + 1]
    if (last && /^-\p{L}/u.test(text)) last.splice(1, 2, to, last[2] + text)
    else if (next && next[0] - to > 1 && /^н[еи]$/i.test(text)) out.push([+(next[0] - 0.12).toFixed(2), next[0], text])
    else out.push([from, to, text])
  })
  return out
}

// Речь → короткие реплики: по паузам, концу фразы и длине строки
export function makeCues(words: Word[], maxChars: number): Cue[] {
  const groups: Word[][] = []
  let chars = 0
  for (const w of mend(words)) {
    if (!w[2]) continue
    const cur = groups[groups.length - 1]
    const last = cur?.[cur.length - 1]
    const fresh =
      !last ||
      w[0] - last[1] > PAUSE ||
      w[1] - cur[0][0] > LONGEST ||
      chars + 1 + w[2].length > maxChars ||
      /[.!?…]$/.test(last[2])
    if (fresh) {
      groups.push([w])
      chars = w[2].length
    } else {
      cur.push(w)
      chars += 1 + w[2].length
    }
  }
  // одинокое короткое слово на отдельной строке мигнуло бы: забираем к нему соседей из прошлой реплики
  for (let i = 1; i < groups.length; i++) {
    const [prev, cur] = [groups[i - 1], groups[i]]
    if (cur.length > 1 || /[.!?…]$/.test(prev[prev.length - 1][2]) || cur[0][0] - prev[prev.length - 1][1] > PAUSE) continue
    const size = (g: Word[]): number => g.reduce((n, w) => n + w[2].length + 1, 0)
    while (prev.length > 2 && size(prev) - prev[prev.length - 1][2].length > size(cur) + prev[prev.length - 1][2].length)
      cur.unshift(prev.pop() as Word)
  }
  return groups.map((g, i) => {
    const end = g[g.length - 1][1] + HOLD
    return {
      from: g[0][0],
      to: +Math.min(end, groups[i + 1]?.[0][0] ?? Infinity).toFixed(3),
      words: g.map((w) => [w[0], w[2]])
    }
  })
}

// Поправили текст руками. Слов столько же — время каждого остаётся, иначе делим реплику по длине слов.
export function retext(c: Cue, text: string): Cue {
  const parts = text.split(/\s+/).filter(Boolean)
  if (parts.length === c.words.length) return { ...c, words: parts.map((p, i) => [c.words[i][0], p]) }
  const total = parts.reduce((n, p) => n + p.length, 0) || 1
  let at = c.from
  return {
    ...c,
    words: parts.map((p) => {
      const from = +at.toFixed(3)
      at += ((c.to - c.from) * p.length) / total
      return [from, p]
    })
  }
}

// Реплика в момент t (время слоя) и номер произносимого слова. Между репликами silent = true.
export function cueAt(
  cues: Cue[],
  t: number
): { cue: Cue | null; index: number; word: number; silent: boolean; t: number } {
  let index = 0
  for (let i = 0; i < cues.length && cues[i].from <= t + 1e-4; i++) index = i
  const cue = cues[index] ?? null
  if (!cue) return { cue, index: -1, word: -1, silent: true, t }
  let word = -1
  cue.words.forEach((w, i) => {
    if (w[0] <= t + 1e-4) word = i
  })
  return { cue, index, word, silent: t < cue.from - 1e-4 || t >= cue.to, t }
}

// Вид по умолчанию: кегль от кадра, место — ниже центра. В вертикали низ закрыт кнопками TikTok.
export function captionLook(doc: NovaDocument): Partial<Layer> & { fontSize: number; width: number } {
  const tall = doc.height > doc.width
  const fontSize = Math.round(tall ? doc.width * 0.078 : doc.height * 0.062)
  return {
    fontSize,
    width: Math.round(doc.width * (tall ? 0.86 : 0.8)), // шире не бывает: длинная реплика переносится
    x: doc.width / 2,
    y: Math.round(doc.height * (tall ? 0.7 : 0.86)),
    fontFamily: 'Segoe UI, sans-serif',
    fontWeight: 'bold',
    color: '#ffffff',
    strokeColor: '#000000',
    strokeWidth: Math.round(fontSize * 0.16),
    captionStyle: 'word',
    accent: '#ffd84d'
  }
}

// Сколько букв в реплике (средняя ширина жирной буквы — 0,56 кегля). В узком кадре — до двух строк.
export const cueChars = (look: { fontSize: number; width: number }): number =>
  Math.max(26, Math.min(42, Math.floor(look.width / (look.fontSize * 0.56))))
