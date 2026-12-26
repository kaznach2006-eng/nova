// «Заменить запись»: клип берёт другой файл. Место на дорожке, подрезка, цвет, эффекты и ключи остаются,
// кадр другого размера вписывается так же, как был вписан старый.
import { bus } from './appBus'
import { probeMedia } from './media'
import { readItem } from './importMedia'
import { baseName } from '../../../shared/media'

export async function replaceSource(id: string, src: string, name?: string, fromStart = false): Promise<void> {
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (!l || !['video', 'image', 'audio'].includes(l.kind)) throw new Error('заменить можно только видео, фото или звук')
  const kind = l.kind as 'video' | 'image' | 'audio'
  const info = await probeMedia(src, kind)
  if (kind !== 'audio' && !info.width) throw new Error('в файле нет картинки')
  if (kind !== 'image' && !info.duration) throw new Error('не удалось узнать длину файла')
  const old = l.src ? await probeMedia(l.src, kind).catch(() => null) : null
  bus.dispatch({
    type: 'layer.replace',
    payload: {
      id,
      src,
      name,
      vduration: kind === 'image' ? undefined : info.duration,
      size: info.width && info.height ? [info.width, info.height] : undefined,
      was: old?.width && old.height ? [old.width, old.height] : undefined,
      fromStart
    }
  })
}

export async function replaceWithFile(id: string, file: File, fromStart = false): Promise<void> {
  const item = await readItem(file)
  if (!item) throw new Error('файл не открылся')
  const l = bus.getDocument().layers.find((x) => x.id === id)
  if (l && item.kind !== l.kind) throw new Error('нужен файл того же вида: ' + kindName(l.kind))
  // имя слоя меняется, только если это было имя старого файла
  const keepName = l?.name && l.src && l.name !== baseName(decodeURIComponent(l.src))
  await replaceSource(id, item.src, keepName ? undefined : file.name, fromStart)
}

const kindName = (k: string): string => ({ video: 'видео', image: 'фото', audio: 'звук' })[k] ?? k
