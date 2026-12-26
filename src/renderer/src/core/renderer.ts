// Рендер документа на Canvas2D. На следующих фазах заменим/дополним WebGL/WebGPU.
import { applyKey } from './chroma'
import { applyLut } from './lut'
import { NovaDocument, Layer, isUnseen, speedOf } from './document'
import { frontKey, frontNow, selfKey, sourceAt } from './front'
import { ambient, composeSubject, subjectOn } from './subject'
import { cameraAt, matrixOf, place, project, type Mat3 } from './place'
import { MAX_SIDE, trail, warp } from './warp'
import { drawShape } from './shapes'
import { sampleLayer, timingAlpha } from './anim'
import { getScene, layerOut, MAX_SCENE_DEPTH } from './scenes'
import { videoElement, sourceSize } from './video'
import { drawTransition } from './transitions'
import { captionSize, drawCaptions, drawText, textSize } from './textDraw'
import { curvesActive, applyCurves } from './curves'
import { drawLook, drawProgress } from './look'
import { drawAir } from './air'
import { drawDoodle } from './doodle'
import { drawFocus, enterLayer, focusWeight } from './accent'
import { drawStage, rideStage, stageNow } from './stage'
import type { Fit } from './commands'
import { cropActive, cropBox } from './crop'
import { speakerOf } from './speakers'

// Габариты слоя в его локальной системе (до масштаба) — нужны и для рендера, и для хит-теста.
export function layerSize(layer: Layer): { w: number; h: number } {
  if (layer.kind === 'image' && layer._img) {
    return { w: layer._img.width, h: layer._img.height }
  }
  if (layer.kind === 'solid') {
    return { w: layer.width ?? 100, h: layer.height ?? 100 }
  }
  if (layer.kind === 'scene') {
    return { w: layer.width ?? 1280, h: layer.height ?? 720 } // кадр вложенной сцены = размер документа
  }
  if (layer.kind === 'video' && (layer._video || sourceSize(layer.src))) {
    if (layer._video?.videoWidth) return { w: layer._video.videoWidth, h: layer._video.videoHeight }
    return sourceSize(layer.src) ?? { w: 320, h: 180 }
  }
  if (layer.kind === 'null') return { w: 120, h: 120 } // рамка, за которую связку берут мышью
  if (layer.kind === 'captions') return captionSize(layer)
  if (layer.kind === 'text') return textSize(layer)
  return { w: 0, h: 0 }
}

// Точка в координатах документа
export interface Pt {
  x: number
  y: number
}

// Габаритные ручки слоя В КООРДИНАТАХ ДОКУМЕНТА (с учётом поворота вокруг центра x,y).
// Одна функция — и для отрисовки рамки, и для хит-теста ручек в App.
export interface Handles {
  center: Pt
  corners: [Pt, Pt, Pt, Pt] // TL, TR, BR, BL
  rotate: Pt // ручка поворота над верхней гранью
  sides?: [Pt, Pt] // у текста: левый и правый предел строки
  topMid: Pt // середина верхней грани (к ней ведём стержень ручки поворота)
}

const CROPPABLE = new Set<Layer['kind']>(['image', 'video', 'scene'])
const ROTATE_OFFSET = 28 // отступ ручки поворота над слоем, пиксели экрана

// px — сколько пикселей документа в одном пикселе экрана: ручки не зависят от масштаба холста
export function layerHandles(layer: Layer, px = 1): Handles {
  const { w, h } = layerSize(layer)
  const hw = (w * layer.scale) / 2
  const hh = (h * layer.scale) / 2
  const th = (layer.rotation * Math.PI) / 180
  const cos = Math.cos(th)
  const sin = Math.sin(th)
  // поворот локальной точки (относительно центра) в координаты документа
  const rot = (lx: number, ly: number): Pt => ({
    x: layer.x + lx * cos - ly * sin,
    y: layer.y + lx * sin + ly * cos
  })
  // наклонённый слой: рамка повторяет его перспективу
  if (layer._h) {
    const at = (x: number, y: number): Pt => {
      const [X, Y] = project(layer._h as Mat3, x, y)
      return { x: X, y: Y }
    }
    const [a, b] = [w / 2, h / 2]
    const [mid, under] = [at(0, -b), at(0, -b * 0.9)]
    const len = Math.hypot(mid.x - under.x, mid.y - under.y) || 1
    const up = (ROTATE_OFFSET * px) / len
    return {
      center: { x: layer.x, y: layer.y },
      corners: [at(-a, -b), at(a, -b), at(a, b), at(-a, b)],
      rotate: { x: mid.x + (mid.x - under.x) * up, y: mid.y + (mid.y - under.y) * up },
      topMid: mid,
      ...(layer.kind === 'text' ? { sides: [at(-(layer.wrap ? layer.wrap / 2 : a), 0), at(layer.wrap ? layer.wrap / 2 : a, 0)] as [Pt, Pt] } : {})
    }
  }
  // обрезанный слой: рамка по тому, что видно
  if (cropActive(layer.crop) && CROPPABLE.has(layer.kind)) {
    const c = cropBox(w, h, layer.crop)
    const [x0, y0, x1, y1] = [c.x * layer.scale, c.y * layer.scale, (c.x + c.w) * layer.scale, (c.y + c.h) * layer.scale]
    const mx = (x0 + x1) / 2
    return {
      center: { x: layer.x, y: layer.y },
      corners: [rot(x0, y0), rot(x1, y0), rot(x1, y1), rot(x0, y1)],
      rotate: rot(mx, y0 - ROTATE_OFFSET * px),
      topMid: rot(mx, y0)
    }
  }
  return {
    center: { x: layer.x, y: layer.y },
    corners: [rot(-hw, -hh), rot(hw, -hh), rot(hw, hh), rot(-hw, hh)],
    rotate: rot(0, -hh - ROTATE_OFFSET * px),
    ...(layer.kind === 'text' ? { sides: sidesOf(layer, hw, rot) } : {}),
    topMid: rot(0, -hh)
  }
}

function sidesOf(layer: Layer, hw: number, rot: (x: number, y: number) => Pt): [Pt, Pt] {
  const at = layer.wrap ? (layer.wrap * layer.scale) / 2 : hw
  return [rot(-at, 0), rot(at, 0)]
}

// Расчёт координат центра слоя при выравнивании по холсту.
// h: 'left'|'center'|'right', v: 'top'|'middle'|'bottom'. Возвращает только затронутые оси.
export function computeAlign(
  doc: NovaDocument,
  id: string,
  h?: 'left' | 'center' | 'right',
  v?: 'top' | 'middle' | 'bottom'
): { x?: number; y?: number } {
  const layer = doc.layers.find((l) => l.id === id)
  if (!layer) return {}
  const s = sampleLayer(layer, doc.time)
  const { w, h: hgt } = layerSize(s)
  // видимая часть относительно центра слоя: у обрезанного она смещена
  const c = CROPPABLE.has(s.kind) ? cropBox(w, hgt, s.crop) : { x: -w / 2, y: -hgt / 2, w, h: hgt }
  const [x0, x1, y0, y1] = [c.x * s.scale, (c.x + c.w) * s.scale, c.y * s.scale, (c.y + c.h) * s.scale]
  const out: { x?: number; y?: number } = {}
  if (h === 'left') out.x = Math.round(-x0)
  else if (h === 'center') out.x = Math.round(doc.width / 2 - (x0 + x1) / 2)
  else if (h === 'right') out.x = Math.round(doc.width - x1)
  if (v === 'top') out.y = Math.round(-y0)
  else if (v === 'middle') out.y = Math.round(doc.height / 2 - (y0 + y1) / 2)
  else if (v === 'bottom') out.y = Math.round(doc.height - y1)
  return out
}

// Выровнять несколько слоёв между собой — по общей рамке выбранных, как в Photoshop, — или раздать их равными промежутками.
// Поворот не учитывается: рамка слоя — его ширина и высота с масштабом. Возвращает новые центры только тех слоёв, что сдвинулись.
export type AlignManyOp = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spread-x' | 'spread-y'
export function computeAlignMany(doc: NovaDocument, ids: string[], op: AlignManyOp): { id: string; x?: number; y?: number }[] {
  const items = ids
    .map((id) => doc.layers.find((l) => l.id === id))
    .filter((l): l is Layer => !!l)
    .map((l) => {
      const s = sampleLayer(l, doc.time)
      const { w, h } = layerSize(s)
      return { id: l.id, x: s.x, y: s.y, hw: (w * s.scale) / 2, hh: (h * s.scale) / 2 }
    })
  if (items.length < 2) return []
  const L = Math.min(...items.map((i) => i.x - i.hw))
  const R = Math.max(...items.map((i) => i.x + i.hw))
  const T = Math.min(...items.map((i) => i.y - i.hh))
  const B = Math.max(...items.map((i) => i.y + i.hh))
  const next = new Map<string, { x?: number; y?: number }>()
  const spread = (axis: 'x' | 'y'): void => {
    if (items.length < 3) return // двум слоям раздавать нечего: промежуток один
    const half = (i: (typeof items)[number]): number => (axis === 'x' ? i.hw : i.hh)
    const lo = axis === 'x' ? L : T
    const sorted = [...items].sort((a, b) => a[axis] - b[axis])
    const gap = ((axis === 'x' ? R - L : B - T) - sorted.reduce((n, i) => n + 2 * half(i), 0)) / (sorted.length - 1)
    let at = lo
    for (const i of sorted) {
      next.set(i.id, { [axis]: at + half(i) })
      at += 2 * half(i) + gap
    }
  }
  for (const i of items) {
    if (op === 'left') next.set(i.id, { x: L + i.hw })
    else if (op === 'right') next.set(i.id, { x: R - i.hw })
    else if (op === 'center') next.set(i.id, { x: (L + R) / 2 })
    else if (op === 'top') next.set(i.id, { y: T + i.hh })
    else if (op === 'bottom') next.set(i.id, { y: B - i.hh })
    else if (op === 'middle') next.set(i.id, { y: (T + B) / 2 })
  }
  if (op === 'spread-x') spread('x')
  if (op === 'spread-y') spread('y')
  const out: { id: string; x?: number; y?: number }[] = []
  for (const i of items) {
    const n = next.get(i.id)
    if (!n) continue
    const m: { id: string; x?: number; y?: number } = { id: i.id }
    if (n.x != null && Math.round(n.x) !== Math.round(i.x)) m.x = Math.round(n.x)
    if (n.y != null && Math.round(n.y) !== Math.round(i.y)) m.y = Math.round(n.y)
    if (m.x != null || m.y != null) out.push(m)
  }
  return out
}

// Положение картинки в кадре: целиком, без полей, целиком на размытом фоне, карточкой поверх кадра
export type FitMode = 'contain' | 'cover' | 'blur' | 'card'
export function computeFit(
  doc: NovaDocument,
  id: string,
  mode: FitMode
): Fit | null {
  const layer = doc.layers.find((l) => l.id === id)
  const size = layer && layerSize(layer)
  if (!layer || !size?.w || !size.h) return null
  if (mode === 'card') {
    const scale = Math.min((doc.width * 0.8) / size.w, (doc.height * 0.6) / size.h)
    const side = Math.min(size.w, size.h) * scale // короткая сторона карточки, px кадра
    return {
      x: doc.width / 2,
      y: doc.height / 2,
      scale: +scale.toFixed(5),
      card: {
        rotation: -3,
        radius: Math.round((side * 0.05) / scale),
        shadowBlur: Math.round(side * 0.12),
        shadowColor: 'rgba(0,0,0,0.6)',
        shadowX: 0,
        shadowY: Math.round(side * 0.04)
      }
    }
  }
  // наклон карточки — её оформление, а не повёрнутая картинка
  const turned = layer.enter !== 'pop' && Math.round(Math.abs(layer.rotation) / 90) % 2 === 1
  const kx = doc.width / (turned ? size.h : size.w)
  const ky = doc.height / (turned ? size.w : size.h)
  const scale = mode === 'cover' ? Math.max(kx, ky) : Math.min(kx, ky)
  return {
    x: doc.width / 2,
    y: doc.height / 2,
    scale: +scale.toFixed(5),
    backdrop: mode === 'blur' ? 'blur' : undefined
  }
}

// «Картинка в картинке»: слой — карточкой в углу кадра, треть короткой стороны, без наклона
export type Corner = 'tl' | 'tr' | 'bl' | 'br'
export function computeCorner(doc: NovaDocument, id: string, corner: Corner): Fit | null {
  const layer = doc.layers.find((l) => l.id === id)
  const size = layer && layerSize(layer)
  if (!layer || !size?.w || !size.h) return null
  const scale = Math.min((doc.width * 0.36) / size.w, (doc.height * 0.36) / size.h)
  const w = size.w * scale
  const h = size.h * scale
  const m = Math.min(doc.width, doc.height) * 0.045
  const side = Math.min(w, h)
  return {
    x: corner[1] === 'l' ? m + w / 2 : doc.width - m - w / 2,
    y: corner[0] === 't' ? m + h / 2 : doc.height - m - h / 2,
    scale: +scale.toFixed(5),
    card: {
      rotation: 0,
      radius: Math.round((side * 0.06) / scale),
      shadowBlur: Math.round(side * 0.1),
      shadowColor: 'rgba(0,0,0,0.6)',
      shadowX: 0,
      shadowY: Math.round(side * 0.03)
    }
  }
}

// Разделённый экран: слой закрывает свою половину кадра без полей, лишнее срезается обрезкой
export type Half = 'top' | 'bottom' | 'left' | 'right'
export function computeHalf(doc: NovaDocument, id: string, half: Half): Fit | null {
  const layer = doc.layers.find((l) => l.id === id)
  const size = layer && layerSize(layer)
  if (!layer || !size?.w || !size.h) return null
  const across = half === 'left' || half === 'right'
  const [bw, bh] = across ? [doc.width / 2, doc.height] : [doc.width, doc.height / 2] // размер половины
  const scale = Math.max(bw / size.w, bh / size.h)
  // поровну с обеих сторон: центр видимого остаётся центром слоя
  const cx = Math.max(0, 1 - bw / (size.w * scale)) / 2
  const cy = Math.max(0, 1 - bh / (size.h * scale)) / 2
  return {
    x: half === 'left' ? bw / 2 : half === 'right' ? doc.width - bw / 2 : doc.width / 2,
    y: half === 'top' ? bh / 2 : half === 'bottom' ? doc.height - bh / 2 : doc.height / 2,
    scale: +scale.toFixed(5),
    crop: { l: cx, r: cx, t: cy, b: cy }
  }
}

// Какую половину кадра слой сейчас занимает; null — никакую
export function halfMode(doc: NovaDocument, layer: Layer): Half | null {
  if (!cropActive(layer.crop) || layer.keys?.x || layer.keys?.y || layer.keys?.scale || layer.rotation) return null
  return (
    (['top', 'bottom', 'left', 'right'] as const).find((m) => {
      const f = computeHalf(doc, layer.id, m)
      const c = layer.crop!
      const same = (a: number, b: number | undefined): boolean => Math.abs(a - (b ?? 0)) < 0.002
      return f && Math.abs(f.x - layer.x) < 1 && Math.abs(f.y - layer.y) < 1 && Math.abs(f.scale / layer.scale - 1) < 0.002 &&
        same(c.l, f.crop?.l) && same(c.t, f.crop?.t) && same(c.r, f.crop?.r) && same(c.b, f.crop?.b)
    }) ?? null
  )
}

// В каком из этих положений слой сейчас; null — подвинут или отмасштабирован вручную
export function fitMode(doc: NovaDocument, layer: Layer): FitMode | null {
  if (layer.enter === 'pop') return 'card'
  if (layer.backdrop) return 'blur'
  if (layer.keys?.x || layer.keys?.y || layer.keys?.scale || cropActive(layer.crop)) return null
  return (
    (['contain', 'cover'] as const).find((m) => {
      const f = computeFit(doc, layer.id, m)
      return (
        f &&
        Math.abs(f.x - layer.x) < 1 &&
        Math.abs(f.y - layer.y) < 1 &&
        Math.abs(f.scale / layer.scale - 1) < 0.002
      )
    }) ?? null
  )
}

// Строка фильтра Canvas2D из эффектов слоя
function buildFilter(l: Layer): string {
  const parts: string[] = []
  const b = l.brightness ?? 1
  const c = l.contrast ?? 1
  const s = l.saturate ?? 1
  const g = l.grayscale ?? 0
  const bl = l.blur ?? 0
  const hue = l.hue ?? 0
  const se = l.sepia ?? 0
  const inv = l.invert ?? 0
  if (b !== 1) parts.push(`brightness(${b})`)
  if (c !== 1) parts.push(`contrast(${c})`)
  if (s !== 1) parts.push(`saturate(${s})`)
  if (g > 0) parts.push(`grayscale(${g})`)
  if (bl > 0) parts.push(`blur(${bl}px)`)
  if (hue) parts.push(`hue-rotate(${hue}deg)`)
  if (se > 0) parts.push(`sepia(${se})`)
  if (inv > 0) parts.push(`invert(${inv})`)
  return parts.length ? parts.join(' ') : 'none'
}

export function renderDocument(
  ctx: CanvasRenderingContext2D,
  doc: NovaDocument,
  selectedId: string | null = null,
  fillBg = true,
  shots?: ReadonlyMap<string, VideoFrame>, // кадры видео по ключу экземпляра (экспорт)
  px = 1, // пикселей документа в пикселе экрана, для рамки выделения
  picked: readonly string[] = [] // ещё выбранные слои: только тонкая рамка, без ручек
): void {
  ctx.clearRect(0, 0, doc.width, doc.height)
  if (fillBg) {
    // фон документа (поле холста). Для экспорта PNG отключаем -> прозрачный фон.
    ctx.fillStyle = '#141517'
    ctx.fillRect(0, 0, doc.width, doc.height)
  }
  renderLayers(ctx, { doc, layers: doc.layers, time: doc.time, duration: doc.duration, path: '', depth: 0, shots })
  // полоса прогресса — поверх всего; в кадр-картинку (PNG, обложка — fillBg=false) не попадает
  if (fillBg && doc.look?.progress) drawProgress(ctx, doc.width, doc.height, doc.look, doc.time, doc.duration)

  // рамку и ручки рисуем поверх всего, уже в координатах документа (не блюрим и не крутим сам контур узлов)
  for (const id of picked) {
    const l = id === selectedId ? null : doc.layers.find((o) => o.id === id)
    if (l && l.kind !== 'audio' && l.kind !== 'camera' && l.visible !== false && timingAlpha(l, doc.time, doc.duration) !== null) {
      drawOutline(ctx, placedLayer(doc, l), px)
    }
  }
  if (selectedId) {
    const sel = doc.layers.find((l) => l.id === selectedId)
    if (sel && sel.kind !== 'audio' && sel.kind !== 'camera' && sel.visible !== false && timingAlpha(sel, doc.time, doc.duration) !== null) {
      drawSelection(ctx, placedLayer(doc, sel), px)
    }
  }
}

// Слой там, где он сейчас виден: анимация, привязка, глубина и камера
export const placedLayer = (doc: NovaDocument, l: Layer): Layer =>
  place(doc.layers, doc.width, doc.height, sampleLayer(l, doc.time), doc.time)

// Что рисуем: слои одной сцены в её локальном времени. path — ключ экземпляра вложенности
// (по нему находим свой <video>, см. scenes.ts), doc — весь проект (размер кадра, другие сцены).
interface Pass {
  doc: NovaDocument
  layers: Layer[]
  time: number
  duration: number
  path: string
  depth: number
  shots?: ReadonlyMap<string, VideoFrame>
}

// Пул полнокадровых холстов: вложенные сцены и переходы могут требовать их одновременно.
const pool: HTMLCanvasElement[] = []
function acquire(w: number, h: number): HTMLCanvasElement {
  const c = pool.pop() ?? document.createElement('canvas')
  ensureSize(c, w, h)
  const x = c.getContext('2d') as CanvasRenderingContext2D
  x.setTransform(1, 0, 0, 1, 0, 0)
  x.imageSmoothingQuality = 'high'
  x.clearRect(0, 0, w, h)
  return c
}
const ctxOf = (c: HTMLCanvasElement): CanvasRenderingContext2D => c.getContext('2d') as CanvasRenderingContext2D

// Картинка клипа прямо сейчас: кадр экспорта или <video>
const frameOf = (l: Pick<Layer, '_shot' | '_video'>): CanvasImageSource | null => l._shot ?? (l._video && l._video.readyState >= 2 ? l._video : null)

// Клип, собранный заново из фона и персонажа (subject.ts); only — один персонаж
function withSubject(p: Pass, layer: Layer, key: string, used: HTMLCanvasElement[], only = false, amb: HTMLCanvasElement | null = null): Layer {
  const { w, h } = layerSize(layer)
  const s = layer.subject
  if (!w || !h) return layer
  const c = acquire(w, h)
  used.push(c)
  const from = layer.inPoint ?? 0
  const to = layerOut(layer, p.duration)
  // вне своего отрезка у файла с персонажем стоит крайний кадр — его рисовать нельзя
  const at = sourceAt(layer, p.time) - (s?.from ?? 0)
  const inside = !s || only || (at > -0.02 && at < s.length + 0.02)
  const object = inside ? frameOf({ _shot: p.shots?.get(key), _video: videoElement(key) }) : null
  composeSubject(ctxOf(c), w, h, frameOf(layer), object, s ?? { box: [0, 0, 1, 1] }, to > from ? (p.time - from) / (to - from) : 0, only, amb)
  return { ...layer, _canvas: c }
}

// Слой, готовый к отрисовке: значения анимации на момент time, свой <video> для вложенных сцен,
// а для scene-слоя — заранее отрендеренный кадр. Делаем это ДО композитинга: drawGraded и
// track-matte держат общие offscreen-канвасы, и рендер вложенной сцены внутри них их бы затёр.
const ambients = new Map<string, HTMLCanvasElement>() // свет под клипом без фона, на время одного кадра
function prepare(p: Pass, layer: Layer, used: HTMLCanvasElement[], under?: HTMLCanvasElement): Layer {
  const s = sampleLayer(layer, p.time)
  if (layer.kind === 'video') {
    const key = p.path + layer.id
    const ready = { ...s, _video: videoElement(key), _shot: p.shots?.get(key) }
    if (!subjectOn(layer)) return ready
    const self = selfKey(p.path, layer)
    const { w, h } = layerSize(ready)
    const lit = under && w && h && layer.subject?.gone && layer.subject.fit
    if (lit) {
      if (ambients.size > 12) ambients.clear()
      ambients.set(self, ambient(under, p.doc.width, p.doc.height, s, w, h))
    }
    return withSubject(p, ready, self, used, false, lit ? ambients.get(self) : null)
  }
  if (layer.kind !== 'scene') return s
  const scene = p.depth < MAX_SCENE_DEPTH ? getScene(p.doc, layer.sceneId) : null
  const local = (p.time - (layer.clipStart ?? 0)) * speedOf(layer) + (layer.trim ?? 0)
  if (!scene || local < -1e-4 || local > scene.duration + 1e-4) return { ...s, _canvas: undefined }
  const c = acquire(p.doc.width, p.doc.height)
  used.push(c)
  renderLayers(ctxOf(c), {
    doc: p.doc,
    layers: scene.layers,
    time: Math.max(0, Math.min(scene.duration, local)),
    duration: scene.duration,
    path: p.path + layer.id + '/',
    depth: p.depth + 1,
    shots: p.shots
  })
  return { ...s, _canvas: c }
}

// Размытая копия картинки во весь кадр. Считаем на маленьком холсте: быстро и одинаково в любом размере.
const backCanvas = document.createElement('canvas')
const backCtx = backCanvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
const BACK = 240 // длинная сторона
function drawBackdrop(ctx: CanvasRenderingContext2D, doc: NovaDocument, layer: Layer): void {
  const { w, h } = layerSize(layer)
  if (!w || !h) return
  const k = BACK / Math.max(doc.width, doc.height)
  const bw = Math.max(1, Math.round(doc.width * k))
  const bh = Math.max(1, Math.round(doc.height * k))
  ensureSize(backCanvas, bw, bh)
  backCtx.imageSmoothingQuality = 'high'
  backCtx.save()
  backCtx.clearRect(0, 0, bw, bh)
  backCtx.filter = `${buildFilter({ ...layer, blur: 0 }).replace('none', '')} blur(6px) brightness(0.72)`.trim()
  backCtx.translate(bw / 2, bh / 2)
  // запас по краям: размытие не должно подмешать прозрачность из-за границы
  const s = Math.max((bw + 40) / w, (bh + 40) / h)
  backCtx.scale(s, s)
  drawLayerPixels(backCtx, layer, w, h)
  backCtx.restore()
  if (layer.curves && curvesActive(layer.curves)) {
    const px = backCtx.getImageData(0, 0, bw, bh)
    applyCurves(px.data, layer.curves)
    backCtx.putImageData(px, 0, 0)
  }
  ctx.save()
  ctx.globalAlpha = layer.opacity
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(backCanvas, 0, 0, doc.width, doc.height)
  ctx.restore()
}

// Поставить подготовленный слой на место в кадре; если он движется и смазывается — собрать его путь за выдержку
function settle(p: Pass, raw: Layer, ready: Layer): Layer {
  const { width: w, height: h } = p.doc
  const at = (l: Layer, t: number): Layer => place(p.layers, w, h, enterLayer(l, t, p.duration), t)
  const s = at(ready, p.time)
  if (!raw.motionBlur || raw.stage || s.opacity <= 0) return s
  const size = layerSize(s)
  // выдержка не заглядывает за склейку: ни в слое, ни у камеры
  const cam = cameraAt(p.layers, p.time)
  const from = Math.max(0, raw.inPoint ?? 0, cam?.inPoint ?? 0)
  const to = Math.min(p.duration, raw.outPoint ?? Infinity, cam?.outPoint ?? Infinity)
  const now = (t: number): Mat3 => {
    const k = Math.max(from, Math.min(to, t))
    return matrixOf(at(sampleLayer(raw, k), k))
  }
  const path = trail(now, p.time, size.w, size.h)
  return path ? { ...s, _trail: path } : s
}

// Реплика другого голоса: свой цвет и место — над его персонажем (слоем at) или в заданной точке
function voiced(p: Pass, s: Layer): Layer {
  const cue = s._cue?.cue
  if (!s.speakers || !cue || s._cue?.silent) return s
  const sp = s.speakers[speakerOf(s, cue)]
  if (!sp) return s
  const out: Layer = { ...s }
  if (sp.color) {
    out.color = sp.color
    if (s.captionStyle === 'pop') out.accent = sp.color
  }
  const { width: W, height: H } = p.doc
  const host = sp.at ? p.layers.find((l) => l.id === sp.at) : undefined
  // реплика над персонажем — строки уже, чтобы не закрыть пол-кадра
  if (host || sp.x != null) out.width = Math.min(out.width ?? W, Math.round(W * 0.62))
  const size = captionSize(out)
  const [hw, hh] = [(size.w * out.scale) / 2, (size.h * out.scale) / 2]
  let at: { x: number; y: number } | null = null
  if (host) {
    const a = place(p.layers, W, H, sampleLayer(host, p.time), p.time)
    const top = a.y - (layerSize(a).h * a.scale) / 2
    at = { x: a.x, y: top - hh - H * 0.012 } // над головой, с небольшим зазором
  } else if (sp.x != null && sp.y != null) at = { x: sp.x, y: sp.y }
  if (at) {
    // реплика целиком в кадре, даже если персонаж у края
    const m = Math.min(W, H) * 0.02
    out.x = Math.max(hw + m, Math.min(W - hw - m, at.x))
    out.y = Math.max(hh + m, Math.min(H - hh - m, at.y))
  }
  return out
}

// Нарисовать слой i с множителем прозрачности (с учётом track-matte)
function drawLayerAt(ctx: CanvasRenderingContext2D, p: Pass, i: number, alpha: number): void {
  const layer = p.layers[i]
  const used: HTMLCanvasElement[] = []
  const s0 = rideStage(settle(p, layer, prepare(p, layer, used, ctx.canvas)), p.time, p.duration, p.doc.width, p.doc.height)
  const s = layer.kind === 'captions' && layer.speakers ? voiced(p, s0) : s0
  const ready = alpha < 1 ? { ...s, opacity: s.opacity * alpha } : s
  // track-matte: слой обрезается по содержимому (альфе) слоя под ним
  let j = i - 1
  while (j >= 0 && isUnseen(p.layers[j])) j--
  const below = j >= 0 ? p.layers[j] : null
  if (layer.clipBelow && below && below.visible !== false) {
    drawClippedToBelow(ctx, p.doc, ready, settle(p, below, prepare(p, below, used)))
  } else {
    if (layer.backdrop) drawBackdrop(ctx, p.doc, ready)
    drawLayerContent(ctx, ready)
  }
  pool.push(...used)
}

// Объект из записи поверх слоя: клип рисуется ещё раз, но из файла, где фона нет, — на том же месте и с той же обработкой
function drawFront(ctx: CanvasRenderingContext2D, p: Pass, layer: Layer, tr: { a: number; b: number; progress: number } | null): void {
  const now = frontNow(p.layers, layer, p.time, p.duration)
  if (!now) return
  const i = p.layers.indexOf(now.host)
  // на переходе клип виден не целиком — и объект вместе с ним
  const alpha = tr && i === tr.a ? 1 - tr.progress : tr && i === tr.b ? tr.progress : now.alpha
  const key = frontKey(p.path, layer, now.host)
  const used: HTMLCanvasElement[] = []
  const own = sampleLayer(now.host, p.time)
  // у клипа свой пролёт или персонаж без фона — перед слоем он стоит там же
  const ready = subjectOn(now.host)
    ? withSubject(p, { ...own, _video: videoElement(p.path + now.host.id) }, key, used, true, ambients.get(selfKey(p.path, now.host)))
    : { ...own, _video: videoElement(key), _shot: p.shots?.get(key) }
  const s = settle(p, now.host, ready)
  drawLayerContent(ctx, { ...s, blend: 'normal', shadowBlur: 0, opacity: s.opacity * alpha })
  pool.push(...used)
}

// Стык монтажной дорожки, который идёт прямо сейчас: индексы уходящего (a) и входящего (b) клипов.
function activeTransition(p: Pass): { a: number; b: number; progress: number } | null {
  for (let b = 0; b < p.layers.length; b++) {
    const c = p.layers[b]
    if (!c.trackClip || !c.fadeIn || c.visible === false) continue
    const inP = c.inPoint ?? 0
    if (p.time < inP || p.time >= inP + c.fadeIn) continue
    // уходящий — клип, чей конец совпадает с концом перекрытия
    const a = p.layers.findIndex(
      (l) => l.trackClip && l.id !== c.id && Math.abs((l.outPoint ?? 0) - (inP + (c.fadeIn as number))) < 0.01
    )
    if (a < 0 || p.layers[a].visible === false) continue
    return { a, b, progress: (p.time - inP) / c.fadeIn }
  }
  return null
}

// Слои одной сцены снизу вверх (скрытые и вне окна — пропускаем)
function renderLayers(ctx: CanvasRenderingContext2D, p: Pass): void {
  const tr = activeTransition(p)
  const { width: w, height: h } = p.doc
  // верхние титры и субтитры рисуем после отделки кадра: зерно и полосы не должны портить буквы
  let texts = p.layers.length
  while (texts > 0 && (p.layers[texts - 1].visible === false || (['text', 'captions'].includes(p.layers[texts - 1].kind) && !p.layers[texts - 1].front) || isUnseen(p.layers[texts - 1])))
    texts--
  const focusUnder = (l: Layer): void => {
    const weight = focusWeight(l, p.time, p.duration)
    if (weight < 0.004 || !l.focus) return
    const c = acquire(w, h)
    drawFocus(ctx, ctxOf(c), l.focus, weight)
    pool.push(c)
  }
  const finish = (): void => {
    // сцена титра закрывает всё, что под ним, и получает ту же отделку, что и кадр
    const staged = stageNow(p.layers.slice(texts), p.time, p.duration)
    if (staged) {
      const c = acquire(w, h)
      drawStage(ctx, ctxOf(c), w, h, sampleLayer(staged, p.time), p.time, p.duration)
      pool.push(c)
    }
    // акцент титров ложится под отделку, иначе он размыл бы полосы и зерно
    let top: Layer | null = null
    for (const l of p.layers.slice(texts))
      if (l.focus && focusWeight(l, p.time, p.duration) > (top ? focusWeight(top, p.time, p.duration) : 0)) top = l
    if (top && !staged) focusUnder(top)
    if (p.depth === 0 && p.doc.look) drawLook(ctx, w, h, p.doc.look, p.time)
  }
  for (let i = 0; i < p.layers.length; i++) {
    const layer = p.layers[i]
    if (i === texts) finish()
    if (layer.visible === false || isUnseen(layer)) continue
    if (tr && i === tr.a) continue // уходящий клип нарисуется вместе с входящим
    if (tr && i === tr.b) {
      const ca = acquire(w, h)
      const cb = acquire(w, h)
      const out = acquire(w, h)
      drawLayerAt(ctxOf(ca), p, tr.a, 1)
      drawLayerAt(ctxOf(cb), p, tr.b, 1)
      drawTransition(ctxOf(out), ca, cb, w, h, tr.progress, layer.transition ?? { type: 'dissolve' })
      ctx.drawImage(out, 0, 0)
      pool.push(ca, cb, out)
      continue
    }
    const ta = timingAlpha(layer, p.time, p.duration)
    if (ta === null) continue // вне окна [inPoint,outPoint]
    if (i < texts) focusUnder(layer)
    // у клипов дорожки края — это переходы, а не проявление из фона
    drawLayerAt(ctx, p, i, layer.trackClip ? 1 : ta)
    if (layer.front) drawFront(ctx, p, layer, tr)
  }
  if (texts === p.layers.length) finish()
}

// Полнодокументные offscreen-канвасы для track-matte (переиспользуются).
const fillCanvas = document.createElement('canvas')
const fillCtx = fillCanvas.getContext('2d') as CanvasRenderingContext2D
const matteCanvas = document.createElement('canvas')
const matteCtx = matteCanvas.getContext('2d') as CanvasRenderingContext2D
// Маска по яркости: SVG-фильтр переводит яркость в прозрачность прямо на видеокарте (без чтения пикселей).
// Наоборот — прозрачность 1 − яркость; пустые места мата считаются чёрными, как в After Effects.
const lumaCanvas = document.createElement('canvas')
const lumaCtx = lumaCanvas.getContext('2d') as CanvasRenderingContext2D
function lumaFilters(): void {
  if (document.getElementById('nova-luma')) return
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  for (const [id, row] of [
    ['nova-luma', '0.2126 0.7152 0.0722 0 0'],
    ['nova-luma-inv', '-0.2126 -0.7152 -0.0722 0 1']
  ]) {
    const f = document.createElementNS(ns, 'filter')
    f.id = id
    f.setAttribute('color-interpolation-filters', 'sRGB')
    const m = document.createElementNS(ns, 'feColorMatrix')
    m.setAttribute('type', 'matrix')
    m.setAttribute('values', `0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${row}`)
    f.appendChild(m)
    svg.appendChild(f)
  }
  document.body.appendChild(svg)
}

function ensureSize(c: HTMLCanvasElement, w: number, h: number): void {
  if (c.width !== w) c.width = w
  if (c.height !== h) c.height = h
}

// Track-matte: верхний слой показывается только там, где есть содержимое (альфа) нижнего.
// Рисуем оба в полнодокументные offscreen (в изоляции, blend=normal), пересекаем по альфе,
// результат кладём на ctx с реальным режимом наложения верхнего слоя.
function drawClippedToBelow(
  ctx: CanvasRenderingContext2D,
  doc: NovaDocument,
  layer: Layer,
  bs: Layer // слой-мат, уже подготовленный к отрисовке
): void {
  ensureSize(fillCanvas, doc.width, doc.height)
  ensureSize(matteCanvas, doc.width, doc.height)
  fillCtx.clearRect(0, 0, doc.width, doc.height)
  matteCtx.clearRect(0, 0, doc.width, doc.height)
  drawLayerContent(fillCtx, { ...layer, blend: 'normal' })
  drawLayerContent(matteCtx, { ...bs, blend: 'normal', opacity: 1 })
  const mode = layer.matte ?? 'alpha'
  let mat: HTMLCanvasElement = matteCanvas
  if (mode === 'luma' || mode === 'luma-inv') {
    lumaFilters()
    ensureSize(lumaCanvas, doc.width, doc.height)
    lumaCtx.clearRect(0, 0, doc.width, doc.height)
    lumaCtx.save()
    lumaCtx.filter = `url(#${mode === 'luma' ? 'nova-luma' : 'nova-luma-inv'})`
    lumaCtx.drawImage(matteCanvas, 0, 0)
    lumaCtx.restore()
    mat = lumaCanvas
  }
  fillCtx.save()
  fillCtx.globalCompositeOperation = mode === 'alpha-inv' ? 'destination-out' : 'destination-in'
  fillCtx.filter = 'none'
  fillCtx.drawImage(mat, 0, 0)
  fillCtx.restore()
  ctx.save()
  ctx.globalCompositeOperation = layer.blend && layer.blend !== 'normal' ? layer.blend : 'source-over'
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.drawImage(fillCanvas, 0, 0)
  ctx.restore()
}

// Слой в перспективе или в движении: сначала плоско на свой холст, потом видеокартой в кадр
const flatCanvas = document.createElement('canvas')
const flatCtx = flatCanvas.getContext('2d') as CanvasRenderingContext2D
function drawWarped(ctx: CanvasRenderingContext2D, layer: Layer): boolean {
  const { width: w, height: h } = ctx.canvas
  const size = layerSize(layer)
  if (!size.w || !size.h || layer.opacity <= 0) return layer.opacity <= 0
  const turned = layer._h ? 0 : (layer.rotation * Math.PI) / 180
  const [c, s] = [Math.cos(turned), Math.sin(turned)]
  // что выходит за габарит: титр, обводка, размытие, тень
  const over = (layer.title ? Math.max(size.w, size.h) * 0.4 : 0) + (layer.strokeWidth ?? 0) + (layer.mark ? (layer.fontSize ?? 48) * 0.5 : 0)
  const soft = (layer.blur ?? 0) * 3 + (layer.shadowBlur ?? 0) * 1.5 + Math.max(Math.abs(layer.shadowX ?? 0), Math.abs(layer.shadowY ?? 0))
  const bw = Math.abs(c) * (size.w + over * 2) + Math.abs(s) * (size.h + over * 2)
  const bh = Math.abs(s) * (size.w + over * 2) + Math.abs(c) * (size.h + over * 2)
  // ближний край наклонённого слоя крупнее середины
  const scale = layer._h ? layer.scale * 1.4 : layer.scale
  const room = MAX_SIDE - 2 * Math.min(400, soft) - 6
  const k = Math.max(1e-3, Math.min(scale, room / bw, room / bh))
  const pad = Math.min(400, soft) + 3
  ensureSize(flatCanvas, Math.ceil(bw * k + pad * 2), Math.ceil(bh * k + pad * 2))
  flatCtx.setTransform(1, 0, 0, 1, 0, 0)
  flatCtx.clearRect(0, 0, flatCanvas.width, flatCanvas.height)
  flatCtx.imageSmoothingQuality = 'high'
  drawLayerContent(flatCtx, {
    ...layer,
    _h: undefined,
    _trail: undefined,
    x: flatCanvas.width / 2,
    y: flatCanvas.height / 2,
    scale: k,
    rotation: layer._h ? 0 : layer.rotation,
    opacity: 1,
    blend: 'normal'
  })
  // холст → слой → кадр
  const back = [c / k, s / k, -s / k, c / k]
  const paths = (layer._trail ?? [matrixOf(layer)]).map((m) => [
    m[0] * back[0] + m[1] * back[2], m[0] * back[1] + m[1] * back[3], m[2],
    m[3] * back[0] + m[4] * back[2], m[3] * back[1] + m[4] * back[3], m[5],
    m[6] * back[0] + m[7] * back[2], m[6] * back[1] + m[7] * back[3], m[8]
  ])
  const done = warp(flatCanvas, paths, w, h)
  if (!done) return false
  ctx.save()
  ctx.globalAlpha = layer.opacity
  ctx.globalCompositeOperation = layer.blend && layer.blend !== 'normal' ? layer.blend : 'source-over'
  ctx.drawImage(done, 0, 0)
  ctx.restore()
  return true
}

// «Скрыть»: то, что уже нарисовано под фигурой, размывается или пикселится внутри неё (ники, номера, лица).
// Берём пиксели самого холста в границах фигуры — поэтому работает и в просмотре, и в экспорте, и со слежением.
const censorCanvas = document.createElement('canvas')
const censorCtx = censorCanvas.getContext('2d') as CanvasRenderingContext2D
function drawCensor(ctx: CanvasRenderingContext2D, layer: Layer, w: number, h: number): void {
  const m = ctx.getTransform()
  const pts = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2]
  ].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f])
  const W = ctx.canvas.width
  const H = ctx.canvas.height
  const k = Math.hypot(m.a, m.b) || 1 // пикселей холста на пиксель кадра (масштаб просмотра × масштаб слоя)
  const amount = Math.max(1, layer.censor!.amount) * k / Math.max(0.001, Math.abs(layer.scale))
  const pad = layer.censor!.mode === 'blur' ? Math.ceil(amount * 2) : 0
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0]))) - pad)
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))) - pad)
  const x1 = Math.min(W, Math.ceil(Math.max(...pts.map((p) => p[0]))) + pad)
  const y1 = Math.min(H, Math.ceil(Math.max(...pts.map((p) => p[1]))) + pad)
  const bw = x1 - x0
  const bh = y1 - y0
  if (bw < 1 || bh < 1) return
  ctx.beginPath()
  if (layer.radius) ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(layer.radius, w / 2, h / 2))
  else ctx.rect(-w / 2, -h / 2, w, h)
  ctx.clip()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.filter = 'none'
  ctx.shadowColor = 'transparent'
  ctx.globalAlpha = layer.opacity
  ctx.globalCompositeOperation = 'source-over'
  if (layer.censor!.mode === 'pixel') {
    const cell = Math.max(2, Math.round(amount))
    const sw = Math.max(1, Math.ceil(bw / cell))
    const sh = Math.max(1, Math.ceil(bh / cell))
    if (censorCanvas.width < sw) censorCanvas.width = sw
    if (censorCanvas.height < sh) censorCanvas.height = sh
    censorCtx.imageSmoothingEnabled = true
    censorCtx.clearRect(0, 0, sw, sh)
    censorCtx.drawImage(ctx.canvas, x0, y0, bw, bh, 0, 0, sw, sh)
    const smooth = ctx.imageSmoothingEnabled
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(censorCanvas, 0, 0, sw, sh, x0, y0, sw * cell, sh * cell)
    ctx.imageSmoothingEnabled = smooth
  } else {
    if (censorCanvas.width < bw) censorCanvas.width = bw
    if (censorCanvas.height < bh) censorCanvas.height = bh
    censorCtx.clearRect(0, 0, bw, bh)
    censorCtx.drawImage(ctx.canvas, x0, y0, bw, bh, 0, 0, bw, bh)
    ctx.filter = `blur(${Math.round(amount)}px)`
    ctx.drawImage(censorCanvas, 0, 0, bw, bh, x0, y0, bw, bh)
  }
}

// Контент слоя: трансформ вокруг ЦЕНТРА (x,y) -> поворот -> масштаб, рисуем от -w/2..w/2.
function drawLayerContent(ctx: CanvasRenderingContext2D, layer: Layer): void {
  if ((layer._h || layer._trail) && drawWarped(ctx, layer)) return
  const { w, h } = layerSize(layer)
  ctx.save()
  ctx.globalAlpha = layer.opacity
  ctx.globalCompositeOperation =
    layer.blend && layer.blend !== 'normal' ? layer.blend : 'source-over'
  ctx.translate(layer.x, layer.y)
  ctx.rotate((layer.rotation * Math.PI) / 180)
  ctx.scale(layer.scale * (layer.flipX ? -1 : 1), layer.scale * (layer.flipY ? -1 : 1))
  if (layer.censor && layer.kind === 'solid') {
    drawCensor(ctx, layer, w, h)
    ctx.restore()
    return
  }
  ctx.filter = buildFilter(layer)
  // тень под слоем (если задана) — смещение/радиус в локальной системе (масштабируется со слоем)
  const sh = layer.shadowBlur ?? 0
  if (sh > 0 || layer.shadowX || layer.shadowY) {
    ctx.shadowColor = layer.shadowColor ?? 'rgba(0,0,0,0.5)'
    ctx.shadowBlur = sh
    ctx.shadowOffsetX = layer.shadowX ?? 0
    ctx.shadowOffsetY = layer.shadowY ?? 0
  }
  // Если нужна растушёвка маски и/или цветокор — рисуем содержимое в offscreen
  // (с маской), применяем LUT кривых, затем кладём на ctx (фильтр/тень/альфа/наложение
  // уже заданы и применятся к готовой картинке).
  const feathered = !!layer.mask && (layer.mask.feather ?? 0) > 0
  const graded = curvesActive(layer.curves) || (!!(layer.key || layer.lut) && (layer.kind === 'video' || layer.kind === 'image'))
  // скруглённые углы у картинок режем там же: обрезка прямо на ctx срезала бы и тень
  const rounded = (layer.radius ?? 0) > 0 && ['image', 'video', 'scene'].includes(layer.kind)
  const cropped = cropActive(layer.crop) && CROPPABLE.has(layer.kind)
  // частиц сотни: эффект или тень считаем один раз на готовую картинку, а не на каждую
  const whole = (!!layer.air || !!layer.title || !!layer.doodle) && (ctx.filter !== 'none' || sh > 0 || !!layer.shadowX || !!layer.shadowY)
  if ((feathered || graded || rounded || cropped || whole) && w > 0 && h > 0) {
    drawGraded(ctx, layer, w, h, feathered, graded)
    ctx.restore()
    return
  }
  // маска без растушёвки: обычная обрезка по фигуре (резкий край)
  if (layer.mask) {
    const ins = Math.max(0, Math.min(0.49, layer.mask.inset))
    const mw = w * (1 - 2 * ins)
    const mh = h * (1 - 2 * ins)
    ctx.beginPath()
    if (layer.mask.shape === 'ellipse') {
      ctx.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2)
    } else {
      ctx.rect(-mw / 2, -mh / 2, mw, mh)
    }
    ctx.clip()
  }
  drawLayerPixels(ctx, layer, w, h)
  ctx.restore()
}

// Контур маски (в локальной системе, центр в 0,0) по форме и отступу inset.
function maskPath(ctx: CanvasRenderingContext2D, mask: NonNullable<Layer['mask']>, w: number, h: number): void {
  const ins = Math.max(0, Math.min(0.49, mask.inset))
  const mw = w * (1 - 2 * ins)
  const mh = h * (1 - 2 * ins)
  ctx.beginPath()
  if (mask.shape === 'ellipse') ctx.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2)
  else ctx.rect(-mw / 2, -mh / 2, mw, mh)
}

// Offscreen-канвас для композитинга маски/цветокора (переиспользуется, растёт по мере надобности).
const maskCanvas = document.createElement('canvas')
const maskCtx = maskCanvas.getContext('2d') as CanvasRenderingContext2D

// Нарисовать содержимое слоя через offscreen с опциональной растушёванной/резкой маской
// и опциональным цветокором (тоновые кривые), затем положить на ctx.
// ctx уже с нужным трансформом/фильтром/тенью/альфой/наложением — они применятся к готовой картинке.
function drawGraded(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  w: number,
  h: number,
  feathered: boolean,
  graded: boolean
): void {
  const feather = feathered ? layer.mask!.feather ?? 0 : 0
  // запас под размытие по краям, у титра ещё и под то, что выходит за строки: плашки, росчерк, затемнение
  const pad = Math.ceil(feather + (layer.title ? Math.max(w, h) * 0.4 : layer.kind === 'solid' ? layer.strokeWidth ?? 0 : 0)) + 2
  const cw = Math.ceil(w) + pad * 2
  const ch = Math.ceil(h) + pad * 2
  if (maskCanvas.width < cw) maskCanvas.width = cw
  if (maskCanvas.height < ch) maskCanvas.height = ch
  maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height)
  maskCtx.globalCompositeOperation = 'source-over'
  maskCtx.globalAlpha = 1
  maskCtx.filter = 'none'
  // 1) содержимое (без фильтра — фильтр применит ctx при финальной отрисовке)
  maskCtx.save()
  maskCtx.translate(pad + w / 2, pad + h / 2)
  // резкая маска (без растушёвки) — обрезаем клипом в offscreen
  if (layer.mask && !feathered) {
    maskPath(maskCtx, layer.mask, w, h)
    maskCtx.clip()
  }
  // обрезка краёв и скругление — по видимому прямоугольнику
  const box = CROPPABLE.has(layer.kind) ? cropBox(w, h, layer.crop) : { x: -w / 2, y: -h / 2, w, h }
  if (layer.kind !== 'solid' && layer.radius) {
    maskCtx.beginPath()
    maskCtx.roundRect(box.x, box.y, box.w, box.h, Math.min(layer.radius, box.w / 2, box.h / 2))
    maskCtx.clip()
  } else if (CROPPABLE.has(layer.kind) && cropActive(layer.crop)) {
    maskCtx.beginPath()
    maskCtx.rect(box.x, box.y, box.w, box.h)
    maskCtx.clip()
  }
  drawLayerPixels(maskCtx, layer, w, h)
  maskCtx.restore()
  // 2) растушёвка: умножаем на мягкую альфу фигуры
  if (feathered) {
    maskCtx.save()
    maskCtx.globalCompositeOperation = 'destination-in'
    maskCtx.filter = `blur(${feather}px)`
    maskCtx.fillStyle = '#fff'
    maskCtx.translate(pad + w / 2, pad + h / 2)
    maskPath(maskCtx, layer.mask!, w, h)
    maskCtx.fill()
    maskCtx.restore()
  }
  // 3) цветокор: применяем LUT тоновых кривых к пикселям
  if (graded) {
    const img = maskCtx.getImageData(0, 0, cw, ch)
    if (layer.key && (layer.kind === 'video' || layer.kind === 'image')) applyKey(img.data, layer.key) // сначала фон долой, потом цвет
    if (layer.lut && (layer.kind === 'video' || layer.kind === 'image')) applyLut(img.data, layer.lut) // образ, потом ручные кривые
    if (curvesActive(layer.curves)) applyCurves(img.data, layer.curves!)
    maskCtx.putImageData(img, 0, 0)
  }
  // 4) готовый результат на ctx (центрируем, учитывая запас pad)
  ctx.drawImage(maskCanvas, 0, 0, cw, ch, -w / 2 - pad, -h / 2 - pad, cw, ch)
}

// Отрисовка «пикселей» слоя в локальной системе: центр в (0,0), рисуем от -w/2..w/2.
function drawLayerPixels(ctx: CanvasRenderingContext2D, layer: Layer, w: number, h: number): void {
  if (layer.kind === 'image' && layer._img) {
    ctx.drawImage(layer._img, -w / 2, -h / 2)
  } else if (layer.kind === 'video' && layer._canvas) {
    ctx.drawImage(layer._canvas, -w / 2, -h / 2, w, h)
  } else if (layer.kind === 'video' && layer._shot) {
    ctx.drawImage(layer._shot, -w / 2, -h / 2, w, h)
  } else if (layer.kind === 'video' && layer._video && layer._video.readyState >= 2) {
    ctx.drawImage(layer._video, -w / 2, -h / 2, w, h)
  } else if (layer.kind === 'scene') {
    if (layer._canvas) ctx.drawImage(layer._canvas, -w / 2, -h / 2, w, h)
  } else if (layer.air) {
    drawAir(ctx, layer, w, h)
  } else if (layer.doodle) {
    drawDoodle(ctx, layer, w, h)
  } else if (layer.kind === 'solid') {
    drawShape(ctx, layer, w, h)
  } else if (layer.kind === 'captions') {
    drawCaptions(ctx, layer)
  } else if (layer.kind === 'text') {
    drawText(ctx, layer)
  }
}

// Рамка выделения + габаритные ручки (в координатах документа)
function drawOutline(ctx: CanvasRenderingContext2D, layer: Layer, px: number): void {
  const c = layerHandles(layer, px).corners
  ctx.save()
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  ctx.strokeStyle = '#5b9aff'
  ctx.lineWidth = 1.5 * px
  ctx.setLineDash([6 * px, 4 * px])
  ctx.beginPath()
  ctx.moveTo(c[0].x, c[0].y)
  for (const q of c.slice(1)) ctx.lineTo(q.x, q.y)
  ctx.closePath()
  ctx.stroke()
  ctx.restore()
}

function drawSelection(ctx: CanvasRenderingContext2D, layer: Layer, px: number): void {
  const H = layerHandles(layer, px)
  const c = H.corners
  ctx.save()
  ctx.filter = 'none'
  ctx.globalAlpha = 1
  ctx.strokeStyle = '#5b9aff'
  ctx.lineWidth = 1.5 * px

  // контур слоя
  ctx.beginPath()
  ctx.moveTo(c[0].x, c[0].y)
  ctx.lineTo(c[1].x, c[1].y)
  ctx.lineTo(c[2].x, c[2].y)
  ctx.lineTo(c[3].x, c[3].y)
  ctx.closePath()
  ctx.stroke()

  // стержень к ручке поворота
  ctx.beginPath()
  ctx.moveTo(H.topMid.x, H.topMid.y)
  ctx.lineTo(H.rotate.x, H.rotate.y)
  ctx.stroke()

  // квадратные ручки по углам
  const s = 8 * px
  ctx.fillStyle = '#ffffff'
  for (const p of c) {
    ctx.beginPath()
    ctx.rect(p.x - s / 2, p.y - s / 2, s, s)
    ctx.fill()
    ctx.stroke()
  }
  // пределы строки у текста: вытянутые ручки, потянул — титр перенёсся
  for (const p of H.sides ?? []) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate((layer.rotation * Math.PI) / 180)
    ctx.beginPath()
    ctx.roundRect(-3 * px, -10 * px, 6 * px, 20 * px, 3 * px)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
  // круглая ручка поворота
  ctx.beginPath()
  ctx.arc(H.rotate.x, H.rotate.y, s / 2 + px, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.restore()
}
