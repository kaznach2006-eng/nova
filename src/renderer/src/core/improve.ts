// «Улучшить видео»: стабилизация и шумоподавление. Файл готовит ffmpeg (preload/enhance.ts), клип переключается на него.
import { bus } from './appBus'
import { loadVideos, videoElement } from './video'
import { layerOut } from './scenes'
import { speedOf, type Layer } from './document'
import { mediaPath, mediaUrl } from '../../../shared/media'

const WHOLE = 90 // запись до полутора минут улучшаем целиком: клип потом можно подрезать
const SPARE = 5 // у длинной — кусок клипа и запас с краёв

export const canImprove = (l: Layer): boolean => !!l.improved || (l.kind === 'video' && !l.ramp && !l.reversed && !!mediaPath(l.src))

export async function improveClip(id: string, opts: { stab: boolean; denoise: boolean } | null, onProgress?: (part: number) => void): Promise<void> {
  const find = (): Layer | undefined => bus.getDocument().layers.find((l) => l.id === id)
  let l = find()
  if (!l) throw new Error(`нет слоя ${id}`)
  if (!opts || (!opts.stab && !opts.denoise)) {
    if (l.improved) bus.dispatch({ type: 'layer.improve', payload: { id } })
    return
  }
  if (l.ramp || l.reversed) throw new Error('у клипа кривая скорости или задний ход: сначала сними их')
  if (l.kind !== 'video' || !mediaPath(l.src)) throw new Error('улучшаются видео из файлов на диске')
  if (!window.novaEnhance) throw new Error('это работает только в приложении Nova')
  // считаем от исходной записи, а не от прошлого улучшения
  const orig = l.improved ? { src: l.improved.src, length: l.improved.length, trim: (l.trim ?? 0) + l.improved.from } : { src: l.src as string, length: l.vduration, trim: l.trim ?? 0 }
  await loadVideos(bus.getDocument(), { ids: [l.id] })
  l = find()!
  const el = videoElement(l.id)
  const length = l.improved ? orig.length : el && Number.isFinite(el.duration) ? el.duration : l.vduration
  if (!length) throw new Error('файл не читается')
  const w = l.improved ? 0 : el?.videoWidth ?? 0
  const h = l.improved ? 0 : el?.videoHeight ?? 0
  const size = w && h ? { width: w, height: h } : await sizeOf(orig.src)
  const a = orig.trim + ((l.inPoint ?? 0) - (l.clipStart ?? 0)) * speedOf(l)
  const b = a + (layerOut(l, bus.getDocument().duration) - (l.inPoint ?? 0)) * speedOf(l)
  const [from, to] = length <= WHOLE ? [0, length] : [Math.max(0, a - SPARE), Math.min(length, b + SPARE)]
  const made = await window.novaEnhance.make({ path: mediaPath(orig.src)!, from, to, ...size, ...opts }, onProgress)
  const now = find()
  if (!now || (now.improved?.src ?? now.src) !== orig.src) return // слой убрали или сменили, пока файл готовился
  bus.beginTransaction()
  try {
    if (now.improved) bus.apply({ type: 'layer.improve', payload: { id } })
    bus.apply({ type: 'layer.improve', payload: { id, file: { src: mediaUrl(made.path), length: made.duration, from, to, ...opts } } })
  } finally {
    bus.endTransaction()
  }
}

function sizeOf(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight })
    v.onerror = () => reject(new Error('файл не читается'))
    v.src = src
  })
}
