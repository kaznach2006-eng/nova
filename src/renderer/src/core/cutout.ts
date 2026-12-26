// Вырезание персонажа. Два применения одного файла с прозрачностью (preload/cutout.ts):
// «Персонаж и фон» — клип хранит его в layer.subject и меняет фон отдельно (subject.ts);
// «За персонажем» — слой поверх видео хранит его в layer.front, и персонаж рисуется ещё раз над слоем (front.ts).
import { bus } from './appBus'
import { speedOf, type Layer, type NovaDocument } from './document'
import { sourceAt } from './front'
import type { Subject, SubjectLook } from './subject'
import { layerOut } from './scenes'
import { loadVideos, videoElement } from './video'
import { mediaPath, mediaUrl } from '../../../shared/media'
import type { CutPoint } from '../../../preload/cutout'

export type { CutPoint }

const shown = (l: Layer, t: number): boolean => l.visible !== false && t >= (l.inPoint ?? 0) - 1e-4 && t <= (l.outPoint ?? Infinity) + 1e-4

export const canCut = (l: Layer): boolean => l.kind === 'video' && !!mediaPath(l.src)
export const canStandBehind = (l: Layer): boolean => !l.trackClip && ['text', 'captions', 'image', 'solid', 'video'].includes(l.kind) && !l.stage

// Запись под слоем в момент t: из неё и вырезаем
export function hostUnder(doc: NovaDocument, l: Layer, t: number): Layer | undefined {
  const i = doc.layers.findIndex((x) => x.id === l.id)
  for (let j = i - 1; j >= 0; j--) if (canCut(doc.layers[j]) && shown(doc.layers[j], t)) return doc.layers[j]
  return undefined
}

export interface CutTarget {
  id: string // слой, для которого вырезаем
  host: string // запись
  at: number // секунда ролика, на которой выбирают объект
  want?: SubjectLook // что сделать с фоном, когда персонаж будет вырезан
}

export function targetOf(doc: NovaDocument, l: Layer, t: number): CutTarget | null {
  const host = l.trackClip || canCut(l) ? l : hostUnder(doc, l, t)
  return host && canCut(host) && shown(host, t) ? { id: l.id, host: host.id, at: t } : null
}

async function jobOf(host: Layer, at: number, points: CutPoint[]): Promise<{ path: string; width: number; height: number; at: number; points: CutPoint[] }> {
  await loadVideos(bus.getDocument(), { ids: [host.id] })
  const el = videoElement(host.id)
  const path = mediaPath(host.src)
  if (!el || !path) throw new Error('видео не читается')
  return { path, width: el.videoWidth, height: el.videoHeight, at: Math.max(0, Math.min(el.duration - 0.02, sourceAt(host, at))), points }
}

const layerById = (id: string): Layer => {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l) throw new Error(`нет слоя ${id}`)
  return l
}

function api(): NonNullable<typeof window.novaCutout> {
  if (!window.novaCutout) throw new Error('это работает только в приложении Nova')
  if (!window.novaCutout.ready()) throw new Error('на компьютере нет нейросети для вырезания (папка cutout)')
  return window.novaCutout
}

export async function pickObject(t: CutTarget, points: CutPoint[]): Promise<{ mask: string; box: number[] | null }> {
  const nova = api()
  return nova.pick(await jobOf(layerById(t.host), t.at, points))
}

// Отрезок ролика, на котором объект нужен
export function cutSpan(doc: NovaDocument, t: CutTarget): [number, number] {
  const l = doc.layers.find((x) => x.id === t.id)
  const host = doc.layers.find((x) => x.id === t.host)
  if (!l || !host) return [0, 0]
  return [Math.max(l.inPoint ?? 0, host.inPoint ?? 0), Math.min(layerOut(l, doc.duration), layerOut(host, doc.duration))]
}

// Сколько секунд займёт счёт: замерено на RTX 3060, запись 1600×1600 при 60 к/с
export const cutCost = (doc: NovaDocument, t: CutTarget): number => {
  const [a, b] = cutSpan(doc, t)
  const host = doc.layers.find((x) => x.id === t.host)
  return 8 + (b - a) * (host ? speedOf(host) : 1) * 9.5
}

const SPARE = 0.1 // секунд исходника с краёв: на стыке кадров объект не должен мигнуть

// Персонаж этой записи уже вырезан для самого клипа, и отрезка хватает — второй раз считать нечего
export function reuse(doc: NovaDocument, t: CutTarget): boolean {
  const s = doc.layers.find((x) => x.id === t.host)?.subject
  const host = doc.layers.find((x) => x.id === t.host)
  if (!s || !host || t.id === t.host || s.file !== host.src) return false
  const [a, b] = cutSpan(doc, t)
  if (sourceAt(host, a) < s.from - 0.03 || sourceAt(host, b) > s.from + s.length + 0.03) return false
  bus.dispatch({ type: 'layer.front', payload: { id: t.id, front: { file: s.file, src: s.src, from: s.from, length: s.length } } })
  return true
}

export async function cutObject(t: CutTarget, points: CutPoint[], box: number[], onProgress?: (part: number) => void): Promise<{ lost: number }> {
  const nova = api()
  const host = layerById(t.host)
  const job = await jobOf(host, t.at, points)
  const [a, b] = cutSpan(bus.getDocument(), t)
  if (b - a < 0.05) throw new Error('слой и запись не встречаются по времени')
  const length = videoElement(host.id)?.duration ?? host.vduration ?? 0
  const from = Math.max(0, sourceAt(host, a) - SPARE)
  const to = Math.min(length, sourceAt(host, b) + SPARE)
  if (to - from < 0.05) throw new Error('в этом месте запись уже кончилась')
  const made = await nova.make({ ...job, from, to }, onProgress)
  const now = bus.getDocument().layers
  const l = now.find((x) => x.id === t.id)
  const h = now.find((x) => x.id === t.host)
  if (!l || !h || h.src !== host.src) throw new Error('пока объект вырезался, слой изменился')
  const src = mediaUrl(made.path)
  const file = { file: host.src as string, src, from, length: made.duration }
  if (l.id === h.id) bus.dispatch({ type: 'layer.subject', payload: { id: l.id, subject: { ...file, box: box as Subject['box'] }, look: t.want } })
  else bus.dispatch({ type: 'layer.front', payload: { id: l.id, front: file } })
  return { lost: made.lost }
}
