// «Кто говорит» в субтитрах: у каждого голоса свой цвет и своё место в кадре.
// Реплика основного голоса стоит там же, где слой субтитров; реплика друга — над его персонажем.
import type { Cue, Layer, Speaker } from './document'

export const MAX_SPEAKERS = 8
// Цвета новых голосов: хорошо читаются на игровой картинке и не сливаются между собой
export const SPEAKER_COLORS = ['#ffffff', '#7dff6b', '#4fc3ff', '#ff6ec7', '#ffa24d', '#b78bff', '#ff5c5c', '#5cffe1']

export function cleanSpeakers(list: Speaker[] | undefined, layers: Layer[]): Speaker[] | undefined {
  if (!Array.isArray(list) || !list.length) return undefined
  const ids = new Set(layers.map((l) => l.id))
  const out = list.slice(0, MAX_SPEAKERS).map((s, i): Speaker => {
    const name = String(s?.name ?? '').trim().slice(0, 24) || (i ? `Голос ${i + 1}` : 'Я')
    const sp: Speaker = { name }
    if (typeof s?.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color)) sp.color = s.color.toLowerCase()
    if (typeof s?.at === 'string' && ids.has(s.at)) sp.at = s.at
    else if (Number.isFinite(s?.x) && Number.isFinite(s?.y)) {
      sp.x = Math.round(Number(s.x))
      sp.y = Math.round(Number(s.y))
    }
    return sp
  })
  return out.length > 1 || out[0].color || out[0].at || out[0].x != null ? out : undefined
}

// Голос реплики (номер за пределами списка — основной)
export function speakerOf(l: Layer, cue: Cue | null | undefined): number {
  const n = cue?.who ?? 0
  return n > 0 && n < (l.speakers?.length ?? 0) ? n : 0
}

// Новый голос: следующий свободный цвет
export function nextSpeaker(list: Speaker[]): Speaker {
  const used = new Set(list.map((s) => s.color))
  return { name: `Голос ${list.length + 1}`, color: SPEAKER_COLORS.find((c, i) => i > 0 && !used.has(c)) ?? SPEAKER_COLORS[1] }
}
