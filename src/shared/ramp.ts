// Кривая скорости (как «Кривая» в CapCut): скорость меняется внутри клипа. Точки [доля клипа 0…1, скорость ×] по времени
// готового клипа, между точками — прямая. Общий модуль: им считают и окно (длина клипа), и ffmpeg (куда встаёт каждый кадр).
export type RampPoints = [number, number][]

export const RAMP_MIN = 0.1
export const RAMP_MAX = 10

export interface RampPreset {
  id: string
  name: string
  about: string
  points: RampPoints
}
export const RAMP_PRESETS: RampPreset[] = [
  { id: 'hero', name: 'Герой', about: 'быстро — плавное замедление в середине — снова быстро', points: [[0, 1.6], [0.38, 0.3], [0.62, 0.3], [1, 1.6]] },
  { id: 'bullet', name: 'Пуля', about: 'очень быстро, почти стоп в середине, очень быстро', points: [[0, 4], [0.44, 0.18], [0.56, 0.18], [1, 4]] },
  { id: 'montage', name: 'Монтаж', about: 'медленно — резкий разгон — медленно', points: [[0, 0.6], [0.4, 0.6], [0.5, 5], [0.6, 0.6], [1, 0.6]] },
  { id: 'flash-in', name: 'Влёт', about: 'влетает быстро и успокаивается', points: [[0, 6], [0.28, 1], [1, 1]] },
  { id: 'flash-out', name: 'Вылет', about: 'спокойно и под конец улетает', points: [[0, 1], [0.72, 1], [1, 6]] },
  { id: 'speed-up', name: 'Разгон', about: 'из медленного в быстрое', points: [[0, 0.5], [1, 4]] },
  { id: 'slow-down', name: 'Торможение', about: 'из быстрого в медленное', points: [[0, 4], [1, 0.5]] }
]

// Привести точки в порядок: доли от 0 до 1 по возрастанию, скорость в пределах, крайние точки на 0 и 1
export function cleanRamp(raw: unknown): RampPoints {
  if (!Array.isArray(raw)) throw new Error('points — список пар [доля 0…1, скорость]')
  const pts = raw
    .map((p) => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN]))
    .filter(([u, s]) => Number.isFinite(u) && Number.isFinite(s))
    .map(([u, s]) => [Math.max(0, Math.min(1, u)), Math.max(RAMP_MIN, Math.min(RAMP_MAX, s))] as [number, number])
    .sort((a, b) => a[0] - b[0])
  if (pts.length < 2) throw new Error('в кривой нужно хотя бы две точки')
  pts[0] = [0, pts[0][1]]
  pts[pts.length - 1] = [1, pts[pts.length - 1][1]]
  return pts
}

// Средняя скорость по кривой: клип, показывающий D секунд записи, длится D / среднее
export function rampMean(p: RampPoints): number {
  let a = 0
  for (let i = 1; i < p.length; i++) a += ((p[i][0] - p[i - 1][0]) * (p[i][1] + p[i - 1][1])) / 2
  return a
}

// Сколько записи (в долях клипа × среднее) пройдено к доле u готового клипа: ∫₀ᵘ скорость
export function rampIntegral(p: RampPoints, u: number): number {
  let a = 0
  for (let i = 1; i < p.length; i++) {
    const [u0, s0] = p[i - 1]
    const [u1, s1] = p[i]
    if (u <= u0) break
    const e = Math.min(u, u1)
    const se = s0 + ((s1 - s0) * (e - u0)) / (u1 - u0 || 1)
    a += ((e - u0) * (s0 + se)) / 2
  }
  return a
}
