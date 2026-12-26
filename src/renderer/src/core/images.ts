// Подгрузка картинок для image-слоёв (ленивая, с кэшем по src). Рендер зовётся после резолва промиса.
import { NovaDocument, Layer } from './document'
import { getScene, MAX_SCENE_DEPTH } from './scenes'
import { fontsReady } from './fonts'
import { loadShots } from './stage'

const cache = new Map<string, HTMLImageElement>()

// image-слои и титры с кадрами: активная сцена и всё вложенное в неё
function collectImages(doc: NovaDocument, layers: Layer[], out: Layer[], depth = 0): void {
  for (const l of layers) {
    if (l.kind === 'image' || l.stage?.shots) out.push(l)
    else if (l.kind === 'scene' && depth < MAX_SCENE_DEPTH) {
      const s = getScene(doc, l.sceneId)
      if (s) collectImages(doc, s.layers, out, depth + 1)
    }
  }
}

// Всё, без чего кадр рисовать рано: картинки и шрифты титров
export function loadImages(doc: NovaDocument): Promise<void> {
  const tasks: Promise<void>[] = []
  const images: Layer[] = []
  collectImages(doc, doc.layers, images)
  for (const layer of images) {
    if (!layer.src || layer._img) continue
    const cached = cache.get(layer.src)
    if (cached) {
      layer._img = cached
      continue
    }
    tasks.push(
      new Promise<void>((resolve) => {
        const img = new Image()
        img.crossOrigin = 'anonymous' // файл с диска идёт по своему протоколу, без этого холст не экспортируется
        img.onload = () => {
          cache.set(layer.src as string, img)
          layer._img = img
          resolve()
        }
        img.onerror = () => resolve()
        img.src = layer.src as string
      })
    )
  }
  return Promise.all([...tasks, ...loadShots(images), fontsReady]).then(() => undefined)
}
