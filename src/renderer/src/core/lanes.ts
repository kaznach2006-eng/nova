// Раскладка слоёв по дорожкам таймлайна. Номера дорожек в документе не хранятся: они следуют из
// порядка слоёв и времени. Слои, которые пересекаются по времени, стоят на разных дорожках, и кто
// выше на таймлайне — тот выше и на холсте.
import type { Layer, NovaDocument } from './document'
import { layerOut } from './scenes'
import { foldOf } from './place'

export interface Lanes {
  over: Layer[][] // поверх монтажа: [0] — ближайшая к нему дорожка
  under: Layer[][] // под монтажом (фон)
  audio: Layer[][]
}

const EPS = 1e-3

function pack(layers: Layer[], duration: number, keepOrder: boolean): Layer[][] {
  const lanes: Layer[][] = []
  const laneOf = new Map<string, number>()
  const hits = (a: Layer, b: Layer): boolean =>
    (a.inPoint ?? 0) < layerOut(b, duration) - EPS && (b.inPoint ?? 0) < layerOut(a, duration) - EPS
  layers.forEach((l, i) => {
    let lane = 0
    if (keepOrder) {
      // порядок наложения важен: встаём выше всех, с кем пересеклись
      for (let j = 0; j < i; j++) if (hits(layers[j], l)) lane = Math.max(lane, (laneOf.get(layers[j].id) as number) + 1)
    } else {
      while (lanes[lane]?.some((o) => hits(o, l))) lane++
    }
    laneOf.set(l.id, lane)
    ;(lanes[lane] ??= []).push(l)
  })
  return lanes
}

export function packLanes(doc: NovaDocument): Lanes {
  // слои свёрнутой связки показывает она сама
  const shown = doc.layers.filter((l) => l.kind === 'audio' || !foldOf(doc.layers, l))
  const first = shown.findIndex((l) => l.trackClip)
  const visual = (l: Layer): boolean => !l.trackClip && l.kind !== 'audio'
  const audio = doc.layers.filter((l) => l.kind === 'audio').sort((a, b) => (a.inPoint ?? 0) - (b.inPoint ?? 0))
  return {
    over: pack(shown.filter((l, i) => visual(l) && i > first), doc.duration, true),
    under: first < 0 ? [] : pack(shown.filter((l, i) => visual(l) && i < first), doc.duration, true),
    audio: pack(audio, doc.duration, false)
  }
}
