// «Стоп-кадр» (как в CapCut): кадр клипа под плейхедом застывает на несколько секунд прямо в монтаже.
// Клип режется под плейхедом, между половинами встаёт картинка этого кадра с тем же положением, размером и цветом.
import { bus } from './appBus'
import { getTrackClips, MIN_CLIP } from './track'
import { mediaPath, mediaUrl } from '../../../shared/media'
import { speedOf, type Layer } from './document'

// у картинки нет времени: всё, что связано с записью и временем, не переносим
const TIMED: (keyof Layer)[] = [
  'id', 'src', '_img', '_video', '_h', '_trail', '_shot', 'clipStart', 'trim', 'speed', 'reversed', 'ramp', 'subject', 'front',
  'vduration', 'volume', 'duck', 'beats', 'audioTrack', 'muted', 'transition', 'inPoint', 'outPoint', 'fadeIn', 'fadeOut', 'keys'
]

export const canFreeze = (l: Layer | undefined): boolean => !!l && l.kind === 'video' && !!l.trackClip && !!mediaPath(l.src ?? '')

export async function freezeFrame(o: { id?: string; t?: number; length?: number } = {}): Promise<{ id: string; at: number; length: number }> {
  const doc = bus.getDocument()
  const t = o.t ?? doc.time ?? 0
  const clips = getTrackClips(doc)
  const clip = o.id ? clips.find((c) => c.id === o.id) : [...clips].reverse().find((c) => t >= (c.inPoint ?? 0) && t < (c.outPoint ?? 0))
  if (!clip) throw new Error(o.id ? `нет клипа монтажа ${o.id}` : 'под плейхедом нет клипа монтажа')
  if (!canFreeze(clip)) throw new Error('стоп-кадр делается из клипа с записью')
  const inP = clip.inPoint ?? 0
  const outP = clip.outPoint ?? inP
  const at = Math.min(Math.max(t, inP), outP - 1 / 120)
  const length = Math.max(MIN_CLIP, Math.min(30, o.length ?? 2))
  const source = (at - (clip.clipStart ?? inP)) * speedOf(clip) + (clip.trim ?? 0)
  const png = await window.novaStill?.grab(mediaPath(clip.src ?? '')!, source)
  if (!png) throw new Error('стоп-кадр работает только в приложении Nova')

  const look: Partial<Layer> = { ...clip }
  for (const k of TIMED) delete look[k]
  bus.beginTransaction()
  try {
    let after = clip.id
    let before: string | undefined
    if (at - inP < MIN_CLIP) {
      before = clip.id // в самом начале клипа — стоп-кадр перед ним
      after = ''
    } else if (outP - at >= MIN_CLIP) {
      bus.apply({ type: 'track.split', payload: { id: clip.id, t: at } })
    }
    bus.apply({
      type: 'track.add',
      payload: { ...look, kind: 'image', name: `Стоп-кадр · ${clip.name ?? 'клип'}`, src: mediaUrl(png), length, after: after || undefined, before }
    })
  } finally {
    bus.endTransaction()
  }
  const added = bus.getDocument().layers.filter((l) => l.trackClip && l.kind === 'image' && l.src === mediaUrl(png)).pop()
  return { id: added?.id ?? '', at: +((added?.inPoint ?? at)).toFixed(3), length }
}
