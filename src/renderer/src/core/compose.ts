// Сборка сцены целиком по описанию: так Claude делает вступление или вставку за один вызов, как
// композицию в After Effects. Описание проверяется здесь; сам документ меняет команда scene.build.
import { ANIM_PROPS, BLEND_MODES, type AnimProp, type Keyframe, type Layer, type NovaDocument } from './document'
import { cleanAir, type Air } from './air'
import { getScene } from './scenes'
import { findInLibrary, hitOf } from './library'
import { splitText } from './textDraw'
import { fontsReady } from './fonts'
import { peaksOf } from './waveform'
import { probeMedia } from './media'
import { TITLES, type TitleId } from './titles'

export type BuildLayer = Partial<Omit<Layer, 'id' | 'title' | 'stage'>> & {
  kind: Layer['kind']
  ref: string // имя внутри описания; parent ссылается на него же
  look?: { style: TitleId; hot?: number[] }
}
export interface SceneBuild {
  id?: string // есть — пересобрать эту сцену, нет — новая
  name?: string
  duration: number
  layers: BuildLayer[]
  insert?: 'start' | 'end' // поставить клипом в монтаж открытой сцены
}

type Raw = Record<string, unknown>
type Bezier = [number, number, number, number]

// Плавность участка ОТ ключа к следующему. Кривые — те, на которых держится моушн-дизайн.
export const EASES: Record<string, Pick<Keyframe, 'ease' | 'bezier'>> = {
  linear: {},
  in: { ease: 'in' },
  out: { ease: 'out' },
  inout: { ease: 'inout' },
  expo: { bezier: [0.16, 1, 0.3, 1] }, // резкий старт и долгая мягкая остановка
  expoIn: { bezier: [0.7, 0, 0.84, 0] }, // разгон перед уходом
  snap: { bezier: [0.87, 0, 0.13, 1] }, // рывок между двумя покоями
  soft: { bezier: [0.65, 0, 0.35, 1] },
  back: { bezier: [0.34, 1.56, 0.64, 1] }, // проскок и возврат
  hold: { bezier: [1, 0, 1, 0] }
}

const KINDS: Layer['kind'][] = ['text', 'solid', 'image', 'video', 'audio', 'scene', 'camera', 'null']
const PLAIN = [
  'name', 'x', 'y', 'scale', 'rotation', 'opacity', 'brightness', 'contrast', 'saturate', 'grayscale', 'blur', 'hue', 'sepia',
  'invert', 'shadowBlur', 'shadowColor', 'shadowX', 'shadowY', 'color', 'width', 'height', 'gradient', 'shape', 'radius', 'path',
  'hollow', 'strokeWidth', 'strokeColor', 'trimStart', 'trimEnd', 'z', 'rotX', 'rotY', 'pinned', 'motionBlur', 'wiggle', 'dof',
  'text', 'wrap', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'align', 'tracking', 'textIn', 'mark', 'markColor', 'mask',
  'clipBelow', 'blend', 'focus', 'enter', 'fadeIn', 'fadeOut', 'trim', 'speed', 'volume', 'muted', 'duck', 'sceneId', 'visible'
] as const
const OWN = ['ref', 'kind', 'parent', 'keys', 'from', 'to', 'src', 'library', 'fit', 'fitWidth', 'title', 'hot', 'air', 'each', 'hit']
const KNOWN = new Set<string>([...PLAIN, ...OWN])

function keysOf(raw: unknown, where: string): Layer['keys'] {
  if (raw === undefined) return undefined
  const out: NonNullable<Layer['keys']> = {}
  for (const [prop, list] of Object.entries(raw as Raw)) {
    if (!ANIM_PROPS.includes(prop as AnimProp)) throw new Error(`${where}: свойство «${prop}» не анимируется (${ANIM_PROPS.join(', ')})`)
    if (!Array.isArray(list)) throw new Error(`${where}.${prop}: нужен список [[время, значение, плавность?], …]`)
    out[prop as AnimProp] = list
      .map((k): Keyframe => {
        const [t, v, ease] = k as [number, number, (string | Bezier)?]
        if (!Number.isFinite(t) || !Number.isFinite(v)) throw new Error(`${where}.${prop}: ключ ${JSON.stringify(k)} — нужны числа`)
        if (Array.isArray(ease)) return { t, v, bezier: ease }
        if (ease !== undefined && !EASES[ease]) throw new Error(`${where}.${prop}: нет плавности «${ease}» (${Object.keys(EASES).join(', ')})`)
        return { t, v, ...(ease ? EASES[ease] : {}) }
      })
      .sort((a, b) => a.t - b.t)
  }
  return out
}

export async function readScene(p: Raw, doc: NovaDocument): Promise<SceneBuild> {
  const duration = Number(p.duration)
  if (!(duration > 0)) throw new Error('duration: длина сцены, секунды')
  if (!Array.isArray(p.layers) || !p.layers.length) throw new Error('layers: список слоёв снизу вверх')
  if (p.id != null && !getScene(doc, String(p.id))) throw new Error(`нет сцены ${String(p.id)}`)
  const blurAll = p.motionBlur !== false
  const layers: BuildLayer[] = []
  if (p.background != null) {
    const g = p.background as string | Layer['gradient']
    layers.push({
      kind: 'solid',
      ref: 'background',
      name: 'Фон',
      x: doc.width / 2,
      y: doc.height / 2,
      width: doc.width,
      height: doc.height,
      pinned: true,
      ...(typeof g === 'string' ? { color: g } : { gradient: g })
    })
  }
  for (const [i, raw] of (p.layers as Raw[]).entries()) {
    const where = `слой ${raw.ref ?? i + 1}`
    const odd = Object.keys(raw).filter((k) => !KNOWN.has(k))
    if (odd.length) throw new Error(`${where}: незнакомые поля ${odd.join(', ')}`)
    const air = raw.air ? cleanAir(raw.air as Air) : undefined
    const kind = (raw.kind ?? (raw.text != null ? 'text' : 'solid')) as Layer['kind']
    if (!KINDS.includes(kind)) throw new Error(`${where}: kind — ${KINDS.join(', ')}`)
    if (raw.blend !== undefined && !BLEND_MODES.includes(raw.blend as never)) throw new Error(`${where}: blend — ${BLEND_MODES.join(', ')}`)
    const l: BuildLayer = { kind, ref: String(raw.ref ?? `#${i + 1}`), x: doc.width / 2, y: doc.height / 2 }
    for (const k of PLAIN) if (raw[k] !== undefined) (l as Raw)[k] = raw[k]
    if (air) Object.assign(l, { air, width: doc.width, height: doc.height })
    if (raw.parent != null) l.parent = String(raw.parent)
    l.name ??= kind === 'text' ? String(raw.text).slice(0, 24) : l.ref
    l.keys = keysOf(raw.keys, where)
    l.inPoint = raw.from != null ? Number(raw.from) : undefined
    l.outPoint = raw.to != null ? Number(raw.to) : undefined
    if (kind === 'text' && raw.wrap === undefined) l.wrap = undefined
    if (kind === 'scene') Object.assign(l, { width: doc.width, height: doc.height })
    if (!['camera', 'null', 'audio'].includes(kind) && !air) l.motionBlur ??= blurAll
    if (raw.title != null) {
      if (!(String(raw.title) in TITLES)) throw new Error(`${where}: title — ${Object.keys(TITLES).join(', ')}`)
      l.look = { style: raw.title as TitleId, hot: raw.hot as number[] | undefined }
    }
    if (kind === 'image' || kind === 'video' || kind === 'audio') await addMedia(l, raw, doc, duration, where)
    if (raw.each != null) layers.push(...(await splitLayer(l, raw.each as Raw, where)))
    else layers.push(l)
  }
  const refs = new Set(layers.map((l) => l.ref))
  if (refs.size !== layers.length) throw new Error('ref: имена слоёв не должны повторяться')
  for (const l of layers) if (l.parent && !refs.has(l.parent)) throw new Error(`слой ${l.ref}: parent «${l.parent}» не найден`)
  return {
    id: p.id != null ? String(p.id) : undefined,
    name: p.name != null ? String(p.name) : undefined,
    duration,
    layers,
    insert: p.insert === 'start' || p.insert === 'end' ? p.insert : undefined
  }
}

// Надпись по буквам или словам: каждая — свой слой со своим запаздыванием, все едут за связкой с именем надписи.
// В keys буквы x и y — отклонение от её места в строке.
async function splitLayer(l: BuildLayer, each: Raw, where: string): Promise<BuildLayer[]> {
  if (l.kind !== 'text' || l.look) throw new Error(`${where}: each — только для обычного текста`)
  await fontsReady
  const { keys, parent, name, ref, inPoint, outPoint, z, rotX, rotY, wiggle, pinned, x, y, scale, rotation, ...look } = l
  const host: BuildLayer = { kind: 'null', folded: true, ref, name, parent, keys, inPoint, outPoint, z, rotX, rotY, wiggle, pinned, x, y, scale, rotation }
  const units = splitText({ ...look, id: '', name: '', x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } as Layer, each.by === 'words' ? 'words' : 'letters')
  const step = Number(each.stagger ?? 0.04)
  const n = units.length
  const order = (i: number): number =>
    each.order === 'right' ? n - 1 - i : each.order === 'center' ? Math.abs(i - (n - 1) / 2) : each.order === 'random' ? ((i * 7 + 3) % Math.max(1, n)) : i
  const base = keysOf(each.keys ?? {}, `${where}.each`) ?? {}
  return [
    host,
    ...units.map((u, i): BuildLayer => {
      const own: NonNullable<Layer['keys']> = {}
      const [ox, oy, k] = [x ?? 0, y ?? 0, scale ?? 1]
      for (const [p, list] of Object.entries(base) as [AnimProp, Keyframe[]][]) {
        const add = p === 'x' ? ox + u.x * k : p === 'y' ? oy + u.y * k : p === 'z' ? z ?? 0 : 0
        own[p] = list.map((key) => ({ ...key, t: +(key.t + order(i) * step).toFixed(4), v: key.v + add }))
      }
      return {
        ...look,
        kind: 'text',
        ref: `${ref}/${i + 1}`,
        name: u.text,
        text: u.text,
        wrap: undefined,
        align: 'center',
        parent: ref,
        pinned,
        x: ox + u.x * k,
        y: oy + u.y * k,
        z,
        scale: k,
        rotation: 0,
        keys: own,
        inPoint,
        outPoint
      }
    })
  ]
}

// Файл с диска (src) или из библиотеки (library): узнаём размеры и длину, ставим в кадр
async function addMedia(l: BuildLayer, raw: Raw, doc: NovaDocument, duration: number, where: string): Promise<void> {
  const found = raw.library != null ? await findInLibrary(String(raw.library)) : undefined
  const src = (raw.src as string | undefined) ?? found?.src
  if (!src) throw new Error(`${where}: нужен path к файлу или library — имя из библиотеки`)
  const info = await probeMedia(src, l.kind as 'image' | 'video' | 'audio')
  if (l.kind !== 'audio' && !info.width) throw new Error(`${where}: файл не читается`)
  l.src = src
  if (l.kind !== 'audio' && l.scale === undefined) {
    const k = [doc.width / info.width, doc.height / info.height]
    l.scale =
      raw.fitWidth != null ? Number(raw.fitWidth) / info.width : raw.fit === 'contain' ? Math.min(...k) : raw.fit === 'cover' ? Math.max(...k) : 1
  }
  if (l.kind === 'image') return
  l.vduration = info.duration || undefined
  if (raw.hit != null) {
    // звук «бьёт» в эту секунду: вжух начинается заранее, чтобы попасть ударом
    const peaks = await peaksOf(src)
    const start = Number(raw.hit) - (peaks ? hitOf(peaks.data, info.duration || peaks.duration) : 0)
    l.inPoint = Math.max(0, start)
    l.trim = (l.trim ?? 0) + Math.max(0, -start)
  }
  l.inPoint ??= 0
  l.clipStart = l.inPoint
  const rest = ((info.duration || duration) - (l.trim ?? 0)) / (l.speed ?? 1)
  l.outPoint = Math.min(l.outPoint ?? Infinity, l.inPoint + rest, duration)
}

// Сцена id как открытый документ: чтобы нарисовать её кадры, не переключая окно пользователя
export function asOpen(doc: NovaDocument, id?: string): NovaDocument {
  if (!id || id === doc.activeSceneId) return doc
  const s = getScene(doc, id)
  if (!s) throw new Error(`нет сцены ${id}`)
  const scenes = doc.scenes?.map((o) =>
    o.id === doc.activeSceneId ? { ...o, layers: doc.layers, duration: doc.duration, time: doc.time, marks: doc.marks } : o
  )
  return { ...doc, scenes, activeSceneId: id, layers: s.layers, marks: s.marks, duration: s.duration, time: 0 }
}
