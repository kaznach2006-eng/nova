// Монтажная дорожка: клипы (слои с trackClip) раскладываются встык по времени, с переходами
// на стыках. Переиспользует модель времени слоёв — переход = перекрытие соседних клипов.
// Длина перехода хранится как fadeIn входящего клипа (fadeOut уходящего — зеркально),
// вид перехода — в его поле transition; сам кадр перехода рисует renderer через transitions.ts.
import { NovaDocument, Layer, AnimProp, speedOf, MIN_SPEED, MAX_SPEED } from './document'
import { getScene, layerOut } from './scenes'

const round = (n: number): number => +n.toFixed(3)

export const MIN_CLIP = 0.1

// Клипы дорожки в порядке времени (по inPoint).
export function getTrackClips(doc: NovaDocument): Layer[] {
  return doc.layers.filter((l) => l.trackClip).sort((a, b) => (a.inPoint ?? 0) - (b.inPoint ?? 0))
}

// Длина клипа на таймлайне, секунды.
export function clipLength(c: Layer): number {
  return Math.max(MIN_CLIP, (c.outPoint ?? (c.inPoint ?? 0) + 1) - (c.inPoint ?? 0))
}

// Сдвинуть ключи анимации клипа вместе с ним (ключи хранятся в абсолютном времени сцены).
export function shiftKeys(keys: Layer['keys'], dt: number): Layer['keys'] {
  if (!keys || Math.abs(dt) < 1e-6) return keys
  const out: NonNullable<Layer['keys']> = {}
  for (const p of Object.keys(keys) as AnimProp[]) {
    out[p] = keys[p]?.map((k) => ({ ...k, t: +(k.t + dt).toFixed(4) }))
  }
  return out
}

// Самый длинный возможный переход перед клипом i: оба клипа должны его вместить, а от
// предыдущего уже откушен его собственный входной переход (три клипа разом не накладываем).
export function maxTransition(doc: NovaDocument, id: string): number {
  const clips = getTrackClips(doc)
  const i = clips.findIndex((c) => c.id === id)
  if (i <= 0) return 0
  const next = clips[i + 1]
  const ownRoom = clipLength(clips[i]) - (next?.fadeIn ?? 0)
  const prevRoom = clipLength(clips[i - 1]) - (i > 1 ? clips[i - 1].fadeIn ?? 0 : 0)
  return Math.max(0, round(Math.min(ownRoom, prevRoom)))
}

// Пересобрать дорожку: клипы встык по порядку, с переходами. Возвращает новый документ
// (пересчитаны inPoint/outPoint/fadeIn/fadeOut/clipStart всех клипов, ключи сдвинуты + длительность).
export function recomputeTrack(doc: NovaDocument): NovaDocument {
  const clips = getTrackClips(doc)
  if (clips.length === 0) return doc
  const len = clips.map(clipLength)
  const trans: number[] = []
  clips.forEach((c, i) => {
    trans.push(i === 0 ? 0 : Math.max(0, Math.min(c.fadeIn ?? 0, len[i], len[i - 1] - trans[i - 1])))
  })
  const patch = new Map<string, Partial<Layer>>()
  let prevOut = 0
  clips.forEach((c, i) => {
    const inPoint = round(i === 0 ? 0 : prevOut - trans[i])
    const outPoint = round(inPoint + len[i])
    patch.set(c.id, {
      inPoint,
      outPoint,
      fadeIn: round(trans[i]),
      fadeOut: round(i < clips.length - 1 ? trans[i + 1] : 0),
      clipStart: inPoint, // источник: в inPoint показываем кадр trim (время источника = (t - clipStart) * speed + trim)
      keys: shiftKeys(c.keys, inPoint - (c.inPoint ?? 0))
    })
    prevOut = outPoint
  })
  let maxOther = 0
  // музыка длину ролика не задаёт: она обрывается вместе с монтажом
  for (const l of doc.layers) if (!l.trackClip && l.kind !== 'audio') maxOther = Math.max(maxOther, l.outPoint ?? 0)
  const duration = round(Math.max(prevOut, maxOther)) || doc.duration
  const layers = doc.layers.map((l) => {
    const p = patch.get(l.id)
    return p ? { ...l, ...p } : l
  })
  return { ...doc, layers, duration, time: Math.min(doc.time, duration) }
}

// Сдвинуть склейки монтажа на ближайшие метки (доли музыки). Порядок клипов и переходы те же,
// меняется длина: клип подрезается с конца или берёт ещё материала, если он есть.
export function snapCuts(doc: NovaDocument, marks: number[]): NovaDocument {
  const clips = getTrackClips(doc)
  const gaps = marks.slice(1).map((t, i) => t - marks[i]).filter((g) => g > 0.05).sort((a, b) => a - b)
  const far = (gaps[gaps.length >> 1] ?? 0) * 1.5 // дальше меток уже нет музыки — такую склейку не трогаем
  const cuts = clips.slice(1).map((c) => (c.inPoint ?? 0) + (c.fadeIn ?? 0) / 2)
  let d = doc
  cuts.forEach((cut, i) => {
    const now = getTrackClips(d)
    const c = now[i]
    const half = (now[i + 1].fadeIn ?? 0) / 2 // склейка — середина перехода
    const a = c.inPoint ?? 0
    const min = Math.max(MIN_CLIP, (c.fadeIn ?? 0) + half * 2)
    const max = maxClipLength(d, c)
    let best: number | null = null
    for (const m of marks) {
      const len = m + half - a
      if (len < min - 1e-4 || len > max + 1e-4 || Math.abs(m - cut) > far) continue
      if (best === null || Math.abs(m - cut) < Math.abs(best - cut)) best = m
    }
    if (best === null) return
    const outPoint = round(best + half)
    if (outPoint === c.outPoint) return
    d = recomputeTrack({ ...d, layers: d.layers.map((l) => (l.id === c.id ? { ...l, outPoint } : l)) })
  })
  return d
}

// Границы, в которых у слоя есть исходник (видео, звук, вложенная сцена): дальше тянуть край некуда.
export function sourceSpan(doc: NovaDocument, l: Layer): [number, number] {
  const sp = speedOf(l)
  const from = (l.clipStart ?? 0) - (l.trim ?? 0) / sp
  let len = Infinity
  if ((l.kind === 'video' || l.kind === 'audio') && Number.isFinite(l.vduration) && (l.vduration as number) > 0)
    len = l.vduration as number
  if (l.kind === 'scene') len = getScene(doc, l.sceneId)?.duration ?? Infinity
  return Number.isFinite(len) ? [from, from + len / sp] : [-Infinity, Infinity]
}

// Переставить обычный слой по времени: вместе с окном едут источник и ключи анимации.
export function moveLayer(doc: NovaDocument, l: Layer, inPoint: number): Layer {
  const in0 = l.inPoint ?? 0
  const len = (l.outPoint ?? doc.duration) - in0
  const last = l.kind === 'audio' ? doc.duration - MIN_CLIP : doc.duration - len
  const next = round(Math.max(0, Math.min(last, inPoint)))
  const dt = next - in0
  if (Math.abs(dt) < 1e-6) return l
  return {
    ...l,
    inPoint: next,
    outPoint: round(next + len),
    clipStart: round((l.clipStart ?? 0) + dt),
    keys: shiftKeys(l.keys, dt)
  }
}

// Подвинуть край обычного слоя. Содержимое стоит на месте, меняется только видимое окно.
export function cutLayer(doc: NovaDocument, l: Layer, inPoint?: number, outPoint?: number): Layer {
  const [from, to] = sourceSpan(doc, l)
  let a = l.inPoint ?? 0
  let b = l.outPoint ?? doc.duration
  if (inPoint !== undefined) a = round(Math.max(0, from, Math.min(layerOut(l, doc.duration) - MIN_CLIP, inPoint)))
  if (outPoint !== undefined) {
    // музыку, дотянутую до конца ролика, отпускаем на всю длину: удлинится монтаж — продолжится и она
    const want = l.kind === 'audio' && outPoint >= doc.duration - 1e-3 ? Infinity : outPoint
    const room = l.kind === 'audio' ? Math.max(doc.duration, to === Infinity ? 0 : to) : doc.duration
    b = round(Math.max(a + MIN_CLIP, Math.min(room, to, want)))
  }
  return { ...l, inPoint: a, outPoint: b }
}

// Сменить скорость: начало остаётся на своём кадре, длина и ключи анимации сжимаются или растягиваются.
export function setSpeed(doc: NovaDocument, l: Layer, speed: number): Layer {
  const next = Math.max(MIN_SPEED, Math.min(MAX_SPEED, speed))
  const k = speedOf(l) / next
  const inP = l.inPoint ?? 0
  const full = ((l.outPoint ?? doc.duration) - inP) * k
  const len = Math.max(MIN_CLIP, l.trackClip || l.kind === 'audio' ? full : Math.min(full, doc.duration - inP))
  let keys = l.keys
  if (keys) {
    const out: NonNullable<Layer['keys']> = {}
    for (const p of Object.keys(keys) as AnimProp[])
      out[p] = keys[p]?.map((q) => ({ ...q, t: +(inP + (q.t - inP) * k).toFixed(4) }))
    keys = out
  }
  return {
    ...l,
    speed: next === 1 ? undefined : next,
    trim: +((l.trim ?? 0) + (inP - (l.clipStart ?? 0)) * speedOf(l)).toFixed(4),
    clipStart: inP,
    outPoint: round(inP + len),
    fadeOut: l.trackClip ? l.fadeOut : Math.min(l.fadeOut ?? 0, len),
    fadeIn: l.trackClip ? l.fadeIn : Math.min(l.fadeIn ?? 0, len),
    keys
  }
}

// Максимальная длина клипа по источнику (видео или вложенная сцена) с учётом in-point trim.
export function maxClipLength(doc: NovaDocument, c: Layer): number {
  let src = Infinity
  if (c.kind === 'video' && Number.isFinite(c.vduration) && (c.vduration as number) > 0) src = c.vduration as number
  if (c.kind === 'scene') src = getScene(doc, c.sceneId)?.duration ?? Infinity
  return Number.isFinite(src) ? Math.max(MIN_CLIP, (src - (c.trim ?? 0)) / speedOf(c)) : Infinity
}
