// «Чистый голос» и «Выровнять громкость» для звука и клипов с записью
import { bus } from './appBus'
import { mediaPath, mediaUrl } from '../../../shared/media'
import { speedOf, type Layer } from './document'
import { layerOut } from './scenes'

export const TARGET_LUFS = -16 // громкость речи в роликах TikTok и YouTube

const layerOf = (id: string): Layer => {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l) throw new Error(`нет слоя ${id}`)
  return l
}

export const canClean = (l: Layer | undefined): boolean => !!l && l.kind === 'audio' && !!mediaPath((l.clean?.src ?? l.src) || '')
export const canLevel = (l: Layer | undefined): boolean =>
  !!l && (l.kind === 'audio' || l.kind === 'video') && !l.ramp && !!mediaPath(l.src ?? '')

// on: true — поставить очищенный файл, false — вернуть исходный звук
export async function setClean(id: string, on: boolean): Promise<void> {
  const l = layerOf(id)
  if (!canClean(l)) throw new Error('«Чистый голос» — для звукового слоя с файлом (у клипа с записью сначала «Отделить звук»)')
  if (!on) return bus.dispatch({ type: 'layer.clean', payload: { id } })
  if (l.clean) return
  const path = mediaPath(l.src ?? '')!
  const out = await window.novaVoice?.clean(path, l.audioTrack ?? 0)
  if (!out) throw new Error('«Чистый голос» работает только в приложении Nova')
  bus.dispatch({ type: 'layer.clean', payload: { id, src: mediaUrl(out) } })
}

// Громкость клипа — к −16 LUFS (ползунок громкости, без нового файла). Громче 200% Nova не делает
export async function levelVolume(id: string, target = TARGET_LUFS): Promise<{ lufs: number; volume: number; capped: boolean }> {
  const l = layerOf(id)
  if (!canLevel(l)) throw new Error('громкость выравнивается у звука или клипа с записью')
  const doc = bus.getDocument()
  const inP = l.inPoint ?? 0
  const sp = speedOf(l)
  const from = (l.trim ?? 0) + (inP - (l.clipStart ?? inP)) * sp
  const to = from + (layerOut(l, doc.duration) - inP) * sp
  const lufs = await window.novaVoice?.loudness(mediaPath(l.src ?? '')!, l.audioTrack ?? 0, from, to)
  if (lufs === undefined) throw new Error('выравнивание работает только в приложении Nova')
  if (lufs === null) throw new Error('в этом куске тишина')
  const want = Math.pow(10, (target - lufs) / 20)
  const volume = +Math.min(2, Math.max(0.05, want)).toFixed(2)
  bus.dispatch({ type: 'layer.audio', payload: { id, volume, muted: false } })
  return { lufs: +lufs.toFixed(1), volume, capped: want > 2 }
}
