// Вложенные сцены: слой kind:'scene' показывает другую сцену проекта целиком (как nested sequence
// в Premiere). Здесь — поиск сцены, защита от зацикливания и «развёртка» видео по всей вложенности.
import { NovaDocument, Scene, Layer, speedOf } from './document'
import { hasKeys, sampleProp } from './anim'
import { frontHosts, frontKey, selfKey, type Front } from './front'
import { subjectOn } from './subject'

export const MAX_SCENE_DEPTH = 8

// Сцена по id. Содержимое активной сцены живёт на верхнем уровне документа — его и отдаём.
export function getScene(doc: NovaDocument, id: string | undefined): Scene | null {
  if (!id) return null
  const s = doc.scenes?.find((x) => x.id === id)
  if (!s) return null
  return id === doc.activeSceneId ? { ...s, layers: doc.layers, duration: doc.duration, time: doc.time, marks: doc.marks } : s
}

// Содержит ли сцена rootId (сама или в глубине) сцену targetId.
export function sceneContains(doc: NovaDocument, rootId: string, targetId: string, depth = 0): boolean {
  if (rootId === targetId) return true
  if (depth > MAX_SCENE_DEPTH) return true
  const s = getScene(doc, rootId)
  if (!s) return false
  return s.layers.some((l) => l.kind === 'scene' && !!l.sceneId && sceneContains(doc, l.sceneId, targetId, depth + 1))
}

// Можно ли вставить сцену id в активную (нельзя в саму себя и по кругу).
export function canNestScene(doc: NovaDocument, id: string): boolean {
  if (!doc.activeSceneId || !getScene(doc, id)) return false
  return !sceneContains(doc, id, doc.activeSceneId)
}

// Конец слоя на таймлайне. Музыка звучит, пока идёт ролик: хвост за его концом не слышен, но
// остаётся в слое — удлинили монтаж, и она продолжилась. Затухание считается от слышимого конца.
export function layerOut(l: Layer, duration: number): number {
  const out = l.outPoint ?? duration
  return l.kind === 'audio' ? Math.min(out, duration) : out
}

// Плавное изменение громкости на краю клипа: от a до b, растёт (in) или падает (out).
interface Fade {
  a: number
  b: number
  out: boolean
  equalPower: boolean
}

// Одно появление видео (или звука) на таймлайне активной сцены. Видео из вложенной сцены, вставленной дважды, —
// это два экземпляра с разными ключами, поэтому у каждого свой <video> и своё время.
export interface MediaInstance {
  key: string
  layer: Layer
  shift: number // время таймлайна, на котором источник стоит в позиции 0
  rate: number // секунд источника за секунду таймлайна: источник(t) = (t - shift) * rate
  start: number // окно видимости на таймлайне активной сцены
  end: number
  volume: number // с учётом мьюта и громкости всех родителей
  fades: Fade[]
  levels: Level[] // громкость по точкам: своя и всех родителей
  cut?: string // вырезанный персонаж (файл с прозрачностью): звука нет; здесь ключ записи, с которой он идёт кадр в кадр
}
interface Level {
  layer: Layer
  shift: number // время слоя = (t - shift) * rate
  rate: number
}
const atMost = (v: number): number => Math.max(0, Math.min(2, v))

export function flattenMedia(doc: NovaDocument): MediaInstance[] {
  const out: MediaInstance[] = []
  const walk = (
    layers: Layer[],
    duration: number,
    path: string,
    shift: number, // время активной сцены = локальное время / rate + shift
    rate: number,
    winA: number,
    winB: number,
    volume: number,
    fades: Fade[],
    levels: Level[],
    depth: number
  ): void => {
    for (const l of layers) {
      if (l.visible === false) continue
      // вырезанный персонаж: перед слоем (front) или в самом клипе (subject)
      const cut = l.front ? frontHosts(layers, l).map((h) => ({ f: l.front as Front, h, key: frontKey(path, l, h) })) : []
      if (l.subject && subjectOn(l)) cut.push({ f: l.subject, h: l, key: selfKey(path, l) })
      for (const { f, h, key } of cut) {
        const sp = speedOf(h)
        // файл с персонажем начинается с секунды from записи; вне его отрезка рисовать нечего
        const zero = (h.clipStart ?? 0) + (f.from - (h.trim ?? 0)) / sp
        const a = Math.max(l.inPoint ?? 0, h.inPoint ?? 0, zero)
        const b = Math.min(layerOut(l, duration), layerOut(h, duration), zero + f.length / sp)
        const start = Math.max(winA, a / rate + shift)
        const end = Math.min(winB, b / rate + shift)
        if (end <= start) continue
        const layer: Layer = { ...h, src: f.src, trim: 0, clipStart: zero, muted: true }
        out.push({ key, layer, shift: shift + zero / rate, rate: rate * sp, start, end, volume: 0, fades: [], levels: [], cut: path + h.id })
      }
      if (l.kind !== 'video' && l.kind !== 'audio' && l.kind !== 'scene') continue
      const inP = (l.inPoint ?? 0) / rate + shift
      const outP = layerOut(l, duration) / rate + shift
      const start = Math.max(winA, inP)
      const end = Math.min(winB, outP)
      if (end <= start) continue
      const own: Fade[] = [...fades]
      if (l.fadeIn) own.push({ a: inP, b: inP + l.fadeIn / rate, out: false, equalPower: !!l.trackClip })
      if (l.fadeOut) own.push({ a: outP - l.fadeOut / rate, b: outP, out: true, equalPower: !!l.trackClip })
      const keyed = hasKeys(l, 'volume')
      const vol = volume * (l.muted ? 0 : keyed ? 1 : atMost(l.volume ?? 1))
      const lev = keyed ? [...levels, { layer: l, shift, rate }] : levels
      const key = path + l.id
      const sp = speedOf(l)
      const srcShift = shift + ((l.clipStart ?? 0) - (l.trim ?? 0) / sp) / rate
      const srcRate = rate * sp
      if (l.kind !== 'scene') {
        if (l.src) out.push({ key, layer: l, shift: srcShift, rate: srcRate, start, end, volume: vol, fades: own, levels: lev })
      } else if (depth < MAX_SCENE_DEPTH) {
        const s = getScene(doc, l.sceneId)
        if (!s) continue
        walk(
          s.layers,
          s.duration,
          key + '/',
          srcShift,
          srcRate,
          Math.max(start, srcShift),
          Math.min(end, srcShift + s.duration / srcRate),
          vol,
          own,
          lev,
          depth + 1
        )
      }
    }
  }
  walk(doc.layers, doc.duration, '', 0, 1, 0, doc.duration, 1, [], [], 0)
  return out
}

// Громкость экземпляра в момент t таймлайна (0 — вне окна).
// На стыках монтажа — равномощный кросс-фейд: общая громкость не проваливается в середине.
export function gainAt(v: MediaInstance, t: number): number {
  if (t < v.start || t > v.end) return 0
  let g = v.volume
  for (const s of v.levels) g *= atMost(sampleProp(s.layer, 'volume', (t - s.shift) * s.rate))
  for (const f of v.fades) {
    const len = f.b - f.a
    if (len <= 0) continue
    let k = Math.max(0, Math.min(1, (t - f.a) / len))
    if (f.out) k = 1 - k
    g *= f.equalPower ? Math.sin((k * Math.PI) / 2) : k
  }
  return g
}
