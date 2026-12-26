// «Обложка»: кадр под плейхедом + затемнение сверху + крупный заголовок (белая строка и жёлтая) — отдельной сценой,
// дальше «PNG» сохраняет картинку. Текст сверху: снизу обложку закрывает интерфейс TikTok.
import { bus } from './appBus'
import { getTrackClips } from './track'
import { mediaPath, mediaUrl } from '../../../shared/media'
import { speedOf, type Layer } from './document'
import { probeMedia } from './media'

export interface CoverText {
  title: string // первая строка, белая
  accent?: string // вторая, жёлтая
  sub?: string // мелкая надпись над заголовком («ИСТОРИЯ ЧЕРВЕЙ · ЧАСТЬ 2»)
}

const LOOK: (keyof Layer)[] = ['brightness', 'contrast', 'saturate', 'hue', 'curves']

export async function makeCover(text: CoverText, t = bus.getDocument().time): Promise<{ scene: string }> {
  const doc = bus.getDocument()
  const clip = [...getTrackClips(doc)].reverse().find((c) => c.kind === 'video' && t >= (c.inPoint ?? 0) && t < (c.outPoint ?? 0))
  if (!clip || !mediaPath(clip.src ?? '')) throw new Error('под плейхедом нет клипа с записью — поставь плейхед на нужный кадр')
  const source = (t - (clip.clipStart ?? clip.inPoint ?? 0)) * speedOf(clip) + (clip.trim ?? 0)
  const png = await window.novaStill?.grab(mediaPath(clip.src ?? '')!, source)
  if (!png) throw new Error('обложка делается только в приложении Nova')
  const { width: w, height: h } = doc
  const fs = Math.round(Math.min(w * 0.17, h * 0.16))
  const top = h * (h > w ? 0.15 : 0.22)
  const look = Object.fromEntries(LOOK.filter((k) => clip[k] !== undefined).map((k) => [k, clip[k]])) as Partial<Layer>
  // кадр закрывает всю обложку без полей, лишнее по краям обрезается
  const info = await probeMedia(mediaUrl(png), 'image')
  const sw = info.width || w
  const sh = info.height || h
  Object.assign(look, { x: w / 2, y: h / 2, scale: +Math.max(w / sw, h / sh).toFixed(5) })
  const line = (s: string, y: number, color: string, size: number, name: string): void =>
    bus.apply({
      type: 'layer.add',
      payload: {
        kind: 'text',
        name,
        text: s.toUpperCase(),
        color,
        fontFamily: 'Montserrat',
        fontWeight: 900,
        fontSize: size,
        wrap: Math.round(w * 0.92),
        align: 'center',
        strokeColor: '#000000',
        strokeWidth: Math.max(2, Math.round(size * 0.05)),
        shadowColor: 'rgba(0,0,0,0.85)',
        shadowBlur: Math.round(size * 0.35),
        shadowY: Math.round(size * 0.06),
        x: w / 2,
        y
      }
    })
  bus.beginTransaction()
  try {
    bus.apply({ type: 'scene.add', payload: { name: 'Обложка' } })
    bus.apply({ type: 'track.add', payload: { ...look, kind: 'image', name: 'Кадр обложки', src: mediaUrl(png), length: 1 } })
    bus.apply({
      type: 'layer.add',
      payload: {
        kind: 'solid',
        name: 'Затемнение',
        color: '#000000',
        width: w,
        height: Math.round(h * 0.6),
        x: w / 2,
        y: Math.round(h * 0.3),
        gradient: { from: 'rgba(0,0,0,0.82)', to: 'rgba(0,0,0,0)', angle: 90 }
      }
    })
    if (text.sub?.trim()) line(text.sub, top - fs * 0.95, '#ffffff', Math.round(fs * 0.3), 'Подпись')
    line(text.title || 'НАЗВАНИЕ', top, '#ffffff', fs, 'Заголовок')
    if (text.accent?.trim()) line(text.accent, top + fs * 1.02, '#ffc400', fs, 'Заголовок, жёлтый')
  } finally {
    bus.endTransaction()
  }
  return { scene: bus.getDocument().activeSceneId ?? '' }
}
