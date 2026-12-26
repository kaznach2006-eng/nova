// Кривая скорости клипа: пересчитанный файл готовит ffmpeg (preload/ramp.ts), слой переключается на него.
import { bus } from './appBus'
import { loadVideos, videoElement } from './video'
import { layerOut } from './scenes'
import { speedOf, type Layer } from './document'
import { mediaPath, mediaUrl } from '../../../shared/media'
import { RAMP_PRESETS, cleanRamp, type RampPoints } from '../../../shared/ramp'

export const canRamp = (l: Layer): boolean => !!l.ramp || (l.kind === 'video' && !l.reversed && !!mediaPath(l.src))

// Отрезок записи, который показывает клип сейчас (без кривой): с кривой — каким он был до неё
function spanOf(l: Layer, docDuration: number): [number, number] {
  const r = l.ramp
  const inP = l.inPoint ?? 0
  if (r) {
    const sp = r.speed ?? 1
    const a = r.trim + (inP - r.clipStart) * sp
    return [a, a + r.outLen * sp]
  }
  const a = (l.trim ?? 0) + (inP - (l.clipStart ?? 0)) * speedOf(l)
  return [a, a + (layerOut(l, docDuration) - inP) * speedOf(l)]
}

// preset — id из RAMP_PRESETS, points — своя кривая; null — снять кривую
export async function setRamp(id: string, want: { preset?: string; points?: unknown } | null, onProgress?: (part: number) => void): Promise<void> {
  const find = (): Layer | undefined => bus.getDocument().layers.find((l) => l.id === id)
  const l = find()
  if (!l) throw new Error(`нет слоя ${id}`)
  if (!want) return l.ramp ? bus.dispatch({ type: 'layer.ramp', payload: { id } }) : undefined
  if (l.reversed) throw new Error('у клипа задом наперёд кривой скорости нет: сначала верни обычное направление')
  if (!canRamp(l)) throw new Error('кривая скорости — для видео из файла на диске')
  if (!window.novaRamp) throw new Error('это работает только в приложении Nova')
  const preset = want.preset ? RAMP_PRESETS.find((p) => p.id === want.preset) : undefined
  if (want.preset && !preset) throw new Error('preset: ' + RAMP_PRESETS.map((p) => p.id).join(', '))
  const points: RampPoints = preset ? preset.points : cleanRamp(want.points)
  const original = l.ramp?.src ?? l.src
  const path = mediaPath(original)
  if (!path) throw new Error('файл клипа не найден на диске')
  await loadVideos(bus.getDocument(), { ids: [l.id] })
  const el = videoElement(l.id)
  const [a, b] = spanOf(l, bus.getDocument().duration)
  const length = l.ramp?.length ?? l.vduration ?? (el && Number.isFinite(el.duration) ? el.duration : 0)
  const from = Math.max(0, a)
  const to = length ? Math.min(length, b) : b
  if (!(to - from > 0.05)) throw new Error('клип слишком короткий')
  // размер кадра — исходной записи: у слоя с кривой элемент показывает уже пересчитанный файл того же размера
  const width = el?.videoWidth ?? 0
  const height = el?.videoHeight ?? 0
  if (!width || !height) throw new Error('видео ещё не загрузилось, попробуй через секунду')
  const made = await window.novaRamp.make({ path, from, to, width, height, points }, onProgress)
  const now = find()
  if (!now || (now.ramp?.src ?? now.src) !== original) return // пока считалось, слой убрали или сменили
  bus.dispatch({ type: 'layer.ramp', payload: { id, file: { src: mediaUrl(made.path), length: made.duration, from, to, points, preset: preset?.id } } })
}
