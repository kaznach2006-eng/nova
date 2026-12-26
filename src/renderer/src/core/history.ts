// Названия шагов для «Истории действий»: что изменилось, понятными словами, и с каким слоем.
import type { Command } from './commands'
import type { NovaDocument } from './document'

const NAMES: Record<string, string> = {
  'air.add': 'Частицы',
  'audio.detach': 'Звук отделён',
  'captions.cue': 'Реплика',
  'captions.speakers': 'Голоса',
  'captions.who': 'Кто говорит',
  'captions.set': 'Субтитры',
  'clip.speed': 'Скорость',
  'doc.duration': 'Длина ролика',
  'doc.load': 'Открыт проект',
  'doc.look': 'Отделка кадра',
  'doc.new': 'Новый проект',
  'doc.resize': 'Размер кадра',
  'doodle.add': 'Пометка от руки',
  'layer.add': 'Добавлен',
  'layer.air': 'Частицы',
  'layer.audio': 'Звук',
  'layer.beats': 'Под бит',
  'layer.blend': 'Наложение',
  'layer.bundle': 'Связка',
  'layer.censor': 'Скрыть',
  'layer.clip': 'Время слоя',
  'layer.copy': 'Копия',
  'layer.crop': 'Обрезка',
  'layer.curves': 'Цветокор',
  'layer.cut': 'Вырезан',
  'layer.doodle': 'Пометка',
  'layer.effect': 'Эффекты',
  'layer.fit': 'Положение в кадре',
  'layer.flip': 'Отражение',
  'layer.focus': 'Акцент',
  'layer.follow': 'Слежение',
  'layer.front': 'Персонаж впереди',
  'layer.gradient': 'Градиент',
  'layer.improve': 'Улучшить видео',
  'layer.key': 'Хромакей',
  'layer.lut': 'LUT',
  'layer.mask': 'Маска',
  'layer.matte': 'Видно сквозь нижний',
  'layer.motion': 'Объём и движение',
  'layer.move': 'Сдвиг по времени',
  'layer.parent': 'Привязка',
  'layer.paste': 'Вставка',
  'layer.preset': 'Анимация',
  'layer.ramp': 'Кривая скорости',
  'layer.remove': 'Удалён',
  'layer.rename': 'Новое имя',
  'layer.reorder': 'Порядок слоёв',
  'layer.reverse': 'Задом наперёд',
  'layer.shape': 'Фигура',
  'layer.stage': '3D-сцена',
  'layer.subject': 'Персонаж',
  'layer.timing': 'Появление',
  'layer.title': 'Титр',
  'layer.transform': 'Положение',
  'layer.unbundle': 'Связка распущена',
  'layer.visible': 'Видимость',
  'layer.voicefx': 'Эффект голоса',
  'layer.zoom': 'Наезд',
  'layer.spot': 'Наезд в место',
  'mark.add': 'Метка',
  'mark.clear': 'Метки убраны',
  'mark.edit': 'Метка',
  'mark.remove': 'Метка удалена',
  'media.relink': 'Файлы найдены',
  'layer.replace': 'Запись заменена',
  'scene.add': 'Новая сцена',
  'scene.build': 'Сцена собрана',
  'scene.remove': 'Сцена удалена',
  'scene.rename': 'Сцена переименована',
  'scene.switch': 'Другая сцена',
  'track.add': 'Клип в монтаж',
  'track.beat': 'Склейки под бит',
  'track.remove': 'Клип убран',
  'track.reorder': 'Порядок клипов',
  'track.split': 'Разрез',
  'track.trim': 'Подрезка'
}

const GROUPS: Record<string, string> = {
  key: 'Ключевые точки',
  layer: 'Слой',
  track: 'Монтаж',
  scene: 'Сцены',
  mark: 'Метки',
  doc: 'Проект',
  captions: 'Субтитры'
}

const KINDS: Record<string, string> = {
  text: 'текст',
  image: 'фото',
  video: 'видео',
  audio: 'звук',
  solid: 'фигура',
  scene: 'сцена',
  null: 'связка'
}

// Подпись шага: «Обрезка · count.mp4», «Добавлен · Титр»
export function describe(cmd: Command, doc: NovaDocument): string {
  const base = NAMES[cmd.type] ?? GROUPS[cmd.type.split('.')[0]] ?? 'Изменение'
  const p = cmd.payload as { id?: unknown; name?: unknown; kind?: unknown } | undefined
  let who = ''
  if (cmd.type === 'layer.add') who = typeof p?.name === 'string' && p.name ? p.name : KINDS[String(p?.kind)] ?? ''
  else if (typeof p?.id === 'string') who = doc.layers.find((l) => l.id === p.id)?.name ?? ''
  if (who.length > 28) who = who.slice(0, 27) + '…'
  return who ? `${base} · ${who}` : base
}
