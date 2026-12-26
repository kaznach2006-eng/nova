// Файлы с компьютера → содержимое проекта. Один путь для кнопок, перетаскивания мышью и нескольких
// файлов сразу: сначала всё читаем, потом добавляем одной записью в истории отмены.
import { bus } from './appBus'
import { probeMedia, fitScale, type MediaInfo } from './media'
import { peaksOf } from './waveform'
import { MEDIA_TYPES, extOf } from '../../../shared/media'

export type MediaKind = 'video' | 'image' | 'audio'

export interface Item {
  kind: MediaKind
  src: string
  name: string
  info: MediaInfo
}

const EXT: Record<MediaKind, string[]> = {
  video: ['mp4', 'webm', 'mov', 'mkv', 'm4v'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus']
}

export const ACCEPT: Record<MediaKind, string> = { video: 'video/*,.mkv', image: 'image/*', audio: 'audio/*' }

export function mediaKind(file: { name: string; type: string }): MediaKind | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  for (const k of Object.keys(EXT) as MediaKind[]) if (file.type.startsWith(k + '/') || EXT[k].includes(ext)) return k
  return null
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error ?? new Error('не читается'))
    r.readAsDataURL(file)
  })
}

export async function readItem(file: File): Promise<Item | null> {
  const kind = mediaKind(file)
  if (!kind) return null
  // файл с диска остаётся на диске: в проекте только ссылка, размер не важен
  const link = MEDIA_TYPES[extOf(file.name)] ? window.novaFiles?.link(file) : null
  // иначе — внутрь проекта. Без типа (бывает у .mkv) Chromium не берётся открывать файл; сам формат он определит по содержимому
  const typed = file.type ? file : new File([file], file.name, { type: { video: 'video/mp4', image: 'image/png', audio: 'audio/mpeg' }[kind] })
  const src = link ?? (await readDataUrl(typed))
  const info = await probeMedia(src, kind)
  if (kind !== 'audio' && !info.width) return null // файл есть, а картинки в нём нет
  if (kind === 'audio' && !info.duration) info.duration = (await peaksOf(src))?.duration ?? 0
  if (kind === 'audio' && !info.duration) return null
  return { kind, src, name: file.name, info }
}

// Куда ставить: track — в конец монтажа, over — слоем поверх от секунды t. Звук всегда идёт своей
// дорожкой от секунды t. Возвращает id добавленных слоёв и имена файлов, которые не открылись.
export async function importFiles(
  files: File[],
  where: 'track' | 'over',
  t = bus.getDocument().time
): Promise<{ ids: string[]; failed: string[] }> {
  const items: Item[] = []
  const failed: string[] = []
  for (const f of files) {
    const item = await readItem(f).catch(() => null)
    if (item) items.push(item)
    else failed.push(f.name)
  }
  const before = new Set(bus.getDocument().layers.map((l) => l.id))
  // звук последним: когда рядом есть картинка, длину ролика задаёт она
  items.sort((a, b) => Number(a.kind === 'audio') - Number(b.kind === 'audio'))
  bus.beginTransaction()
  for (const it of items) place(it, where, t)
  bus.endTransaction()
  const ids = bus.getDocument().layers.filter((l) => !before.has(l.id)).map((l) => l.id)
  return { ids, failed }
}

function place({ kind, src, name, info }: Item, where: 'track' | 'over', t: number): void {
  if (kind === 'audio') {
    bus.apply({ type: 'audio.add', payload: { src, name, length: info.duration, t } })
    return
  }
  const doc = bus.getDocument()
  if (where === 'track') {
    bus.apply({
      type: 'track.add',
      payload: { kind, src, name, length: info.duration ? +info.duration.toFixed(2) : 3, scale: fitScale(doc, info) }
    })
    return
  }
  const span = overlaySpan(t, kind === 'video' ? info.duration : 0)
  if (span.outPoint && span.outPoint > doc.duration) {
    bus.apply({ type: 'doc.duration', payload: { duration: span.outPoint } })
  }
  bus.apply({
    type: 'layer.add',
    payload: {
      kind,
      src,
      name,
      x: doc.width / 2,
      y: doc.height / 2,
      scale: Math.min(1, fitScale(doc, info)), // большое фото вписываем, маленькое не растягиваем
      ...(kind === 'video' ? { clipStart: t } : {}),
      ...span
    }
  })
}

const OVERLAY_SEC = 3

// Время нового слоя поверх монтажа. Пока монтажа нет, картинка и текст видны весь ролик.
export function overlaySpan(t: number, length = 0): { inPoint?: number; outPoint?: number } {
  const doc = bus.getDocument()
  const montage = doc.layers.some((l) => l.trackClip)
  if (length) {
    // видео поверх монтажа не удлиняет ролик, если места до конца хватает
    const end = montage && doc.duration - t >= 1 ? Math.min(doc.duration, t + length) : t + length
    return { inPoint: t, outPoint: +end.toFixed(3) }
  }
  if (!montage) return {}
  const inPoint = +Math.max(0, Math.min(t, doc.duration - 1)).toFixed(3)
  return { inPoint, outPoint: +Math.min(doc.duration, inPoint + OVERLAY_SEC).toFixed(3) }
}
