// Приклеить слой к объекту под ним: общий путь для кнопки в окне и для MCP
import { sampleLayer } from './anim'
import type { Layer, NovaDocument } from './document'
import { trackPoint, type TrackResult } from './follow'
import { layerSize } from './renderer'

const shown = (l: Layer, t: number): boolean => l.visible !== false && t >= (l.inPoint ?? 0) - 1e-4 && t <= (l.outPoint ?? Infinity) + 1e-4

// Видео, по которому следить: верхнее из тех, что под слоем и видны в момент t
export function videoUnder(doc: NovaDocument, l: Layer, t: number): Layer | undefined {
  const i = doc.layers.findIndex((x) => x.id === l.id)
  for (let j = i - 1; j >= 0; j--) {
    const v = doc.layers[j]
    if (v.kind === 'video' && v.src && shown(v, t)) return v
  }
  return undefined
}

export async function followUnder(
  doc: NovaDocument,
  l: Layer,
  opts: { video?: Layer; from?: number; to?: number; at?: number },
  onProgress?: (part: number) => void,
  cancelled?: () => boolean
): Promise<TrackResult & { video: Layer }> {
  if (l.kind === 'audio' || l.kind === 'video' || l.trackClip) throw new Error('следовать за объектом может надпись, картинка или фигура поверх видео')
  const at = opts.at ?? doc.time
  const video = opts.video ?? videoUnder(doc, l, at)
  if (!video) throw new Error('под слоем в этот момент нет видео: поставь бегунок туда, где объект виден')
  const here = sampleLayer({ ...l, follow: undefined }, at)
  const from = opts.from ?? l.inPoint ?? 0
  const to = opts.to ?? l.outPoint ?? doc.duration
  const { w, h } = layerSize(here)
  // кольцо и крестик сами показывают предмет: образец берётся изнутри них, а не квадрат в треть кадра
  // (иначе мелкий предмет рядом с крупным — птица у лица — уплывает на крупный)
  const inner = l.doodle && ['circle', 'cross', 'check', 'light'].includes(l.doodle.kind) ? Math.min(w, h) * Math.abs(here.scale || 1) * 0.75 : 0
  const res = await trackPoint(sampleLayer(video, at), here.x, here.y, at, from, to, onProgress, cancelled, inner)
  // слой целиком в кадре: у субтитров по слову ширина — самое длинное слово, то есть ширина строки
  const hw = ((l.kind === 'captions' ? l.width ?? w : w) * Math.abs(here.scale || 1)) / 2
  const hh = (h * Math.abs(here.scale || 1)) / 2
  const m = Math.min(doc.width, doc.height) * 0.04
  res.follow.keep = [m + hw, doc.width - m - hw, m + hh, doc.height - m - hh].map((v) => Math.round(v)) as [number, number, number, number]
  return { ...res, video }
}
