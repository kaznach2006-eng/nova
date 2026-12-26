// Команды — единственный способ менять документ. И UI, и Claude (через MCP) зовут их же.
import { relinkDoc } from './relink'
import { cleanSubject, type Subject, type SubjectLook } from './subject'
import { NovaDocument, Layer, Scene, Cue, AnimProp, Ease, BlendMode, GradientFill, MaskDef, ColorCurves, ChromaKey, Crop, Speaker, createDocument, nextPid, speedOf, MATTE_MODES, MARK_COLORS, type MatteMode, type Mark, type MarkColor } from './document'
import { hasKeys, sampleLayer, upsertKey } from './anim'
import { bindOf, parentLoops, place, foldOf, groupOf } from './place'
import type { SceneBuild } from './compose'
import { captionLook, retext } from './captions'
import {
  setSpeed,
  recomputeTrack,
  getTrackClips,
  clipLength,
  maxClipLength,
  snapCuts,
  maxTransition,
  shiftKeys,
  moveLayer,
  cutLayer,
  MIN_CLIP
} from './track'
import { presetById } from './presets'
import { cleanLook, type Look } from './look'
import { AIR_LOOK, cleanAir, type Air } from './air'
import { cleanDoodle, doodleColor, DOODLE_LOOK, doodleBox, type Doodle } from './doodle'
import { spotKeys, withoutSpots, zoomKeys, type Spot, type ZoomKind } from './zoom'
import { keepHot, TITLES, titleY, type TitleId, type TitleStyle } from './titles'
import { cleanCrop, cropActive, cropBox } from './crop'
import { layerSize } from './renderer'
import { cleanSpeakers } from './speakers'
import { hasHero, stageFit, stageUndo, type StageId } from './stage'
import { canNestScene, getScene, layerOut } from './scenes'
import { DEFAULT_TRANSITION_SEC, transitionInfo, type TransitionType, type TransitionDir } from './transitions'

// Положение картинки в кадре (считает renderer.computeFit)
export interface Fit {
  x: number
  y: number
  scale: number
  backdrop?: 'blur'
  card?: Pick<Layer, 'rotation' | 'radius' | 'shadowBlur' | 'shadowColor' | 'shadowX' | 'shadowY'>
  crop?: Crop // половина экрана: лишнее срезается; другие положения обрезку снимают
}

export type Command =
  | { type: 'doc.new'; payload: { width?: number; height?: number } }
  | { type: 'doc.load'; payload: { doc: NovaDocument } }
  | { type: 'media.relink'; payload: { map: Record<string, string> } } // старая ссылка на файл → новая
  | { type: 'doc.resize'; payload: { width?: number; height?: number } }
  | { type: 'doc.duration'; payload: { duration: number } }
  | { type: 'doc.look'; payload: Look } // меняются только переданные поля, 0 — убрать
  | { type: 'time.set'; payload: { t: number } }
  | { type: 'layer.add'; payload: Partial<Omit<Layer, 'id'>> & { kind: Layer['kind'] } }
  | { type: 'layer.remove'; payload: { id: string } }
  | {
      type: 'layer.transform'
      payload: { id: string } & Partial<Pick<Layer, 'x' | 'y' | 'scale' | 'rotation' | 'opacity'>>
    }
  | {
      type: 'layer.effect'
      payload: { id: string } & Partial<
        Pick<
          Layer,
          | 'brightness'
          | 'contrast'
          | 'saturate'
          | 'grayscale'
          | 'blur'
          | 'hue'
          | 'sepia'
          | 'invert'
          | 'z'
          | 'rotX'
          | 'rotY'
          | 'trimStart'
          | 'trimEnd'
          | 'tracking'
          | 'shadowBlur'
          | 'shadowColor'
          | 'shadowX'
          | 'shadowY'
        >
      >
    }
  | {
      type: 'layer.text'
      payload: { id: string } & Partial<
        Pick<
          Layer,
          | 'text'
          | 'wrap'
          | 'fontSize'
          | 'fontFamily'
          | 'color'
          | 'fontWeight'
          | 'fontStyle'
          | 'align'
          | 'strokeColor'
          | 'strokeWidth'
          | 'captionStyle'
          | 'accent'
          | 'hideSwear'
          | 'count'
          | 'textIn'
          | 'mark'
          | 'markColor'
        >
      >
    }
  // субтитры: id задан — заменить реплики этого слоя, иначе новый слой поверх всего
  | { type: 'captions.set'; payload: { id?: string; cues: Cue[] } }
  | { type: 'captions.cue'; payload: { id: string; index: number; text: string } } // пустой текст — удалить
  // поставить в кадр заново: позиция и масштаб задаются целиком, их анимация снимается
  | { type: 'layer.fit'; payload: { id: string } & Fit }
  | { type: 'layer.focus'; payload: { id: string; focus?: Layer['focus'] } }
  // следовать за объектом: путь посчитан заранее (follow.ts trackPoint); без follow — отклеить
  | { type: 'layer.follow'; payload: { id: string; follow?: Layer['follow'] } }
  | { type: 'layer.clip'; payload: { id: string } & Partial<Pick<Layer, 'clipStart' | 'trim'>> }
  | { type: 'layer.clean'; payload: { id: string; src?: string } }
  | { type: 'layer.audio'; payload: { id: string } & Partial<Pick<Layer, 'volume' | 'muted' | 'duck' | 'audioTrack'>> }
  | { type: 'layer.beats'; payload: { id: string; beats?: Layer['beats'] } }
  | { type: 'track.beat'; payload: { marks: number[] } } // склейки на ближайшие метки, секунды ролика
  // частицы во весь кадр, под титрами; у готового слоя меняются только переданные поля
  | { type: 'air.add'; payload: { air: Air; color?: string; inPoint?: number; outPoint?: number } }
  | { type: 'layer.air'; payload: { id: string; air: Partial<Air> } }
  | { type: 'doodle.add'; payload: { doodle: Doodle; color?: string; x?: number; y?: number; width?: number; height?: number; inPoint?: number; outPoint?: number } }
  | { type: 'layer.doodle'; payload: { id: string; doodle: Partial<Doodle>; width?: number; height?: number } }
  // стиль титра со своими цветами и размером; null — обратно к обычному тексту. hot — номера выделенных слов
  | { type: 'layer.title'; payload: { id: string; style: TitleId | null; hot?: number[] } }
  // сцена под титром; null — обычная картинка. shots — кадры записи для карточек
  | { type: 'layer.stage'; payload: { id: string; kind: StageId | null; shots?: string[] } }
  | { type: 'layer.rename'; payload: { id: string; name: string } }
  | { type: 'layer.visible'; payload: { id: string; visible: boolean } }
  | { type: 'layer.blend'; payload: { id: string; blend: BlendMode } }
  | { type: 'layer.gradient'; payload: { id: string; gradient?: GradientFill } }
  | { type: 'layer.mask'; payload: { id: string; mask?: MaskDef } }
  | { type: 'layer.curves'; payload: { id: string; curves?: ColorCurves } }
  | { type: 'layer.key'; payload: { id: string; key?: ChromaKey } }
  | { type: 'layer.voicefx'; payload: { id: string; voiceFx?: Layer['voiceFx'] } }
  | { type: 'layer.lut'; payload: { id: string; lut?: Layer['lut'] } }
  | { type: 'layer.flip'; payload: { id: string; flipX?: boolean; flipY?: boolean } }
  | { type: 'layer.crop'; payload: { id: string; crop?: Crop } }
  | { type: 'captions.speakers'; payload: { id: string; speakers?: Speaker[] } } // голоса субтитров; пусто — убрать
  | { type: 'captions.who'; payload: { id: string; index: number[]; who: number } } // реплики index говорит голос who
  | { type: 'layer.censor'; payload: { id: string; censor?: { mode: 'blur' | 'pixel'; amount: number } } & Partial<Pick<Layer, 'x' | 'y' | 'width' | 'height'>> }
  // «Заменить запись»: клип берёт другой файл, а место, подрезка, цвет, эффекты и ключи остаются
  | { type: 'layer.replace'; payload: { id: string; src: string; name?: string; vduration?: number; size?: [number, number]; was?: [number, number]; fromStart?: boolean } }
  | { type: 'layer.improve'; payload: { id: string; file?: { src: string; length: number; from: number; to: number; stab: boolean; denoise: boolean } } }
  | { type: 'layer.preset'; payload: { id: string; preset: string } }
  | { type: 'layer.matte'; payload: { id: string; clipBelow: boolean; matte?: MatteMode } }
  | { type: 'layer.shape'; payload: { id: string } & Partial<
        Pick<Layer, 'shape' | 'radius' | 'path' | 'hollow' | 'strokeWidth' | 'strokeColor'>
      >
    }
  // ехать за другим слоем; null — отвязать. Слой при этом остаётся там, где стоял
  | { type: 'layer.parent'; payload: { id: string; parent: string | null } }
  | { type: 'layer.motion'; payload: { id: string } & Partial<Pick<Layer, 'motionBlur' | 'pinned' | 'wiggle' | 'dof' | 'folded'>> }
  | {
      type: 'layer.timing'
      payload: { id: string } & Partial<Pick<Layer, 'inPoint' | 'outPoint' | 'fadeIn' | 'fadeOut'>>
    }
  // сдвинуть слой по времени целиком / подвинуть его край (клипы дорожки двигают track.*)
  | { type: 'layer.copy'; payload: { id: string } }
  // вставить скопированные слои (Ctrl+V): начало — в секунду t; клип монтажа встаёт в дорожку после клипа под t
  | { type: 'layer.paste'; payload: { layers: Layer[]; t: number } }
  | { type: 'layer.move'; payload: { id: string; inPoint: number } }
  | { type: 'layer.cut'; payload: { id: string; inPoint?: number; outPoint?: number } }
  | { type: 'layer.reorder'; payload: { id: string; dir: 'up' | 'down' } }
  // Motion: ключевые кадры
  | { type: 'layer.zoom'; payload: { id: string; kind: ZoomKind; t?: number } } // наезд, отъезд, рывок в t
  // наезд в место кадра (x, y) и обратно; light — вокруг места зажечь световую рамку
  | { type: 'layer.spot'; payload: { id: string; t?: number; light?: boolean; color?: string } & Spot }
  | { type: 'key.set'; payload: { id: string; prop: AnimProp; t: number; v: number } }
  | { type: 'key.move'; payload: { id: string; prop: AnimProp; t: number; to: number } }
  | { type: 'key.remove'; payload: { id: string; prop: AnimProp; t: number } }
  | { type: 'key.clear'; payload: { id: string; prop: AnimProp } }
  | { type: 'key.ease'; payload: { id: string; prop: AnimProp; ease?: Ease } }
  | { type: 'key.bezier'; payload: { id: string; prop: AnimProp; bezier?: [number, number, number, number] } }
  | { type: 'key.paste'; payload: { id: string; keys: Layer['keys'] } }
  // Звук: length — длина источника, t — с какой секунды (по умолчанию 0)
  | {
      type: 'audio.add'
      payload: { src: string; length: number; t?: number } & Partial<
        Pick<Layer, 'name' | 'volume' | 'fadeIn' | 'fadeOut' | 'trim'>
      >
    }
  // отделить звук видео в свой слой; у самого видео звук выключается
  | { type: 'audio.detach'; payload: { id: string } }
  // Монтажная дорожка
  | { type: 'track.add'; payload: Partial<Omit<Layer, 'id'>> & { kind: Layer['kind']; length?: number; after?: string; before?: string } }
  | { type: 'track.remove'; payload: { id: string } }
  | { type: 'track.reorder'; payload: { id: string; dir: 'left' | 'right' } }
  | { type: 'track.trim'; payload: { id: string; startDelta?: number; endDelta?: number } }
  // переход с предыдущим клипом: duration 0 — убрать; all — применить ко всем стыкам дорожки
  | {
      type: 'track.transition'
      payload: { id?: string; all?: boolean; duration?: number; kind?: TransitionType; dir?: TransitionDir }
    }
  // скорость видео, звука или вложенной сцены: 2 — вдвое быстрее и короче
  | { type: 'clip.speed'; payload: { id: string; speed: number } }
  | { type: 'layer.ramp'; payload: { id: string; file?: { src: string; length: number; from: number; to: number; points: [number, number][]; preset?: string } } }
  | { type: 'layer.subject'; payload: { id: string; subject?: Subject | null; look?: SubjectLook } } // subject — вырезанный персонаж (null — забыть), look — что сделать с фоном
  | { type: 'layer.front'; payload: { id: string; front?: Layer['front'] } }
  | { type: 'layer.reverse'; payload: { id: string; file?: { src: string; length: number; from: number; to: number } } } // file — готовый перевёрнутый отрезок; без него клип снова идёт вперёд
  // разрезать в момент t клип дорожки (id не задан — тот, что под t) или любой другой слой по id
  | { type: 'track.split'; payload: { id?: string; t: number } }
  // Сцены (секвенции)
  | { type: 'scene.add'; payload: { name?: string } }
  | { type: 'scene.build'; payload: SceneBuild } // сцена целиком по описанию: новая или вместо прежней
  | { type: 'scene.switch'; payload: { id: string } }
  | { type: 'layer.bundle'; payload: { ids: string[]; name?: string } }
  | { type: 'layer.unbundle'; payload: { id: string } }
  | { type: 'mark.add'; payload: { t: number; label?: string; color?: MarkColor } }
  | { type: 'mark.edit'; payload: { id: string; t?: number; label?: string; color?: MarkColor } }
  | { type: 'mark.remove'; payload: { id: string } }
  | { type: 'mark.clear'; payload: Record<string, never> }
  | { type: 'scene.rename'; payload: { id: string; name: string } }
  | { type: 'scene.remove'; payload: { id: string } }

let counter = 0
function nextId(): string {
  return `L${++counter}`
}

// Заготовка звукового слоя: поля картинки у него есть, но ни на что не влияют
function blankAudio(name: string): Layer {
  return { id: nextId(), name, kind: 'audio', x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, trim: 0 }
}

// Вторые и следующие субтитры — другой говорящий: свой цвет и место над прежними
const SPEAKERS = ['#ffd84d', '#5ce1ff', '#7dff9a', '#ff8ad8']
function nextSpeaker(doc: NovaDocument): Partial<Layer> {
  const n = doc.layers.filter((l) => l.kind === 'captions').length
  const look = captionLook(doc)
  return { accent: SPEAKERS[n % SPEAKERS.length], y: Math.round((look.y as number) - look.fontSize * 2.6 * (n % 3)) }
}

// В широком кадре титр не тянется на всю ширину: строка остаётся такой, чтобы её схватить одним взглядом
const titleBox = (doc: NovaDocument, st: TitleStyle, scale: number): { fontSize: number; wrap: number } => ({
  fontSize: Math.round((Math.min(doc.width, doc.height) * st.size) / scale),
  wrap: Math.round((doc.width * titleWide(doc.width, doc.height, st)) / scale)
})
const titleWide = (w: number, h: number, st: TitleStyle): number =>
  w > h ? st.wide * (h / w) * (st.stack ? 0.85 : 1.15) : st.wide

let sceneCounter = 0
function nextSceneId(): string {
  return `S${++sceneCounter}`
}

// Получить список сцен и id активной. Если проект ещё односценный — инициализируем
// одной сценой из текущего верхнего уровня (её id станет активным).
function ensureScenes(doc: NovaDocument): { scenes: Scene[]; activeId: string } {
  if (doc.scenes && doc.scenes.length && doc.activeSceneId) {
    return { scenes: doc.scenes, activeId: doc.activeSceneId }
  }
  const id = nextSceneId()
  return {
    scenes: [{ id, name: 'Сцена 1', layers: doc.layers, duration: doc.duration, time: doc.time, marks: doc.marks }],
    activeId: id
  }
}

// Записать живое содержимое (верхний уровень) назад в слот активной сцены.
function writeBackActive(scenes: Scene[], activeId: string, doc: NovaDocument): Scene[] {
  return scenes.map((s) =>
    s.id === activeId ? { ...s, layers: doc.layers, duration: doc.duration, time: doc.time, marks: doc.marks } : s
  )
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000
const markColor = (c: string | undefined): MarkColor | undefined =>
  c && c !== 'yellow' && (MARK_COLORS as readonly string[]).includes(c) ? (c as MarkColor) : undefined
function nextMarkId(marks: Mark[]): string {
  let n = marks.length + 1
  while (marks.some((m) => m.id === `M${n}`)) n++
  return `M${n}`
}

// Выкинуть из слоёв вложенные копии сцены id. Если среди них были клипы дорожки — сомкнуть её.
function dropSceneRefs(scene: Scene, id: string, doc: NovaDocument): Scene {
  if (!scene.layers.some((l) => l.kind === 'scene' && l.sceneId === id)) return scene
  const layers = scene.layers.filter((l) => !(l.kind === 'scene' && l.sceneId === id))
  const r = recomputeTrack({ ...doc, layers, duration: scene.duration, time: scene.time })
  return { ...scene, layers: r.layers, duration: r.duration, time: r.time }
}

// Чистая функция: (документ, команда) -> новый документ. Отсюда бесплатно получаем undo и управление со стороны Claude.
export function applyCommand(doc: NovaDocument, cmd: Command): NovaDocument {
  switch (cmd.type) {
    case 'doc.new':
      return createDocument(cmd.payload.width ?? doc.width, cmd.payload.height ?? doc.height)
    case 'doc.load': {
      // Заменяем документ целиком (из .nova). Чистим рантайм-кэши и двигаем счётчик id,
      // чтобы новые слои после загрузки не конфликтовали с уже существующими L-номерами.
      const loaded = cmd.payload.doc
      let maxId = 0
      let maxScene = 0
      const cleanLayers = (arr: Layer[]): Layer[] =>
        arr.map((l) => {
          const { _img, _video, ...rest } = l as Layer & { _img?: unknown; _video?: unknown }
          void _img
          void _video
          const m = /^L(\d+)$/.exec(rest.id)
          if (m) maxId = Math.max(maxId, Number(m[1]))
          return rest as Layer
        })
      const layers = cleanLayers(loaded.layers)
      const scenes = loaded.scenes?.map((s) => {
        const sm = /^S(\d+)$/.exec(s.id)
        if (sm) maxScene = Math.max(maxScene, Number(sm[1]))
        return { ...s, layers: cleanLayers(s.layers) }
      })
      if (counter < maxId) counter = maxId
      if (sceneCounter < maxScene) sceneCounter = maxScene
      return {
        width: loaded.width || 1280,
        height: loaded.height || 720,
        layers,
        time: loaded.time ?? 0,
        duration: loaded.duration ?? 5,
        scenes,
        activeSceneId: loaded.activeSceneId,
        marks: loaded.marks,
        look: loaded.look,
        pid: nextPid()
      }
    }
    case 'doc.resize': {
      const width = Math.max(1, Math.round(cmd.payload.width ?? doc.width))
      const height = Math.max(1, Math.round(cmd.payload.height ?? doc.height))
      // вложенные сцены — кадры размером с документ: меняются вместе с ним и остаются по центру
      const fit = (arr: Layer[]): Layer[] =>
        arr.map((l) =>
          l.kind === 'camera'
            ? { ...l, x: l.x + (width - doc.width) / 2, y: l.y + (height - doc.height) / 2 }
            : l.kind === 'scene' || l.air
            ? { ...l, width, height, x: l.x + (width - doc.width) / 2, y: l.y + (height - doc.height) / 2 }
            : l.wrap && l.wrap * l.scale > width
              ? { ...l, wrap: Math.round((width * 0.9) / l.scale) } // кадр стал узким — титр переносится под него
              : l
        )
      return {
        ...doc,
        width,
        height,
        layers: fit(doc.layers),
        scenes: doc.scenes?.map((s) => ({ ...s, layers: fit(s.layers) }))
      }
    }
    case 'media.relink':
      return relinkDoc(doc, cmd.payload.map)
    case 'doc.duration':
      return { ...doc, duration: Math.max(0.1, cmd.payload.duration) }
    case 'doc.look':
      return { ...doc, look: cleanLook({ ...doc.look, ...cmd.payload }) }
    case 'layer.follow':
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === cmd.payload.id ? { ...l, follow: cmd.payload.follow } : l))
      }
    case 'layer.focus':
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === cmd.payload.id ? { ...l, focus: cmd.payload.focus } : l))
      }
    case 'time.set':
      return { ...doc, time: Math.max(0, Math.min(doc.duration, cmd.payload.t)) }
    case 'layer.add': {
      const p = cmd.payload
      // вложить можно только существующую сцену и не по кругу
      if (p.kind === 'scene' && !(p.sceneId && canNestScene(doc, p.sceneId))) return doc
      const layer: Layer = {
        id: nextId(),
        name: p.name ?? `Слой ${doc.layers.length + 1}`,
        kind: p.kind,
        x: p.x ?? 0,
        y: p.y ?? 0,
        scale: p.scale ?? 1,
        rotation: p.rotation ?? 0,
        opacity: p.opacity ?? 1,
        brightness: p.brightness ?? 1,
        contrast: p.contrast ?? 1,
        saturate: p.saturate ?? 1,
        grayscale: p.grayscale ?? 0,
        blur: p.blur ?? 0,
        hue: p.hue,
        sepia: p.sepia,
        invert: p.invert,
        shadowBlur: p.shadowBlur,
        shadowColor: p.shadowColor,
        shadowX: p.shadowX,
        shadowY: p.shadowY,
        src: p.src,
        color: p.color,
        width: p.width,
        height: p.height,
        gradient: p.gradient,
        mask: p.mask,
        curves: p.curves,
        censor: p.censor,
        lut: p.lut,
        voiceFx: p.voiceFx,
        key: p.key,
        crop: cleanCrop(p.crop),
        flipX: p.flipX,
        flipY: p.flipY,
        clipBelow: p.clipBelow,
        matte: p.matte,
        shape: p.shape,
        radius: p.radius,
        path: p.path,
        hollow: p.hollow,
        trimStart: p.trimStart,
        trimEnd: p.trimEnd,
        z: p.z,
        rotX: p.rotX,
        rotY: p.rotY,
        parent: p.parent,
        bind: p.bind,
        pinned: p.pinned,
        folded: p.folded,
        motionBlur: p.motionBlur,
        wiggle: p.wiggle,
        dof: p.dof,
        tracking: p.tracking,
        reversed: p.reversed,
        subject: p.subject,
        front: p.front,
        vduration: p.vduration,
        clipStart: p.clipStart,
        trim: p.trim,
        speed: p.speed,
        volume: p.volume,
        backdrop: p.backdrop,
        focus: p.focus,
        follow: p.follow,
        stage: p.stage,
        enter: p.enter,
        muted: p.muted,
        duck: p.duck,
        beats: p.beats,
        audioTrack: p.audioTrack,
        trackClip: p.trackClip,
        transition: p.transition,
        sceneId: p.sceneId,
        text: p.text,
        wrap: p.wrap,
        title: p.title,
        count: p.count,
        air: p.air,
        doodle: p.doodle,
        cues: p.cues,
        captionStyle: p.captionStyle,
        speakers: p.speakers,
        accent: p.accent,
        hideSwear: p.hideSwear,
        textIn: p.textIn,
        mark: p.mark,
        markColor: p.markColor,
        fontSize: p.fontSize,
        fontFamily: p.fontFamily,
        fontWeight: p.fontWeight,
        fontStyle: p.fontStyle,
        align: p.align,
        strokeColor: p.strokeColor,
        strokeWidth: p.strokeWidth,
        visible: p.visible,
        blend: p.blend,
        inPoint: p.inPoint,
        outPoint: p.outPoint,
        fadeIn: p.fadeIn,
        fadeOut: p.fadeOut,
        keys: p.keys ? JSON.parse(JSON.stringify(p.keys)) : undefined
      }
      return { ...doc, layers: [...doc.layers, layer] }
    }
    case 'air.add': {
      const { air, color, inPoint, outPoint } = cmd.payload
      const clean = cleanAir(air)
      const next = applyCommand(doc, {
        type: 'layer.add',
        payload: {
          ...AIR_LOOK[clean.kind],
          ...(color ? { color } : {}),
          kind: 'solid',
          air: clean,
          x: doc.width / 2,
          y: doc.height / 2,
          width: doc.width,
          height: doc.height,
          inPoint,
          outPoint
        }
      })
      const layers = next.layers.slice(0, -1)
      let i = layers.length // снег не должен закрывать титры и субтитры
      while (i > 0 && ['text', 'captions', 'audio'].includes(layers[i - 1].kind)) i--
      layers.splice(i, 0, next.layers[next.layers.length - 1])
      return { ...next, layers }
    }
    case 'layer.air': {
      const { id, air } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.air) return l
          const next = cleanAir({ ...l.air, ...air })
          if (next.kind === l.air.kind) return { ...l, air: next }
          // другое явление: цвет и наложение его собственные, имя — если его не меняли руками
          const { name, ...look } = AIR_LOOK[next.kind]
          return { ...l, ...look, air: next, name: l.name === AIR_LOOK[l.air.kind].name ? name : l.name }
        })
      }
    }
    case 'doodle.add': {
      // пометка встаёт в бегунок на 3 секунды, по центру кадра, над остальными слоями
      const { doodle, color, x, y, width, height } = cmd.payload
      const clean = cleanDoodle(doodle)
      const box = doodleBox(clean.kind, doc.width, doc.height)
      const inPoint = Math.max(0, cmd.payload.inPoint ?? doc.time)
      const outPoint = Math.max(inPoint + 0.2, cmd.payload.outPoint ?? Math.min(Math.max(doc.duration, inPoint + 0.2), inPoint + 3))
      return applyCommand(doc, {
        type: 'layer.add',
        payload: {
          kind: 'solid',
          name: DOODLE_LOOK[clean.kind].name,
          color: color ?? doodleColor(clean.kind),
          doodle: clean,
          x: x ?? doc.width / 2,
          y: y ?? doc.height / 2,
          width: Math.max(8, width ?? box.width),
          height: Math.max(8, height ?? box.height),
          inPoint,
          outPoint
        }
      })
    }
    case 'layer.doodle': {
      const { id, doodle, width, height } = cmd.payload
      const box = (v: number | undefined, was: number | undefined): number | undefined => (v !== undefined && Number.isFinite(v) ? Math.max(8, v) : was)
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.doodle) return l
          const next = cleanDoodle({ ...l.doodle, ...doodle })
          const w = box(width, l.width)
          if (next.kind === l.doodle.kind) return { ...l, doodle: next, width: w, height: box(height, l.height) }
          // другой вид: рамка под его пропорции (если высоту не задали), имя — если его не меняли руками
          const [bw, bh] = DOODLE_LOOK[next.kind].box
          const name = l.name === DOODLE_LOOK[l.doodle.kind].name ? DOODLE_LOOK[next.kind].name : l.name
          const color = l.color === doodleColor(l.doodle.kind) ? doodleColor(next.kind) : l.color
          return { ...l, doodle: next, name, color, width: w, height: box(height, Math.max(8, Math.round(((w ?? 100) * bh) / bw))) }
        })
      }
    }
    case 'layer.remove': {
      const gone = doc.layers.find((l) => l.id === cmd.payload.id)
      const all = groupOf(doc.layers, cmd.payload.id)
      // кто ехал за удалённым, остаётся на месте и дальше сам по себе
      const orphans = doc.layers.filter((l) => l.parent === cmd.payload.id && !all.has(l.id))
      const freed = orphans.reduce((d, l) => applyCommand(d, { type: 'layer.parent', payload: { id: l.id, parent: null } }), doc)
      const next = { ...freed, layers: freed.layers.filter((l) => !all.has(l.id)) }
      return gone?.trackClip ? recomputeTrack(next) : next // клип дорожки: соседи смыкаются
    }
    case 'layer.visible': {
      const all = groupOf(doc.layers, cmd.payload.id)
      return { ...doc, layers: doc.layers.map((l) => (all.has(l.id) ? { ...l, visible: cmd.payload.visible } : l)) }
    }
    case 'layer.parent': {
      const { id, parent } = cmd.payload
      const host = parent ? doc.layers.find((l) => l.id === parent) : null
      if (parent && (!host || host.kind === 'audio' || parentLoops(doc.layers, id, parent))) return doc
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || l.kind === 'audio' || l.trackClip) return l
          // прежняя связка увезла слой — оставляем его там, куда увезла
          const at = l.parent ? place(doc.layers, doc.width, doc.height, { ...sampleLayer(l, doc.time), pinned: true, wiggle: undefined }, doc.time) : null
          const moved = at && !at._h && !l.z && !(['x', 'y', 'scale', 'rotation', 'z'] as const).some((p) => hasKeys(l, p))
          return {
            ...l,
            ...(moved ? { x: +at.x.toFixed(2), y: +at.y.toFixed(2), scale: +at.scale.toFixed(5), rotation: +at.rotation.toFixed(3) } : {}),
            parent: host?.id,
            bind: host ? bindOf(sampleLayer(host, doc.time)) : undefined
          }
        })
      }
    }
    case 'layer.text': {
      const { id, ...p } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id) return l
          const hot = p.text !== undefined && l.title?.hot
          return { ...l, ...p, ...(hot ? { title: { ...l.title!, hot: keepHot(hot, l.text ?? '', p.text ?? '') } } : {}) }
        })
      }
    }
    case 'layer.title': {
      const { id, style, hot } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || l.kind !== 'text') return l
          if (!style) return { ...l, title: undefined, stage: undefined }
          const title = { style, hot: hot ?? l.title?.hot }
          if (l.title?.style === style) return { ...l, title }
          const st = TITLES[style]
          const made = {
            ...l,
            title,
            color: st.color,
            accent: st.accent,
            align: st.align,
            ...titleBox(doc, st, l.scale)
          }
          // под крупным кадром у титра своё место: новый стиль другого роста встаёт туда же
          if (!hasHero(l.stage)) return made
          const set: Layer = { ...made, align: style === 'bars' || style === 'log' ? st.align : 'center' }
          return stageFit(set, doc)
        })
      }
    }
    case 'layer.stage': {
      const { id, kind, shots } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.title) return l
          const stage = kind ? { kind, shots: shots ?? l.stage?.shots } : undefined
          const made = { ...l, stage, focus: kind ? undefined : l.focus }
          if (hasHero(stage) === hasHero(l.stage)) return made
          const st = TITLES[l.title.style]
          if (!hasHero(stage)) {
            const own = { ...made, align: st.align }
            const back = stageUndo(own, { ...own, ...titleBox(doc, st, l.scale) }, doc)
            return { ...back, y: titleY(back, doc.height) }
          }
          // под кадром по центру и титр стоит по центру
          const set: Layer = { ...made, x: doc.width / 2, align: l.title.style === 'bars' || l.title.style === 'log' ? l.align : 'center' }
          return stageFit(set, doc)
        })
      }
    }
    case 'layer.audio': {
      const { id, ...set } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id) return l
          // новая громкость — на весь звук: точки её бы перекрыли
          const { volume: _v, ...keys } = l.keys ?? {}
          void _v
          return { ...l, ...set, keys: set.volume !== undefined && l.keys?.volume ? keys : l.keys }
        })
      }
    }
    case 'layer.clean': {
      // src — очищенный файл (вся дорожка с нуля, поэтому подрезка и место клипа те же); без src — вернуть исходный звук
      const { id, src } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || l.kind !== 'audio' || (!src && !l.clean)) return l
          const orig = l.clean ?? { src: l.src as string, audioTrack: l.audioTrack }
          return src ? { ...l, src, audioTrack: undefined, clean: orig } : { ...l, src: orig.src, audioTrack: orig.audioTrack, clean: undefined }
        })
      }
    }
    case 'layer.matte': {
      const { id, clipBelow, matte } = cmd.payload
      const mode = matte && MATTE_MODES.includes(matte) ? matte : undefined
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === id ? { ...l, clipBelow: !!clipBelow, matte: clipBelow && mode !== 'alpha' ? mode : undefined } : l))
      }
    }
    case 'layer.crop':
      return { ...doc, layers: doc.layers.map((l) => (l.id === cmd.payload.id ? { ...l, crop: cleanCrop(cmd.payload.crop) } : l)) }
    case 'layer.transform':
    case 'layer.effect':
    case 'layer.clip':
    case 'layer.beats':
    case 'layer.rename':
    case 'layer.blend':
    case 'layer.gradient':
    case 'layer.mask':
    case 'layer.curves':
    case 'layer.key':
    case 'layer.flip':
    case 'layer.lut':
    case 'layer.voicefx':
    case 'layer.censor':
    case 'layer.shape':
    case 'layer.motion':
    case 'layer.timing':
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === cmd.payload.id ? { ...l, ...cmd.payload } : l))
      }
    case 'layer.fit': {
      const { id, x, y, scale, backdrop, card, crop } = cmd.payload
      if (![x, y, scale].every(Number.isFinite)) return doc // размер картинки ещё не известен: слой не трогаем
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id) return l
          const { x: _x, y: _y, scale: _s, ...keys } = l.keys ?? {}
          void [_x, _y, _s]
          const next: Layer = { ...l, x, y, scale, backdrop, crop: cleanCrop(crop), keys: l.keys && keys }
          if (card) {
            delete next.keys?.rotation
            return { ...next, ...card, enter: 'pop' }
          }
          // была карточкой: наклон, скругление и тень уходят вместе с ней
          if (l.enter === 'pop')
            return { ...next, rotation: 0, radius: undefined, shadowBlur: undefined, shadowColor: undefined, shadowX: undefined, shadowY: undefined, enter: undefined }
          return next
        })
      }
    }
    case 'layer.zoom': {
      const { id, kind, t } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id) return l
          const { scale: _s, ...rest } = withoutSpots(l.keys) ?? {}
          void _s
          const scale = zoomKeys(doc, l, kind, t ?? doc.time)
          return { ...l, keys: scale ? { ...rest, scale } : rest }
        })
      }
    }
    case 'layer.spot': {
      const { id, t, light, color, ...spot } = cmd.payload
      const l = doc.layers.find((o) => o.id === id)
      if (!l || !['video', 'image', 'scene'].includes(l.kind) || ![spot.x, spot.y].every(Number.isFinite)) return doc
      const size = layerSize(l)
      const flat = Math.abs(l.rotation) < 0.01 && size.w > 0 && !((l.flipX || l.flipY) && cropActive(l.crop))
      const move = spotKeys(doc, l, spot, t ?? doc.time, flat ? cropBox(size.w, size.h, l.crop) : null)
      const next = { ...doc, layers: doc.layers.map((o) => (o === l ? { ...l, keys: { ...l.keys, ...move.keys } } : o)) }
      if (!light) return next
      // рамка загорается на подъезде и гаснет, когда камера трогается назад; едет вместе с записью
      const box = spot.box ?? { w: doc.width * 0.34, h: doc.height * 0.2 }
      const go = move.there - move.start
      const made = applyCommand(next, {
        type: 'doodle.add',
        payload: { doodle: { kind: 'light', draw: 0.5 }, color, x: spot.x, y: spot.y, width: box.w, height: box.h, inPoint: +(move.start + go * 0.5).toFixed(3), outPoint: +Math.min(move.end, move.leave + go * 0.3).toFixed(3) }
      })
      const had = new Set(doc.layers.map((o) => o.id))
      const bind = bindOf(sampleLayer(l, move.start))
      return { ...made, layers: made.layers.map((o) => (had.has(o.id) ? o : { ...o, parent: id, bind, fadeOut: Math.min(0.3, go * 0.4) })) }
    }
    case 'captions.set': {
      const { id, cues } = cmd.payload
      if (!cues.length) return doc
      const span = { clipStart: 0, inPoint: cues[0].from, outPoint: Math.min(doc.duration, cues[cues.length - 1].to) }
      if (id) {
        const layers = doc.layers.map((l) => (l.id === id && l.kind === 'captions' ? { ...l, ...span, cues } : l))
        return { ...doc, layers }
      }
      return applyCommand(doc, {
        type: 'layer.add',
        payload: { ...captionLook(doc), ...span, kind: 'captions', name: 'Субтитры', cues, ...nextSpeaker(doc) }
      })
    }
    case 'captions.speakers': {
      const { id } = cmd.payload
      const speakers = cleanSpeakers(cmd.payload.speakers, doc.layers)
      return { ...doc, layers: doc.layers.map((l) => (l.id === id && l.kind === 'captions' ? { ...l, speakers } : l)) }
    }
    case 'captions.who': {
      const { id, index, who } = cmd.payload
      const pick = new Set(index)
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.cues) return l
          if (!(who >= 0 && who < Math.max(1, l.speakers?.length ?? 0))) return l
          return {
            ...l,
            cues: l.cues.map((c, i) => {
              if (!pick.has(i)) return c
              const { who: _w, ...rest } = c
              void _w
              return who > 0 ? { ...rest, who } : rest
            })
          }
        })
      }
    }
    case 'captions.cue': {
      const { id, index, text } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          const cue = l.id === id ? l.cues?.[index] : undefined
          if (!cue || !l.cues) return l
          const next = text.trim() ? [retext(cue, text)] : []
          return { ...l, cues: [...l.cues.slice(0, index), ...next, ...l.cues.slice(index + 1)] }
        })
      }
    }
    case 'layer.copy': {
      const { id } = cmd.payload
      const src = doc.layers.find((l) => l.id === id)
      if (!src) return doc
      const all = groupOf(doc.layers, id)
      const ids = new Map<string, string>()
      const copies = doc.layers
        .filter((l) => all.has(l.id))
        .map((l) => {
          // копия клипа дорожки — обычный слой поверх, а не ещё один кусок монтажа
          const { trackClip: _t, transition: _r, ...rest } = l
          void [_t, _r]
          const copy = { ...rest, id: nextId() }
          ids.set(l.id, copy.id)
          return l.id === id ? { ...copy, name: `${l.name} копия`, x: l.x + 20, y: l.y + 20 } : copy
        })
        .map((l) => (l.parent && ids.has(l.parent) ? { ...l, parent: ids.get(l.parent) } : l))
      // сама копия — последней: её и выделит окно
      const me = ids.get(id)
      return { ...doc, layers: [...doc.layers, ...copies.filter((l) => l.id !== me), ...copies.filter((l) => l.id === me)] }
    }
    case 'layer.paste': {
      const src = (cmd.payload.layers ?? []).filter((l) => l && typeof l.kind === 'string')
      if (!src.length) return doc
      if (src.some((l) => l.kind === 'scene' && !(l.sceneId && canNestScene(doc, l.sceneId)))) return doc
      const t = Math.max(0, Number(cmd.payload.t) || 0)
      const ids = new Map<string, string>()
      for (const l of src) ids.set(l.id, nextId())
      const fresh = src.map((l) => ({ ...l, id: ids.get(l.id)!, parent: l.parent ? ids.get(l.parent) : undefined }))
      // кусок монтажа: встраиваем в дорожку сразу после клипа под плейхедом, дорожка раздвинется сама
      if (fresh.length === 1 && fresh[0].trackClip) {
        const c = fresh[0]
        const clips = getTrackClips(doc)
        const at = clips.findIndex((x) => t >= (x.inPoint ?? 0) && t < (x.outPoint ?? 0))
        const len = clipLength(c)
        // временный inPoint строго между соседями: recomputeTrack отсортирует по нему и разложит встык
        const prev = at >= 0 ? clips[at] : clips[clips.length - 1]
        const nextIn = at >= 0 && at + 1 < clips.length ? (clips[at + 1].inPoint ?? 0) : (prev?.outPoint ?? 0) + 1
        const tmp = prev ? ((prev.inPoint ?? 0) + nextIn) / 2 : 0
        const placed: Layer = {
          ...c,
          transition: undefined,
          fadeIn: 0,
          fadeOut: 0,
          inPoint: tmp,
          outPoint: tmp + len,
          keys: shiftKeys(c.keys, tmp - (c.inPoint ?? 0))
        }
        // монтаж — нижний этаж: ставим над прежними клипами, под титры
        const lastClip = doc.layers.reduce((k, l, i) => (l.trackClip ? i : k), -1)
        const layers = [...doc.layers]
        layers.splice(lastClip + 1, 0, placed)
        return recomputeTrack({ ...doc, layers })
      }
      // копия куска монтажа рядом с другими слоями — обычный слой поверх
      const free = fresh.map((l) => {
        const { trackClip: _t, transition: _r, ...rest } = l
        void [_t, _r]
        return rest as Layer
      })
      const start = Math.min(...free.map((l) => l.inPoint ?? 0))
      const moved = free.map((l) => moveLayer(doc, l, (l.inPoint ?? 0) + t - start))
      // первый в списке — сам скопированный слой: ставим его последним, его и выделит окно
      return { ...doc, layers: [...doc.layers, ...moved.slice(1), moved[0]] }
    }
    case 'layer.move':
    case 'layer.cut': {
      const all = groupOf(doc.layers, cmd.payload.id)
      if (all.size > 1 && cmd.type === 'layer.move') {
        const me = doc.layers.find((l) => l.id === cmd.payload.id) as Layer
        const dt = (moveLayer(doc, me, cmd.payload.inPoint).inPoint ?? 0) - (me.inPoint ?? 0)
        return { ...doc, layers: doc.layers.map((l) => (all.has(l.id) ? moveLayer(doc, l, (l.inPoint ?? 0) + dt) : l)) }
      }
      if (all.size > 1 && cmd.type === 'layer.cut') {
        const { inPoint, outPoint } = cmd.payload
        return { ...doc, layers: doc.layers.map((l) => (all.has(l.id) ? cutLayer(doc, l, inPoint, outPoint) : l)) }
      }
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== cmd.payload.id || l.trackClip) return l
          return cmd.type === 'layer.move'
            ? moveLayer(doc, l, cmd.payload.inPoint)
            : cutLayer(doc, l, cmd.payload.inPoint, cmd.payload.outPoint)
        })
      }
    }
    case 'audio.add': {
      const { src, length, name, volume, fadeIn, fadeOut } = cmd.payload
      const len = Math.max(MIN_CLIP, length)
      const trim = Math.max(0, Math.min(cmd.payload.trim ?? 0, len - MIN_CLIP))
      const empty = !doc.layers.some((l) => l.kind !== 'audio')
      const t = Math.max(0, empty ? cmd.payload.t ?? 0 : Math.min(cmd.payload.t ?? 0, doc.duration - MIN_CLIP))
      const layer: Layer = {
        ...blankAudio(name ?? 'Звук'),
        src,
        vduration: len,
        trim,
        clipStart: t,
        inPoint: t,
        outPoint: +(t + len - trim).toFixed(3),
        volume,
        fadeIn,
        fadeOut
      }
      // звук в пустой сцене задаёт её длину; иначе длину держит картинка
      const duration = empty ? Math.max(layer.outPoint as number, doc.layers.length ? doc.duration : 0) : doc.duration
      return { ...doc, duration, layers: [layer, ...doc.layers] }
    }
    case 'audio.detach': {
      const v = doc.layers.find((l) => l.id === cmd.payload.id)
      if (!v || v.kind !== 'video' || !v.src) return doc
      const layer: Layer = {
        ...blankAudio(`${v.name} (звук)`),
        src: v.src,
        vduration: v.vduration,
        clipStart: v.clipStart ?? 0,
        trim: v.trim ?? 0,
        speed: v.speed,
        inPoint: v.inPoint ?? 0,
        outPoint: v.outPoint ?? doc.duration,
        fadeIn: v.fadeIn,
        fadeOut: v.fadeOut,
        volume: v.volume,
        keys: v.keys?.volume && { volume: v.keys.volume },
        audioTrack: v.audioTrack
      }
      return { ...doc, layers: [layer, ...doc.layers.map((l) => (l === v ? { ...l, muted: true } : l))] }
    }
    case 'layer.preset': {
      const pr = presetById(cmd.payload.preset)
      if (!pr) return doc
      return {
        ...doc,
        layers: doc.layers.map((l) =>
          l.id === cmd.payload.id
            ? {
                ...l,
                // цельный образ: цвето-поля ставим в значения пресета (blur/тень/маску не трогаем)
                brightness: pr.brightness ?? 1,
                contrast: pr.contrast ?? 1,
                saturate: pr.saturate ?? 1,
                grayscale: pr.grayscale ?? 0,
                sepia: pr.sepia ?? 0,
                hue: pr.hue ?? 0,
                invert: pr.invert ?? 0,
                curves: pr.curves
              }
            : l
        )
      }
    }
    case 'layer.reorder': {
      const i = doc.layers.findIndex((l) => l.id === cmd.payload.id)
      const me = doc.layers[i]
      // клипы монтажа лежат одним этажом, у звука этажа нет
      if (!me || me.trackClip || me.kind === 'audio') return doc
      const step = cmd.payload.dir === 'up' ? 1 : -1 // up = выше по z (ближе к концу массива)
      // свёрнутая связка — один этаж: и своя переезжает целиком, и чужую перешагиваем целиком
      const floor = (l: Layer): string => foldOf(doc.layers, l)?.id ?? l.id
      if (doc.layers.some((l) => l.kind === 'null' && l.folded)) {
        const mine = doc.layers.filter((l) => floor(l) === me.id)
        const rest = doc.layers.filter((l) => floor(l) !== me.id)
        const same = (a: Layer, b: Layer): boolean => floor(a) === floor(b) || !!(a.trackClip && b.trackClip)
        // место связки среди остальных — по ближнему к цели краю
        const edge = step > 0 ? mine[mine.length - 1] : mine[0]
        let j = rest.filter((l) => doc.layers.indexOf(l) < doc.layers.indexOf(edge)).length
        const ahead = (): Layer | undefined => rest[step > 0 ? j : j - 1]
        while (ahead()?.kind === 'audio') j += step
        const over = ahead()
        if (!over) return doc
        while (ahead() && (same(ahead() as Layer, over) || (over.trackClip && ahead()?.kind === 'audio'))) j += step
        return { ...doc, layers: [...rest.slice(0, j), ...mine, ...rest.slice(j)] }
      }
      let j = i + step
      while (doc.layers[j]?.kind === 'audio') j += step
      if (!doc.layers[j]) return doc
      // монтаж перешагиваем целиком, а не по клипу
      while (doc.layers[j].trackClip && (doc.layers[j + step]?.trackClip || doc.layers[j + step]?.kind === 'audio')) j += step
      const layers = doc.layers.filter((l) => l !== me)
      layers.splice(j, 0, me)
      return { ...doc, layers }
    }
    case 'key.set': {
      const { id, prop, t, v } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id) return l
          const keys = { ...(l.keys ?? {}) }
          keys[prop] = upsertKey(keys[prop], t, v)
          return { ...l, keys }
        })
      }
    }
    case 'key.move': {
      const { id, prop, t, to } = cmd.payload
      const at = Math.max(0, Math.min(doc.duration, to))
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          const key = l.id === id ? l.keys?.[prop]?.find((k) => Math.abs(k.t - t) <= 1e-4) : undefined
          if (!key) return l
          // плавность едет вместе с ключом; ключ, на который наехали, заменяется
          const rest = (l.keys?.[prop] ?? []).filter((k) => k !== key && Math.abs(k.t - at) > 1e-4)
          return { ...l, keys: { ...l.keys, [prop]: [...rest, { ...key, t: at }].sort((a, b) => a.t - b.t) } }
        })
      }
    }
    case 'key.remove': {
      const { id, prop, t } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.keys?.[prop]) return l
          const keys = { ...l.keys }
          const left = (keys[prop] as { t: number; v: number }[]).filter((k) => Math.abs(k.t - t) > 1e-4)
          if (left.length) keys[prop] = left
          else delete keys[prop]
          return { ...l, keys }
        })
      }
    }
    case 'key.clear': {
      const { id, prop } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.keys?.[prop]) return l
          const keys = { ...l.keys }
          delete keys[prop]
          return { ...l, keys }
        })
      }
    }
    case 'key.paste': {
      const { id, keys } = cmd.payload
      const copy = keys ? (JSON.parse(JSON.stringify(keys)) as Layer['keys']) : undefined
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === id ? { ...l, keys: copy } : l))
      }
    }
    case 'key.ease': {
      const { id, prop, ease } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.keys?.[prop]) return l
          const keys = { ...l.keys }
          // задаём пресет и снимаем произвольную кривую (пресет и безье взаимоисключаемы)
          keys[prop] = keys[prop]!.map((k) => ({ t: k.t, v: k.v, ease }))
          return { ...l, keys }
        })
      }
    }
    case 'key.bezier': {
      const { id, prop, bezier } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !l.keys?.[prop]) return l
          const keys = { ...l.keys }
          // кривая важнее пресета; снимаем ease, чтобы не путать индикацию
          keys[prop] = keys[prop]!.map((k) => ({ t: k.t, v: k.v, bezier }))
          return { ...l, keys }
        })
      }
    }
    case 'track.add': {
      const p = cmd.payload
      const { after: _a, before: _b, ...rest } = p
      void _a
      void _b
      const nested = p.kind === 'scene' ? getScene(doc, p.sceneId) : null
      if (p.kind === 'scene' && !(nested && canNestScene(doc, nested.id))) return doc
      const len = Math.max(MIN_CLIP, p.length ?? nested?.duration ?? 3)
      // временно ставим в конец (большой inPoint) — recomputeTrack разложит встык
      const clips = getTrackClips(doc)
      // дорожка раскладывается по inPoint: after / before — чуть позже начала того клипа или чуть раньше
      const ref = clips.find((c) => c.id === p.after || c.id === p.before)
      const start = ref
        ? (ref.inPoint ?? 0) + (ref.id === p.after ? 1e-3 : -1e-3)
        : clips.length
          ? (clips[clips.length - 1].outPoint ?? 0)
          : 0
      const base: NovaDocument = applyCommand(doc, {
        type: 'layer.add',
        payload: {
          // клип по умолчанию встаёт в центр кадра
          x: doc.width / 2,
          y: doc.height / 2,
          ...(nested ? { name: nested.name, width: doc.width, height: doc.height } : {}),
          ...rest,
          trackClip: true,
          inPoint: start,
          outPoint: start + len,
          trim: p.trim ?? 0,
          fadeIn: 0,
          fadeOut: 0
        }
      })
      // монтаж — нижний этаж: новый клип встаёт сразу над прежними, под титры и наклейки
      const added = base.layers[base.layers.length - 1]
      // after / before — встать в монтаже сразу после или перед этим клипом (стоп-кадр), иначе в конец
      const near = doc.layers.findIndex((l) => l.trackClip && (l.id === p.after || l.id === p.before))
      const at = near >= 0 ? near + (doc.layers[near].id === p.after ? 1 : 0) : doc.layers.reduce((k, l, i) => (l.trackClip ? i + 1 : k), 0)
      const layers = [...doc.layers.slice(0, at), added, ...doc.layers.slice(at)]
      return recomputeTrack({ ...base, layers })
    }
    case 'track.remove':
      return recomputeTrack({ ...doc, layers: doc.layers.filter((l) => l.id !== cmd.payload.id) })
    case 'track.reorder': {
      const clips = getTrackClips(doc)
      const i = clips.findIndex((c) => c.id === cmd.payload.id)
      if (i < 0) return doc
      const j = cmd.payload.dir === 'left' ? i - 1 : i + 1
      if (j < 0 || j >= clips.length) return doc
      const order = [...clips]
      ;[order[i], order[j]] = [order[j], order[i]]
      // переписываем inPoint/outPoint «чистым» порядком (индекс), СОХРАНЯЯ длину клипа;
      // recomputeTrack пересортирует по inPoint и разложит встык
      const pos = new Map(order.map((c, idx) => [c.id, idx]))
      const layers = doc.layers.map((l) => {
        const idx = pos.get(l.id)
        if (idx === undefined) return l
        return {
          ...l,
          inPoint: idx,
          outPoint: idx + clipLength(l),
          keys: shiftKeys(l.keys, idx - (l.inPoint ?? 0))
        }
      })
      return recomputeTrack({ ...doc, layers })
    }
    case 'track.trim': {
      const { id, startDelta = 0, endDelta = 0 } = cmd.payload
      const layers = doc.layers.map((l) => {
        if (l.id !== id || !l.trackClip) return l
        const len = clipLength(l)
        const sp = speedOf(l)
        const maxLen = maxClipLength(doc, { ...l, trim: 0 })
        let trim = l.trim ?? 0
        let newLen = len
        if (startDelta !== 0) {
          // двигаем левый край: меняем in-point источника и длину (правый край — на месте)
          const d = Math.max(-trim / sp, Math.min(len - 0.1, startDelta))
          trim = +(trim + d * sp).toFixed(4)
          newLen = len - d
        }
        if (endDelta !== 0) {
          newLen = Math.max(0.1, Math.min(maxLen - trim / sp, newLen + endDelta))
        } else if (startDelta !== 0) {
          newLen = Math.max(0.1, Math.min(maxLen - trim / sp, newLen))
        }
        const inP = l.inPoint ?? 0
        // срезали начало — содержимое уехало влево, ключи анимации едут вместе с ним
        const keys = shiftKeys(l.keys, ((l.trim ?? 0) - trim) / sp)
        return { ...l, trim, keys, outPoint: +(inP + newLen).toFixed(3) }
      })
      return recomputeTrack({ ...doc, layers })
    }
    case 'track.transition': {
      const { id, all, duration, kind, dir } = cmd.payload
      // по одному клипу за раз: предел длины следующего стыка зависит от уже заданных
      const targets = getTrackClips(doc)
        .slice(1) // у первого клипа нет соседа слева
        .filter((c) => all || c.id === id)
        .map((c) => c.id)
      let next = doc
      for (const tid of targets) {
        const room = maxTransition(next, tid)
        const layers = next.layers.map((l) => {
          if (l.id !== tid) return l
          const type = kind ?? l.transition?.type ?? 'dissolve'
          const want = duration ?? (l.fadeIn || DEFAULT_TRANSITION_SEC)
          const fadeIn = Math.max(0, Math.min(want, room))
          const def = transitionInfo(type).directional
            ? { type, dir: dir ?? l.transition?.dir ?? ('left' as const) }
            : { type }
          return { ...l, fadeIn, transition: fadeIn > 0 ? def : undefined }
        })
        next = recomputeTrack({ ...next, layers })
      }
      return next
    }
    case 'clip.speed': {
      const { id, speed } = cmd.payload
      const l = doc.layers.find((x) => x.id === id)
      if (!l || !(l.kind === 'video' || l.kind === 'audio' || l.kind === 'scene') || !(speed > 0)) return doc
      const layers = doc.layers.map((x) => (x === l ? setSpeed(doc, l, speed) : x))
      return l.trackClip ? recomputeTrack({ ...doc, layers }) : { ...doc, layers }
    }
    case 'layer.ramp': {
      const { id, file } = cmd.payload
      const l = doc.layers.find((x) => x.id === id)
      if (!l || l.kind !== 'video' || (!file && !l.ramp)) return doc
      const inP = l.inPoint ?? 0
      // сначала вернуть клип, каким он был до кривой (новая кривая считается от исходной записи, а не от прошлой кривой)
      const { ramp: was, _video: _v, ...rest } = l
      void _v
      const base: Layer = was
        ? { ...rest, src: was.src, vduration: was.length, trim: was.trim, clipStart: was.clipStart, speed: was.speed, outPoint: round3(inP + was.outLen) }
        : { ...rest }
      const oldLen = (l.outPoint ?? doc.duration) - inP
      const len = file ? file.length : (was?.outLen ?? oldLen)
      const k = len / (oldLen || 1)
      let keys = base.keys
      if (keys) {
        const out: NonNullable<Layer['keys']> = {}
        for (const p of Object.keys(keys) as AnimProp[]) out[p] = keys[p]?.map((q) => ({ ...q, t: +(inP + (q.t - inP) * k).toFixed(4) }))
        keys = out
      }
      const next: Layer = file
        ? {
            ...base,
            keys,
            src: file.src,
            vduration: file.length,
            trim: 0,
            clipStart: inP,
            speed: undefined,
            outPoint: round3(inP + file.length),
            ramp: {
              src: base.src as string,
              length: base.vduration,
              trim: base.trim ?? 0,
              clipStart: base.clipStart ?? 0,
              speed: base.speed,
              outLen: round3((base.outPoint ?? doc.duration) - inP),
              from: file.from,
              to: file.to,
              points: file.points,
              preset: file.preset
            }
          }
        : { ...base, keys }
      const layers = doc.layers.map((x) => (x === l ? next : x))
      return l.trackClip ? recomputeTrack({ ...doc, layers }) : { ...doc, layers }
    }
    case 'layer.front':
      return {
        ...doc,
        layers: doc.layers.map((l) => (l.id === cmd.payload.id ? { ...l, front: cmd.payload.front } : l))
      }
    case 'layer.subject': {
      const { id, subject, look } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          const s = subject === null ? undefined : (subject ?? l.subject)
          return l.id === id && l.kind === 'video' ? { ...l, subject: s && cleanSubject({ ...s, ...look }) } : l
        })
      }
    }
    case 'layer.replace': {
      const { id, src, name, vduration, size, was, fromStart } = cmd.payload
      const l0 = doc.layers.find((x) => x.id === id)
      if (!l0 || !['video', 'image', 'audio'].includes(l0.kind) || !src) return doc
      // кривая скорости, улучшение и переворот посчитаны по старой записи: сначала клип возвращается к ней
      let d = doc
      if (l0.ramp) d = applyCommand(d, { type: 'layer.ramp', payload: { id } })
      if (d.layers.find((x) => x.id === id)?.improved) d = applyCommand(d, { type: 'layer.improve', payload: { id } })
      if (d.layers.find((x) => x.id === id)?.reversed) d = applyCommand(d, { type: 'layer.reverse', payload: { id } })
      const l = d.layers.find((x) => x.id === id)!
      // вырезанный персонаж, объект перед титром и чистый голос — тоже от старой записи
      const { subject: _s, front: _f, clean: _c, audioTrack: _a, _video: _v, _img: _i, ...rest } = l
      void _s, void _f, void _c, void _a, void _v, void _i
      const next: Layer = { ...rest, src, ...(name ? { name } : {}) }
      if (vduration !== undefined) next.vduration = vduration > 0 ? vduration : undefined
      // кадр другого размера вписывается так же, как вписан старый
      if (size && was && size[0] > 0 && size[1] > 0 && was[0] > 0 && was[1] > 0 && l.kind !== 'audio') {
        const k = Math.min(was[0] / size[0], was[1] / size[1])
        next.scale = +((l.scale ?? 1) * k).toFixed(4)
      }
      if (l.kind !== 'image') {
        const sp = l.speed && l.speed > 0 ? l.speed : 1
        const inP = l.inPoint ?? 0
        // сколько секунд записи клип показывает (поверх монтажа видео идёт с clipStart)
        const startAt = l.trackClip ? inP : Math.min(inP, l.clipStart ?? inP)
        const used = (layerOut(l, d.duration) - startAt) * sp
        let trim = fromStart ? 0 : (l.trim ?? 0)
        const len = next.vduration
        if (len && trim + used > len) trim = Math.max(0, len - used)
        next.trim = +trim.toFixed(4)
        // новая запись короче клипа: клип укорачивается до её конца
        if (len && used > len - trim + 1e-3) next.outPoint = round3(startAt + (len - trim) / sp)
      }
      const layers = d.layers.map((x) => (x.id === id ? next : x))
      return l.trackClip ? recomputeTrack({ ...d, layers }) : { ...d, layers }
    }
    case 'layer.improve': {
      // клип остаётся на месте и показывает те же секунды: в улучшенном файле запись начинается с from
      const { id, file } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || l.kind !== 'video' || (!file && !l.improved)) return l
          const { improved: was, _video: _v, ...rest } = l
          void _v
          const base: Layer = was ? { ...rest, src: was.src, vduration: was.length, trim: +((rest.trim ?? 0) + was.from).toFixed(4) } : { ...rest }
          if (!file) return base
          return {
            ...base,
            src: file.src,
            vduration: file.length,
            trim: +Math.max(0, (base.trim ?? 0) - file.from).toFixed(4),
            improved: { src: base.src as string, length: base.vduration, trim: base.trim ?? 0, from: file.from, to: file.to, stab: file.stab, denoise: file.denoise }
          }
        })
      }
    }
    case 'layer.reverse': {
      const { id, file } = cmd.payload
      return {
        ...doc,
        layers: doc.layers.map((l) => {
          if (l.id !== id || !!file === !!l.reversed) return l
          const { reversed: was, _video: _v, ...rest } = l
          void _v
          // клип остаётся на месте и показывает те же секунды записи, только с другого конца
          const sp = speedOf(l)
          const inP = l.inPoint ?? 0
          const a = (l.trim ?? 0) + (inP - (l.clipStart ?? 0)) * sp
          const b = a + (layerOut(l, doc.duration) - inP) * sp
          const end = file?.to ?? was?.to ?? 0
          const trim = +Math.max(0, end - b).toFixed(4)
          return file
            ? { ...rest, src: file.src, trim, clipStart: inP, vduration: file.length, reversed: { src: l.src as string, length: l.vduration, from: file.from, to: file.to } }
            : { ...rest, src: was?.src, trim, clipStart: inP, vduration: was?.length }
        })
      }
    }
    case 'track.beat':
      return snapCuts(doc, cmd.payload.marks)
    case 'track.split': {
      const { id, t } = cmd.payload
      const free = id ? doc.layers.find((l) => l.id === id && !l.trackClip) : undefined
      if (free) {
        const out = layerOut(free, doc.duration)
        if (t - (free.inPoint ?? 0) < MIN_CLIP || out - t < MIN_CLIP) return doc
        // содержимое не сдвигается, поэтому источник и ключи у половин общие
        const { _video: _v, ...half } = free
        void _v
        const a: Layer = { ...free, outPoint: t, fadeOut: 0 }
        const b: Layer = { ...half, id: nextId(), inPoint: t, outPoint: free.outPoint ?? doc.duration, fadeIn: 0 }
        return { ...doc, layers: doc.layers.flatMap((l) => (l === free ? [a, b] : [l])) }
      }
      const clips = getTrackClips(doc)
      const fits = (c: Layer): boolean =>
        t - (c.inPoint ?? 0) >= MIN_CLIP &&
        (c.outPoint ?? 0) - t >= MIN_CLIP &&
        // внутри выходного перехода не режем: правый кусок оказался бы правее следующего клипа
        (!c.fadeOut || t <= (c.outPoint ?? 0) - c.fadeOut)
      // на стыке с переходом под плейхедом два клипа — берём входящий (он сверху)
      const c = id ? clips.find((x) => x.id === id && fits(x)) : [...clips].reverse().find(fits)
      if (!c) return doc
      const inP = c.inPoint ?? 0
      const outP = c.outPoint ?? 0
      const { _img, _video, ...rest } = c
      const left: Layer = { ...c, outPoint: t, fadeOut: 0, fadeIn: Math.min(c.fadeIn ?? 0, t - inP) }
      const right: Layer = {
        ...rest,
        _img,
        id: nextId(),
        inPoint: t,
        outPoint: outP,
        trim: +((c.trim ?? 0) + (t - inP) * speedOf(c)).toFixed(4),
        fadeIn: 0,
        transition: undefined
      }
      void _video // правой половине нужен свой <video>: она стоит на другом месте источника
      const layers = doc.layers.flatMap((l) => (l.id === c.id ? [left, right] : [l]))
      return recomputeTrack({ ...doc, layers })
    }
    case 'layer.bundle': {
      // Связать выбранные слои: невидимая связка в их середине, они едут за ней. Связку двигают одну.
      const want = new Set(cmd.payload.ids)
      const pick = doc.layers.filter((l) => want.has(l.id) && l.kind !== 'audio' && l.kind !== 'camera' && !l.trackClip)
      const under = (l: Layer): boolean => {
        let up = l.parent
        for (let i = 0; up && i < 16; i++) {
          if (want.has(up)) return true
          up = doc.layers.find((o) => o.id === up)?.parent
        }
        return false
      }
      const roots = pick.filter((l) => !under(l)) // кто уже едет за выбранным, едет за ним и дальше
      if (pick.length < 2 || !roots.length) return doc
      const at = roots.map((l) => place(doc.layers, doc.width, doc.height, sampleLayer(l, doc.time), doc.time))
      const x = Math.round(at.reduce((s, l) => s + l.x, 0) / at.length)
      const y = Math.round(at.reduce((s, l) => s + l.y, 0) / at.length)
      const added = applyCommand(doc, { type: 'layer.add', payload: { kind: 'null', name: cmd.payload.name?.trim() || 'Связка', x, y, folded: true } })
      const host = added.layers[added.layers.length - 1]
      const layers = added.layers.slice(0, -1)
      const top = Math.max(...pick.map((l) => layers.findIndex((o) => o.id === l.id)))
      layers.splice(top + 1, 0, host) // в списке связка встаёт на место верхнего из слоёв
      return roots.reduce((d, l) => applyCommand(d, { type: 'layer.parent', payload: { id: l.id, parent: host.id } }), { ...added, layers })
    }
    case 'layer.unbundle': {
      // Развязать: слои остаются там, где их видно, связка уходит
      const host = doc.layers.find((l) => l.id === cmd.payload.id)
      if (host?.kind !== 'null') return doc
      const open = { ...doc, layers: doc.layers.map((l) => (l === host ? { ...l, folded: undefined } : l)) }
      return applyCommand(open, { type: 'layer.remove', payload: { id: host.id } })
    }
    case 'mark.add': {
      const t = round3(Math.max(0, Math.min(doc.duration, cmd.payload.t)))
      const marks = doc.marks ?? []
      if (marks.some((m) => Math.abs(m.t - t) < 1 / 120)) return doc // метка тут уже стоит
      const mark: Mark = { id: nextMarkId(marks), t, label: cmd.payload.label?.trim() || undefined, color: markColor(cmd.payload.color) }
      return { ...doc, marks: [...marks, mark].sort((a, b) => a.t - b.t) }
    }
    case 'mark.edit': {
      const { id, t, label, color } = cmd.payload
      const marks = doc.marks ?? []
      if (!marks.some((m) => m.id === id)) return doc
      const next = marks.map((m) =>
        m.id !== id
          ? m
          : {
              ...m,
              t: t === undefined ? m.t : round3(Math.max(0, Math.min(doc.duration, t))),
              label: label === undefined ? m.label : label.trim() || undefined,
              color: color === undefined ? m.color : markColor(color)
            }
      )
      return { ...doc, marks: next.sort((a, b) => a.t - b.t) }
    }
    case 'mark.remove': {
      const marks = (doc.marks ?? []).filter((m) => m.id !== cmd.payload.id)
      return marks.length === (doc.marks ?? []).length ? doc : { ...doc, marks: marks.length ? marks : undefined }
    }
    case 'mark.clear':
      return doc.marks?.length ? { ...doc, marks: undefined } : doc
    case 'scene.add': {
      const { scenes, activeId } = ensureScenes(doc)
      const synced = writeBackActive(scenes, activeId, doc)
      const id = nextSceneId()
      const newScene: Scene = {
        id,
        name: cmd.payload.name?.trim() || `Сцена ${synced.length + 1}`,
        layers: [],
        duration: doc.duration,
        time: 0
      }
      return {
        ...doc,
        scenes: [...synced, newScene],
        activeSceneId: id,
        layers: [],
        marks: undefined,
        duration: newScene.duration,
        time: 0
      }
    }
    case 'scene.build': {
      const { id, name, duration, layers, insert } = cmd.payload
      const { scenes, activeId } = ensureScenes(doc)
      const synced = writeBackActive(scenes, activeId, doc)
      const old = synced.find((s) => s.id === id)
      const sid = old?.id ?? nextSceneId()
      const title = name?.trim() || old?.name || `Сцена ${synced.length + 1}`
      const slot: Scene = { id: sid, name: title, layers: [], duration, time: 0, marks: old?.marks }
      const slots = old ? synced.map((s) => (s.id === sid ? slot : s)) : [...synced, slot]
      let made: NovaDocument = { ...doc, scenes: slots, activeSceneId: sid, layers: [], marks: slot.marks, duration, time: 0 }
      const ids = new Map<string, string>()
      for (const { ref, look, parent, ...l } of layers) {
        const n = made.layers.length
        made = applyCommand(made, { type: 'layer.add', payload: { ...l, parent } })
        const added = made.layers[n]
        if (!added) continue // сцена внутри самой себя
        ids.set(ref, added.id)
        if (!look) continue
        made = applyCommand(made, { type: 'layer.title', payload: { id: added.id, ...look } })
        // размер, цвет и место из описания важнее тех, что принёс стиль
        const own = Object.fromEntries((['fontSize', 'wrap', 'color', 'align'] as const).filter((k) => l[k] !== undefined).map((k) => [k, l[k]]))
        made = { ...made, layers: made.layers.map((o) => (o.id === added.id ? { ...o, ...own } : o)) }
      }
      // имена из описания → настоящие id; движение родителя считается от его неподвижной позы
      const built = made.layers.map((l) => {
        const host = l.parent ? made.layers.find((o) => o.id === ids.get(l.parent as string)) : undefined
        return { ...l, parent: host?.id, bind: host && bindOf(host) }
      })
      if (built.some((l) => l.parent && parentLoops(built, l.id, l.parent))) return doc
      const done = slots.map((s) => (s.id === sid ? { ...s, layers: built } : s))
      if (sid === activeId) return { ...doc, scenes: done, activeSceneId: sid, layers: built, marks: slot.marks, duration, time: 0 }
      const next: NovaDocument = { ...doc, scenes: done, activeSceneId: activeId }
      if (!insert) return next
      const was = new Set(next.layers.map((l) => l.id))
      const put = applyCommand(next, { type: 'track.add', payload: { kind: 'scene', sceneId: sid } })
      if (insert === 'end') return put
      // вступление: клип встаёт перед всеми, дорожка сдвигается за ним
      return recomputeTrack({
        ...put,
        layers: put.layers.map((l) => (was.has(l.id) ? l : { ...l, inPoint: -1e4, outPoint: -1e4 + clipLength(l) }))
      })
    }
    case 'scene.switch': {
      const { scenes, activeId } = ensureScenes(doc)
      if (cmd.payload.id === activeId) return { ...doc, scenes, activeSceneId: activeId }
      const synced = writeBackActive(scenes, activeId, doc)
      const target = synced.find((s) => s.id === cmd.payload.id)
      if (!target) return doc
      return {
        ...doc,
        scenes: synced,
        activeSceneId: target.id,
        layers: target.layers,
        marks: target.marks,
        duration: target.duration,
        time: target.time
      }
    }
    case 'scene.rename': {
      const { scenes, activeId } = ensureScenes(doc)
      return {
        ...doc,
        scenes: scenes.map((s) => (s.id === cmd.payload.id ? { ...s, name: cmd.payload.name } : s)),
        activeSceneId: doc.activeSceneId ?? activeId
      }
    }
    case 'scene.remove': {
      const { scenes, activeId } = ensureScenes(doc)
      if (scenes.length <= 1) return doc // последнюю сцену удалять нельзя
      const synced = writeBackActive(scenes, activeId, doc)
      const idx = synced.findIndex((s) => s.id === cmd.payload.id)
      if (idx < 0) return doc
      // клипы, показывавшие удалённую сцену, уходят вместе с ней
      const remaining = synced
        .filter((s) => s.id !== cmd.payload.id)
        .map((s) => dropSceneRefs(s, cmd.payload.id, doc))
      // удалили активную — переключаемся на соседнюю
      if (cmd.payload.id === activeId) {
        const ns = remaining[Math.min(idx, remaining.length - 1)]
        return {
          ...doc,
          scenes: remaining,
          activeSceneId: ns.id,
          layers: ns.layers,
          marks: ns.marks,
          duration: ns.duration,
          time: ns.time
        }
      }
      const act = remaining.find((s) => s.id === activeId) as Scene
      return {
        ...doc,
        scenes: remaining,
        activeSceneId: activeId,
        layers: act.layers,
        duration: act.duration,
        time: act.time
      }
    }
    default:
      return doc
  }
}
