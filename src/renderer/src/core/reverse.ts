// Пустить клип задом наперёд и обратно. Перевёрнутый файл готовит ffmpeg (preload/reverse.ts), слой переключается на него.
import { bus } from './appBus'
import { loadVideos, videoElement } from './video'
import { layerOut } from './scenes'
import { speedOf, type Layer } from './document'
import { mediaPath, mediaUrl } from '../../../shared/media'

const WHOLE = 90 // файл до полутора минут переворачиваем целиком: клип потом можно подрезать и растянуть
const SPARE = 5 // у длинного берём кусок клипа и столько секунд запаса с краёв

export const canReverse = (l: Layer): boolean => !!l.reversed || (!l.ramp && (l.kind === 'video' || l.kind === 'audio') && !!mediaPath(l.src))

export async function setReversed(id: string, on: boolean, onProgress?: (part: number) => void): Promise<void> {
  const find = (): Layer | undefined => bus.getDocument().layers.find((l) => l.id === id)
  const l = find()
  if (!l) throw new Error(`нет слоя ${id}`)
  if (!!l.reversed === on) return
  if (!on) return bus.dispatch({ type: 'layer.reverse', payload: { id } })
  if (l.ramp) throw new Error('у клипа кривая скорости: сначала сними её, потом переворачивай')
  const path = mediaPath(l.src)
  if (!canReverse(l) || !path) throw new Error('задом наперёд идут видео и звук из файлов на диске')
  if (!window.novaReverse) throw new Error('это работает только в приложении Nova')
  await loadVideos(bus.getDocument(), { ids: [l.id] })
  const el = videoElement(l.id)
  const length = el && Number.isFinite(el.duration) ? el.duration : l.vduration
  if (!length) throw new Error('файл не читается')
  const a = (l.trim ?? 0) + ((l.inPoint ?? 0) - (l.clipStart ?? 0)) * speedOf(l)
  const b = a + (layerOut(l, bus.getDocument().duration) - (l.inPoint ?? 0)) * speedOf(l)
  const [from, to] = length <= WHOLE ? [0, length] : [Math.max(0, a - SPARE), Math.min(length, b + SPARE)]
  const picture = l.kind === 'video' && el ? { width: el.videoWidth, height: el.videoHeight } : { width: 0, height: 0 }
  const made = await window.novaReverse.make({ path, from, to, ...picture }, onProgress)
  const now = find()
  if (!now || now.src !== l.src || now.reversed) return // пока файл готовился, слой убрали или сменили
  bus.dispatch({ type: 'layer.reverse', payload: { id, file: { src: mediaUrl(made.path), length: made.duration, from, to } } })
}
