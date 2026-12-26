// Модель документа Nova — дерево слоёв. Общая основа для всех трёх режимов.
import type { TransitionDef } from './transitions'
import type { Look } from './look'
import type { Air } from './air'
import type { Doodle } from './doodle'
import type { TitleId } from './titles'
import type { Stage } from './stage'
import type { Front } from './front'
import type { Subject } from './subject'
import type { Follow } from './follow'
import type { Bind } from './place'

// 'scene' — вложенная сцена: слой показывает другую сцену проекта целиком
// 'audio' — музыка или голос: на холсте не рисуется, время и громкость — как у видео
// 'camera' — камера сцены, 'null' — связка: невидимый слой, за которым едут привязанные к нему
export type LayerKind = 'image' | 'solid' | 'video' | 'text' | 'scene' | 'audio' | 'captions' | 'camera' | 'null'
// Слои, которых самих на холсте нет
export const isUnseen = (l: { kind: LayerKind }): boolean => l.kind === 'audio' || l.kind === 'camera' || l.kind === 'null'

// Реплика субтитров; время — от начала слоя (clipStart), у каждого слова своё
export interface Cue {
  from: number
  to: number
  words: [number, string][]
  who?: number // кто говорит: номер в speakers слоя субтитров (нет — первый, основной голос)
}
// Голос в субтитрах: свой цвет и своё место — над слоем at (персонаж со слежением, связка) или в точке x, y
export interface Speaker {
  name: string
  color?: string // нет — цвет букв слоя
  at?: string // id слоя, над которым стоят его реплики
  x?: number
  y?: number
}
export type CaptionStyle = 'pop' | 'word' | 'box' | 'plain' | 'plate'
// Какие доли музыки отмечать: каждую, через одну, начало такта; shift — сдвиг счёта на доли
export interface BeatMarks {
  every: 1 | 2 | 4
  shift?: number
}
// Что делать с картинкой под слоем, пока он в кадре
export type FocusMode = 'blur' | 'dim' | 'both'
// Появление текста: letters — буквы поднимаются, words — слова по очереди, type — печать
export type TextIn = 'letters' | 'words' | 'type' | 'pop' | 'blur'
export interface Count {
  from: number
  to: number
  dur?: number // за сколько секунд от начала слоя (1.2)
  dec?: number // знаков после запятой (0)
}

// Свойства, которые умеем анимировать по времени (Фаза 3 — Motion)
export type AnimProp =
  | 'x'
  | 'y'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'brightness'
  | 'contrast'
  | 'saturate'
  | 'grayscale'
  | 'blur'
  | 'hue'
  | 'sepia'
  | 'invert'
  | 'volume'
  | 'z'
  | 'rotX'
  | 'rotY'
  | 'trimStart'
  | 'trimEnd'
  | 'tracking'

export const ANIM_PROPS: AnimProp[] = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'brightness',
  'contrast',
  'saturate',
  'grayscale',
  'blur',
  'hue',
  'sepia',
  'invert',
  'volume',
  'z',
  'rotX',
  'rotY',
  'trimStart',
  'trimEnd',
  'tracking'
]

// свойства-эффекты, у которых значение по умолчанию 0 (а не 1)
export const ZERO_DEFAULT_PROPS: AnimProp[] = [
  'grayscale',
  'blur',
  'hue',
  'sepia',
  'invert',
  'z',
  'rotX',
  'rotY',
  'trimStart',
  'tracking'
]

// Режимы наложения слоя (подмножество CanvasRenderingContext2D.globalCompositeOperation).
export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'

export const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity'
]

// Режим плавности сегмента ОТ ключа к следующему (нет = линейно).
// in — ускорение, out — замедление, inout — плавно оба конца (smoothstep).
export type Ease = 'in' | 'out' | 'inout'

// Track-matte: по форме (альфе) слоя под ним или по его яркости; -inv — наоборот
export type MatteMode = 'alpha' | 'alpha-inv' | 'luma' | 'luma-inv'
export const MATTE_MODES: MatteMode[] = ['alpha', 'alpha-inv', 'luma', 'luma-inv']

// Ключевой кадр: значение v в момент времени t (секунды).
export interface Keyframe {
  t: number
  v: number
  ease?: Ease
  // произвольная кривая плавности (как CSS cubic-bezier): [x1,y1,x2,y2]. Если задана — важнее ease.
  bezier?: [number, number, number, number]
}

// Линейный градиент для плашки: два цвета и угол в градусах (0 = слева направо).
export interface GradientFill {
  from: string
  to: string
  angle: number
}

// Маска слоя: показывает только область фигуры (обрезка равномерным отступом с краёв).
export interface MaskDef {
  shape: 'rect' | 'ellipse'
  inset: number // доля обрезки с каждого края, 0..0.49 (0 = вся область)
  feather?: number // растушёвка края, px (0 = резкий край)
}

// Контрольные точки тоновой кривой: [вход, выход] в пространстве 0..255, по возрастанию входа.
export type CurvePoints = [number, number][]

// Цветокор слоя: тоновые кривые. rgb — мастер (применяется ко всем каналам),
// r/g/b — покана́льно. Нет записи или [[0,0],[255,255]] = тождество (без изменений).
// Хромакей: пиксели близкого к color оттенка становятся прозрачными. tol — порог (0..1, расстояние по цветности),
// soft — ширина мягкого края, spill — убрать цветной отсвет фона на краях персонажа
export interface ChromaKey {
  color: string
  tol: number
  soft: number
  spill?: boolean
}

export interface ColorCurves {
  rgb?: CurvePoints
  r?: CurvePoints
  g?: CurvePoints
  b?: CurvePoints
}

// Обрезка краёв: сколько срезать с каждой стороны, доля ширины (l, r) или высоты (t, b) картинки
export interface Crop {
  l: number
  t: number
  r: number
  b: number
}

export interface Layer {
  id: string
  name: string
  kind: LayerKind
  // трансформ. x,y — ЦЕНТР слоя в координатах документа; поворот/масштаб идут вокруг центра.
  x: number
  y: number
  scale: number
  rotation: number // в градусах
  opacity: number // 0..1
  visible?: boolean // false = слой скрыт (не рисуется, не ловит мышь). undefined/true = виден
  blend?: BlendMode // режим наложения на нижние слои (нет/normal = обычный)
  // эффекты (Canvas2D ctx.filter); undefined трактуется как значение по умолчанию
  brightness?: number // 1 = норма
  contrast?: number // 1 = норма
  saturate?: number // 1 = норма, 0 = обесцвечено
  grayscale?: number // 0..1, 1 = ч/б
  blur?: number // px, 0 = нет
  hue?: number // поворот цветового тона, градусы (0 = нет)
  sepia?: number // 0..1, 1 = сепия
  invert?: number // 0..1, 1 = негатив
  // тень под слоем (ctx.shadow*), рисуется вместе с содержимым
  shadowBlur?: number // радиус размытия тени, px (0 = нет тени)
  shadowColor?: string // цвет тени (по умолчанию полупрозрачный чёрный)
  shadowX?: number // смещение тени по X, px
  shadowY?: number // смещение тени по Y, px
  // image-слой (и video — тоже через src)
  src?: string
  _img?: HTMLImageElement // кэш загруженной картинки (не сериализуется)
  // solid-слой
  color?: string
  width?: number
  height?: number
  gradient?: GradientFill // если задан — плашка заливается линейным градиентом вместо color
  air?: Air // вместо заливки летят частицы: снег, дождь, пыль, искры (цвет — color)
  doodle?: Doodle // вместо заливки пометка от руки: обвести, стрелка, подчеркнуть… (цвет — color)
  backdrop?: 'blur' // под слоем весь кадр закрывает его размытая копия (видео, фото, сцена)
  follow?: Follow // едет за объектом в записи (follow.ts)
  focus?: FocusMode // пока слой в кадре, всё под ним размыто и/или темнее (accent.ts)
  enter?: 'pop' // карточка: влетает в начале своего времени и быстро уходит в конце
  mask?: MaskDef // маска: показывает только область фигуры (обрезка краёв)
  curves?: ColorCurves // цветокор: тоновые кривые (мастер + поканально R/G/B)
  voiceFx?: import('./voicefx').VoiceFx // эффект голоса: рация, телефон, мегафон, эхо, зал
  lut?: { name: string; amount: number; data: number[] } // LUT из .cube: сетка 17³ байтами RGB, amount — сила 0..1
  censor?: { mode: 'blur' | 'pixel'; amount: number } // «Скрыть»: фигура размывает или пикселит то, что под ней; amount — px кадра
  crop?: Crop // обрезка краёв кадра: доли ширины и высоты с каждой стороны (crop.ts)
  flipX?: boolean // отражение слева направо
  flipY?: boolean // отражение сверху вниз
  key?: ChromaKey // хромакей: убрать фон одного цвета (зелёный экран)
  clipBelow?: boolean // track-matte: показывать слой только там, где есть содержимое слоя ПОД ним
  matte?: MatteMode // как читать слой под ним при clipBelow (по умолчанию 'alpha')
  shape?: 'rect' | 'ellipse' | 'path' // форма плашки (по умолчанию rect)
  path?: string // shape 'path': рисунок в формате SVG path, в рамке 0…width × 0…height
  hollow?: boolean // плашка без заливки: только линия контура (strokeWidth, strokeColor)
  trimStart?: number // какая часть контура нарисована: от и до, доли длины
  trimEnd?: number
  // объём и связи (place.ts)
  z?: number // глубина, px: больше нуля — дальше от зрителя
  rotX?: number // наклон вокруг горизонтальной и вертикальной оси, градусы
  rotY?: number
  parent?: string // id слоя, за которым этот едет
  folded?: boolean // связка свёрнута: её слои в списке и на таймлайне — одной строкой
  bind?: Bind // поза родителя в момент привязки
  pinned?: boolean // камера на слой не действует
  motionBlur?: boolean // смаз движения
  wiggle?: { move?: number; turn?: number; speed?: number } // дрожание: px, градусы, темп (1 — спокойно)
  dof?: number // камера: глубина резкости, 0..1 — насколько размыто то, что не на её расстоянии
  radius?: number // радиус скругления углов (плашка, фото, видео, сцена), px слоя (0 = прямые углы)
  // video-слой
  _video?: HTMLVideoElement // кэш загруженного видео (не сериализуется)
  _h?: number[] // слой в перспективе: матрица 3×3 вместо x/y/scale/rotation (только на время отрисовки)
  _trail?: number[][] // положения слоя за выдержку: смаз движения (только на время отрисовки)
  _shot?: VideoFrame // кадр, прочитанный для экспорта, вместо кадра из _video
  clipStart?: number // с какой секунды таймлайна клип появляется (по умолчанию 0)
  trim?: number // смещение внутрь источника, секунды ИСТОЧНИКА (in-point, по умолчанию 0)
  speed?: number // скорость источника, 1 = как снято (видео, звук, вложенная сцена)
  reversed?: { src: string; length?: number; from: number; to: number } // клип идёт задом наперёд: src слоя — перевёрнутый отрезок from…to этого файла
  improved?: { src: string; length?: number; trim: number; from: number; to: number; stab: boolean; denoise: boolean } // «Улучшить видео»: src слоя — улучшенный кусок from…to; здесь исходник, чтобы вернуть
  // кривая скорости: src слоя — пересчитанный отрезок from…to записи; остальное — как было до кривой, чтобы снять её без потерь
  ramp?: { src: string; length?: number; trim: number; clipStart: number; speed?: number; outLen: number; from: number; to: number; points: [number, number][]; preset?: string }
  subject?: Subject // персонаж клипа вырезан: фон меняется отдельно от него (subject.ts)
  front?: Front // объект из записи под слоем стоит перед ним: титр за спиной персонажа (cutout.ts)
  vduration?: number // длительность источника, секунды (заполняется при загрузке)
  volume?: number // громкость звука, 0..2 (по умолчанию 1; больше 1 — усиление)
  duck?: number // audio-слой: на сколько (0..1) стихать, пока слышно другие дорожки
  beats?: BeatMarks // метки долей музыки на таймлайне (сами доли считает beats.ts)
  audioTrack?: number // какая звуковая дорожка файла звучит (0 — первая)
  clean?: { src: string; audioTrack?: number } // «Чистый голос»: звучит очищенный файл, здесь — исходный звук, чтобы вернуть
  muted?: boolean // true = звук слоя выключен (в предпросмотре и экспорте)
  trackClip?: boolean // слой — клип монтажной дорожки (раскладывается встык по времени)
  transition?: TransitionDef // вид перехода с предыдущим клипом дорожки (длительность = fadeIn)
  // scene-слой (width/height = размер документа, clipStart/trim/volume/muted — как у видео)
  sceneId?: string
  _canvas?: HTMLCanvasElement // отрендеренный кадр вложенной сцены или клипа, где фон отделён от персонажа (только на время отрисовки)
  // text-слой (цвет берём из color)
  text?: string // содержимое (поддерживает переносы \n)
  wrap?: number // предел ширины строки, px слоя: длинный текст переносится по словам (нет — не переносится)
  fontSize?: number // кегль, px (по умолчанию 48)
  fontFamily?: string // семейство (по умолчанию 'Segoe UI, sans-serif')
  fontWeight?: 'normal' | 'bold' | number
  tracking?: number // расстояние между буквами, доли кегля
  fontStyle?: 'normal' | 'italic'
  textIn?: TextIn // как текст появляется (нет — сразу)
  mark?: 'line' | 'marker' // черта под словами или маркер за ними
  markColor?: string
  count?: Count // бегущее число: знак # в тексте заменяется числом, которое за dur секунд доходит от from до to
  title?: { style: TitleId; hot?: number[] } // стиль титра и номера выделенных слов (нет — самое длинное)
  stage?: Stage // постановка под титром: свет, карточки из записи (stage.ts)
  _left?: number // секунд до ухода титра (только на время отрисовки)
  _age?: number // секунд от начала слоя (текст, частицы) (только на время отрисовки)
  align?: 'left' | 'center' | 'right' // выравнивание строк внутри блока
  strokeColor?: string // цвет обводки текста
  strokeWidth?: number // толщина обводки, px (0 = нет)
  // captions-слой (буквы — поля text-слоя, width — предел ширины строки)
  cues?: Cue[]
  captionStyle?: CaptionStyle
  speakers?: Speaker[] // кто говорит: [0] — основной голос, у остальных свой цвет и место
  accent?: string // цвет произносимого слова
  hideSwear?: boolean // мат показывать со звёздочкой (сам текст реплик не меняется)
  _cue?: { cue: Cue | null; word: number; silent: boolean; t: number } // реплика текущего момента (только на время отрисовки)
  // тайминг слоя на таймлайне (Motion/Video): окно видимости и плавные переходы по краям.
  inPoint?: number // секунда появления (по умолчанию 0)
  outPoint?: number // секунда исчезновения (по умолчанию = длительность документа)
  fadeIn?: number // длительность проявления от inPoint, секунды (0 = резко)
  fadeOut?: number // длительность угасания до outPoint, секунды (0 = резко)
  // анимация: ключевые кадры по свойствам (отсортированы по t). Нет записи => свойство статично.
  keys?: Partial<Record<AnimProp, Keyframe[]>>
}

// Сцена (секвенция): самостоятельная композиция внутри проекта. Активная сцена
// «живёт» на верхнем уровне документа (layers/duration/time); остальные хранятся в
// scenes[] и синхронизируются при переключении. Так рендер/таймлайн/инспектор не меняются.
// Метка на шкале времени (M): место для удара, реплики, склейки. Время — секунды от начала сцены.
export const MARK_COLORS = ['yellow', 'red', 'green', 'blue', 'violet'] as const
export type MarkColor = (typeof MARK_COLORS)[number]
export interface Mark {
  id: string
  t: number
  label?: string
  color?: MarkColor // по умолчанию жёлтая
}

export interface Scene {
  id: string
  name: string
  layers: Layer[]
  duration: number
  time: number
  marks?: Mark[]
}

export interface NovaDocument {
  width: number
  height: number
  layers: Layer[] // порядок: [0] снизу ... [n] сверху — слои АКТИВНОЙ сцены
  marks?: Mark[] // метки АКТИВНОЙ сцены, по времени
  // время (Motion): текущая позиция плейхеда и общая длительность, секунды
  time: number
  duration: number
  // Сцены (необязательно): если заданы — проект многосценный; активная = activeSceneId,
  // её содержимое продублировано на верхнем уровне (пишется назад в scenes при switch/save).
  scenes?: Scene[]
  activeSceneId?: string
  look?: Look // отделка всего кадра: виньетка, зерно, полосы
  pid?: number // номер открытого проекта в этом запуске (см. session.ts), в файл не пишется
}

export const MIN_SPEED = 0.1
export const MAX_SPEED = 10
export const speedOf = (l: Layer): number => Math.max(MIN_SPEED, Math.min(MAX_SPEED, l.speed ?? 1))

let lastPid = 0
export const nextPid = (): number => ++lastPid

export function createDocument(width = 1280, height = 720): NovaDocument {
  return { width, height, layers: [], time: 0, duration: 5, pid: nextPid() }
}
