// Объёмная сцена: запуск рендера и его состояние. Живёт отдельно от окна — считается, пока человек монтирует дальше.
import { useSyncExternalStore } from 'react'
import { canCut, cutObject, pickObject, targetOf } from './cutout'
import { cutState } from './cutPick'
import { sourceAt } from './front'
import type { Layer, NovaDocument } from './document'
import { speedOf } from './document'
import { bus } from './appBus'
import { fitScale, probeMedia } from './media'
import { getTrackClips } from './track'
import { mediaUrl } from '../../../shared/media'
import type { Scene3dProgress as BlenderProgress } from '../../../preload/scene3d'

export type Scene3dProgress = Omit<BlenderProgress, 'stage'> & { stage: BlenderProgress['stage'] | 'cut' }

export interface SceneText {
  label: string
  hint: string // пример в пустом поле; если preset — он и пойдёт в сцену
  max: number
  preset?: boolean
}
export interface Scene3dInfo {
  id: string
  name: string
  about: string
  texts: SceneText[] // подписи сцены по порядку: номер поля — номер строки в lines
  lengths: number[] // какие длины предлагать
  usual: number
  person?: boolean // главный в кадре — персонаж, вырезанный из записи пользователя; длина — как у записи
  rev?: number
}

const LINE_MAX = 60
export const READ_SEC = 12
export const SCENES_3D: Scene3dInfo[] = [
  {
    id: 'city',
    name: 'Ночной город',
    about: 'Камера пикирует между башнями, летит над зимним проспектом и выходит на площадь к объёмной надписи. Фразы плывут перед камерой по пути.',
    texts: [
      { label: 'Первая фраза', hint: 'Все события вымышлены', max: LINE_MAX },
      { label: 'Вторая фраза', hint: 'Всё началось в эту ночь', max: LINE_MAX }
    ],
    lengths: [5, 6, 8, 10, 12, 14, 16],
    usual: 8
  },
  {
    id: 'vagos',
    name: 'Банда',
    about: 'Шесть планов со склейками: дисклеймер над городом, твой персонаж ведёт банду на камеру, форт, цеха, дилеры и площадь с надписью.',
    texts: [
      { label: 'Дисклеймер', hint: 'Все события вымышлены. Это игра', max: LINE_MAX, preset: true },
      { label: 'Завязка', hint: 'Я встал на лидерку', max: 26, preset: true },
      { label: 'Вывеска банды', hint: 'VAGOS', max: 10, preset: true },
      { label: 'Третий план', hint: 'Форт Занкудо', max: 18, preset: true },
      { label: 'Четвёртый план', hint: 'Цеха', max: 10, preset: true },
      { label: 'Пятый план', hint: 'Дилеры', max: 10, preset: true },
      { label: 'Надпись на маске', hint: 'AGNES', max: 8, preset: true }
    ],
    lengths: [15, 17, 20],
    usual: 17
  },
  {
    id: 'street',
    name: 'Двор на Ранчо',
    about: 'Камера подлетает к твоему персонажу во дворе из игры, сумерки, лужи, свет в окнах, за спиной загорается неоновая вывеска. Персонажа Nova вырежет из записи сама: снимай его в полный рост, со ступнями в кадре, камера стоит на месте. Питомец на плече сам не вырежется: сначала выбери клипу фон «Без фона» и щёлкни по питомцу на холсте.',
    texts: [],
    lengths: [2, 20],
    usual: 5,
    person: true,
    rev: 2
  }
]
export const FONTS_3D = [
  { id: 'heavy', name: 'Широкий' },
  { id: 'modern', name: 'Плотный' },
  { id: 'narrow', name: 'Узкий' }
] as const

export interface Scene3dAsk {
  scene: string
  title: string
  lines: string[] // подписи по порядку полей сцены (Scene3dInfo.texts), пустые можно
  font: (typeof FONTS_3D)[number]['id']
  seconds: number
  draft: boolean // проба: вполовину меньше, 30 кадров в секунду
  insert: 'start' | 'end'
  person?: string // клип с записью персонажа (сцены с person)
}

export interface Scene3dState {
  progress: Scene3dProgress | null // null — ничего не считается
  error: string | null
  ready: string | null // id последнего готового клипа
}

let state: Scene3dState = { progress: null, error: null, ready: null }
const subs = new Set<() => void>()
const put = (s: Partial<Scene3dState>): void => {
  state = { ...state, ...s }
  subs.forEach((f) => f())
}
export const scene3dState = (): Scene3dState => state
export const useScene3d = (): Scene3dState =>
  useSyncExternalStore((f) => {
    subs.add(f)
    return () => subs.delete(f)
  }, scene3dState)

let stopped = false // остановили, пока вырезался персонаж
export function cancelScene3d(): void {
  if (state.progress?.stage === 'cut') {
    stopped = true
    window.novaCutout?.cancel()
  } else window.novaScene3d?.cancel()
}

// Клипы, из которых можно взять персонажа
export const personClips = (doc: NovaDocument): Layer[] => doc.layers.filter((l) => canCut(l) && l.visible !== false && !l.reversed)
const lengthOf = (l: Layer, doc: NovaDocument): number => (l.outPoint ?? doc.duration) - (l.inPoint ?? 0)

export const leastSeconds = (scene: Scene3dInfo, lines: string[]): number =>
  Math.max(scene.lengths[0], scene.texts.some((t, i) => !t.preset && lines[i]?.trim()) ? READ_SEC : 0)

export async function makeScene3d(ask: Scene3dAsk): Promise<string | null> {
  if (!window.novaScene3d) throw new Error('это работает только в приложении Nova')
  if (!window.novaScene3d.ready()) throw new Error('Blender не найден')
  if (state.progress) throw new Error('3D-сцена уже считается, дождись её')
  if (SCENES_3D.find((s) => s.id === ask.scene)?.person) return withPerson(ask)
  const title = titleOf(ask)
  if (!title) throw new Error('нужна надпись')
  const scene = SCENES_3D.find((s) => s.id === ask.scene)
  if (!scene) throw new Error(`нет сцены ${ask.scene}`)
  const lines = ask.lines.map((s) => s.trim())
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  if (lines.length > scene.texts.length) throw new Error(`у этой сцены подписей не больше ${scene.texts.length}`)
  const long = lines.findIndex((s, i) => s.length > scene.texts[i].max)
  if (long >= 0) throw new Error(`«${scene.texts[long].label}» — до ${scene.texts[long].max} знаков`)
  // короче фразы просто не успеть прочитать
  const [least, most] = [leastSeconds(scene, lines), scene.lengths[scene.lengths.length - 1]]
  if (!(ask.seconds >= least && ask.seconds <= most)) throw new Error(`длина от ${least} до ${most} секунд`)
  put({ progress: { stage: 'build', done: 0, total: 1 }, error: null, ready: null })
  try {
    const made = await shoot(ask, { title, lines, seconds: ask.seconds })
    if (!made) {
      put({ progress: null })
      return null
    }
    const src = mediaUrl(made.path)
    const info = await probeMedia(src, 'video')
    const before = new Set(bus.getDocument().layers.map((l) => l.id))
    bus.beginTransaction()
    bus.apply({ type: 'track.add', payload: { kind: 'video', src, name: `3D: ${title}`, length: info.duration || ask.seconds, scale: fitScale(bus.getDocument(), info) } })
    const id = bus.getDocument().layers.find((l) => !before.has(l.id))?.id
    if (ask.insert === 'start' && id)
      for (let i = getTrackClips(bus.getDocument()).length; i > 1; i--) bus.apply({ type: 'track.reorder', payload: { id, dir: 'left' } })
    bus.endTransaction()
    put({ progress: null, ready: id ?? null })
    return id ?? null
  } catch (e) {
    put({ progress: null, error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}

export function leftText(sec: number): string {
  if (sec < 90) return 'меньше двух минут'
  const m = Math.round(sec / 60)
  return m < 60 ? `около ${m} мин` : `около ${Math.floor(m / 60)} ч ${m % 60} мин`
}

export function stageText(p: Scene3dProgress): string {
  if (p.stage === 'cut') return `Вырезаю персонажа, ${Math.round((p.done / p.total) * 100)}%`
  if (p.stage === 'build') return 'Собираю сцену…'
  if (p.stage === 'wait') return `Жду, пока закроешь игру. Готово ${p.done} из ${p.total}`
  if (p.stage === 'encode') return 'Собираю ролик…'
  return `Кадр ${p.done} из ${p.total}${p.left !== undefined && p.done > 2 ? `, осталось ${leftText(p.left)}` : ''}`
}

function titleOf(ask: Scene3dAsk): string {
  const title = ask.title.trim()
  if (title.length > 14 || title.includes('\n')) throw new Error('надпись в одну строку, до 14 знаков')
  return title
}

// Кадры сцены в размере проекта; проба вполовину меньше
function shoot(ask: Scene3dAsk, o: { title: string; lines: string[]; seconds: number; rev?: number }): ReturnType<NonNullable<typeof window.novaScene3d>['render']> {
  const { width, height } = bus.getDocument()
  // больше 1920 по длинной стороне не считаем: время растёт вчетверо, а на телефоне разницы нет
  const k = Math.min(1, 1920 / Math.max(width, height)) * (ask.draft ? 0.5 : 1)
  const even = (v: number): number => Math.round((v * k) / 2) * 2
  const samples = ask.scene === 'street' ? (ask.draft ? 16 : 32) : ask.draft ? 24 : 64
  return window.novaScene3d!.render({ scene: ask.scene, title: o.title, lines: o.lines, font: ask.font, seconds: o.seconds, width: even(width), height: even(height), fps: ask.draft ? 30 : 60, samples, rev: o.rev }, (progress) => put({ progress }))
}

// Персонаж из записи в объёмном дворе: вырезать, посчитать пролёт, поставить на отмеченное место.
// Всё складывается в сцену, и она встаёт клипом туда, где была запись.
async function withPerson(ask: Scene3dAsk): Promise<string | null> {
  const scene = SCENES_3D.find((s) => s.id === ask.scene)!
  const doc = bus.getDocument()
  const l = doc.layers.find((x) => x.id === ask.person)
  if (!l || !canCut(l)) throw new Error('выбери клип с записью персонажа')
  if (l.reversed) throw new Error('клип идёт задом наперёд: верни ему обычный ход')
  if (cutState()?.part != null) throw new Error('сейчас вырезается другой объект')
  const title = titleOf(ask) // вывеска за спиной, пустая — без вывески
  const [least, most] = scene.lengths
  if (lengthOf(l, doc) < least - 0.01) throw new Error(`запись короче ${least} секунд`)
  const seconds = +Math.min(most, lengthOf(l, doc)).toFixed(2)
  stopped = false
  put({ progress: { stage: 'cut', done: 0, total: 1 }, error: null, ready: null })
  try {
    const cut = l.subject && l.subject.file === l.src && covers(l, seconds) ? l.subject : await cutPerson(l, seconds)
    if (cut.box[3] > 0.985) throw new Error('у персонажа обрезаны ноги: запиши его в полный рост')
    put({ progress: { stage: 'build', done: 0, total: 1 } })
    const made = await shoot(ask, { title, lines: [], seconds, rev: scene.rev })
    if (!made) {
      put({ progress: null })
      return null
    }
    if (!made.track?.length) throw new Error('сцена не сказала, куда ставить персонажа')
    const src = mediaUrl(made.path)
    const info = await probeMedia(src, 'video')
    const size = await probeMedia(l.src as string, 'video')
    const now = bus.getDocument()
    const clip = now.layers.find((x) => x.id === l.id)
    if (!clip || clip.src !== l.src) throw new Error('пока сцена считалась, клип изменился')
    const place = standOn(made.track, cut.box, size, now)
    const before = new Set(now.layers.map((x) => x.id))
    bus.beginTransaction()
    bus.apply({
      type: 'scene.build',
      payload: {
        name: scene.name,
        duration: seconds,
        insert: 'end',
        layers: [
          { ref: 'yard', kind: 'video', name: scene.name, src, x: now.width / 2, y: now.height / 2, scale: fitScale(now, info), inPoint: 0, outPoint: seconds, clipStart: 0, trim: 0, muted: true, vduration: info.duration },
          {
            ref: 'person', kind: 'video', name: clip.name, src: clip.src, ...place, inPoint: 0, outPoint: seconds, clipStart: 0, trim: Math.max(0, sourceAt(clip, clip.inPoint ?? 0)), speed: clip.speed, vduration: clip.vduration,
            volume: clip.volume, muted: clip.muted, audioTrack: clip.audioTrack, motionBlur: true, saturate: 1.3, brightness: 1.25, // ночные записи темнее двора: без этого лицо серое
            subject: { ...cut, gone: true, fit: 0.65, light: 1, blur: 0, dim: 0, gray: 0, move: undefined }
          }
        ]
      }
    })
    const id = bus.getDocument().layers.find((x) => !before.has(x.id))?.id
    const at = clip.trackClip ? getTrackClips(bus.getDocument()).findIndex((x) => x.id === clip.id) : -1
    if (id && at >= 0) for (let i = getTrackClips(bus.getDocument()).length - 1; i > at; i--) bus.apply({ type: 'track.reorder', payload: { id, dir: 'left' } })
    bus.apply(clip.trackClip ? { type: 'track.remove', payload: { id: clip.id } } : { type: 'layer.remove', payload: { id: clip.id } })
    bus.endTransaction()
    put({ progress: null, ready: id ?? null })
    return id ?? null
  } catch (e) {
    if (stopped) {
      put({ progress: null })
      return null
    }
    put({ progress: null, error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}

const covers = (l: Layer, seconds: number): boolean => {
  const from = sourceAt(l, l.inPoint ?? 0)
  return !!l.subject && from >= l.subject.from - 0.05 && from + seconds * speedOf(l) <= l.subject.from + l.subject.length + 0.05
}

async function cutPerson(l: Layer, seconds: number): Promise<NonNullable<Layer['subject']>> {
  const at = (l.inPoint ?? 0) + Math.min(0.5, seconds / 2)
  const target = targetOf(bus.getDocument(), l, at)
  if (!target) throw new Error('запись не читается')
  const found = await pickObject(target, [])
  if (!found.box) throw new Error('человека в начале записи не видно')
  const box = found.box.map((v) => +v.toFixed(3))
  await cutObject(target, [], box, (part) => put({ progress: { stage: 'cut', done: part, total: 1 } }))
  const cut = bus.getDocument().layers.find((x) => x.id === l.id)?.subject
  if (!cut) throw new Error('персонаж не вырезался')
  return cut
}

// Где стоять слою с персонажем: ступни на отметке двора, рост как у человека там. Дальше слой едет и растёт вместе с камерой
function standOn(track: number[], box: readonly number[], clip: { width: number; height: number }, doc: { width: number; height: number }): Pick<Layer, 'x' | 'y' | 'scale' | 'follow'> {
  const path: number[] = []
  const grow: number[] = []
  for (let i = 0; i < track.length; i += 4) {
    const [t, x, y, h] = track.slice(i, i + 4)
    const scale = (h * doc.height) / ((box[3] - box[1]) * clip.height)
    path.push(t, +(x * doc.width - ((box[0] + box[2]) / 2 - 0.5) * clip.width * scale).toFixed(2), +(y * doc.height - (box[3] - 0.5) * clip.height * scale).toFixed(2))
    grow.push(+scale.toFixed(5))
  }
  return { x: path[1], y: path[2], scale: grow[0], follow: { path, grow, at: path[0] } }
}
