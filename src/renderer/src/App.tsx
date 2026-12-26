import { useEffect, useRef, useState, useMemo } from 'react'
import { bus } from './core/appBus'
import { renderDocument, layerSize, layerHandles, computeAlign, computeAlignMany, placedLayer, type Pt, type AlignManyOp } from './core/renderer'
import { foldOf, groupOf } from './core/place'
import { snapper, type SnapLines } from './core/snap'
import { MotionPanel, StrokePanel } from './ui/MotionPanel'
import { loadImages } from './core/images'
import { loadVideos, seekVideos, syncVideos, pauseVideos } from './core/video'
import { applyAudio, resumeAudio, beginAudioRecord, endAudioRecord } from './core/audio'
import { installMcpBridge } from './core/mcpBridge'
import { serializeProject } from './core/project'
import { collect,
  markClean,
  newProject,
  openText,
  openVersion,
  relink,
  save as saveSession,
  startSession,
  takeRecovery,
  useSession
} from './core/session'
import { baseName } from '../../shared/media'
import { sampleLayer, sampleProp, hasKeys, timingAlpha } from './core/anim'
import { getTrackClips, maxTransition } from './core/track'
import { canNestScene, getScene } from './core/scenes'
import { ACCEPT, importFiles, overlaySpan } from './core/importMedia'
import { transitionInfo, type TransitionDir, type TransitionType } from './core/transitions'
import type { ExportPlan, ExportSettings } from './core/exportSettings'
import { curvesActive, curveLUT } from './core/curves'
import { PRESETS } from './core/presets'
import { exportMp4, exportNative, mp4Supported } from './core/encode'
import { applyCommand } from './core/commands'
import { ANIM_PROPS, BLEND_MODES, ZERO_DEFAULT_PROPS, type NovaDocument, type Layer, type AnimProp, type Ease, type ColorCurves, type CurvePoints, type MatteMode, isUnseen } from './core/document'
import { Icon } from './ui/Icon'
import { Timeline, layerIcon, shownName } from './ui/Timeline'
import { AudioPanel } from './ui/AudioPanel'
import { SpeedPanel } from './ui/SpeedPanel'
import { PausePanel } from './ui/PausePanel'
import { VoicePanel } from './ui/VoicePanel'
import { freezeFrame } from './core/freeze'
import { FitPanel } from './ui/FitPanel'
import { ZoomPanel, type SpotStay } from './ui/ZoomPanel'
import { SpotPicker, type SpotPick } from './ui/SpotPicker'
import { VoiceOver } from './ui/VoiceOver'
import { LookPanel } from './ui/LookPanel'
import { BeatPanel } from './ui/BeatPanel'
import { AirPanel } from './ui/AirPanel'
import { addFromLibrary, LIBRARY_DRAG, loadLibrary } from './core/library'
import { FocusPanel } from './ui/FocusPanel'
import { FollowPanel } from './ui/FollowPanel'
import { CutoutPanel } from './ui/CutoutPanel'
import { canStandBehind } from './core/cutout'
import { clickCut, cutState, drawCut, useCutPick } from './core/cutPick'
import { CaptionsPanel } from './ui/CaptionsPanel'
import { TextPanel } from './ui/TextPanel'
import { titleY } from './core/titles'
import { textFxTime } from './core/textDraw'
import { CaptionsDialog } from './ui/CaptionsDialog'
import { TextCutDialog } from './ui/TextCutDialog'
import { EmojiPanel } from './ui/EmojiPanel'
import { addEmoji } from './core/emoji'
import { Scene3dDialog } from './ui/Scene3dDialog'
import { DoodlePanel } from './ui/DoodlePanel'
import { AiConnectDialog, clientName, liveClients, useAiStatus } from './ui/AiConnectDialog'
import { ChatPanel } from './ui/ChatPanel'
import { fpsOf } from './core/media'
import { RecentButton, RecentList } from './ui/RecentMenu'
import { VersionsButton } from './ui/VersionsMenu'
import { StashPanel } from './ui/StashPanel'
import { CoverButton } from './ui/CoverButton'
import { ChromaPanel } from './ui/ChromaPanel'
import { CropPanel } from './ui/CropPanel'
import { HistoryButton } from './ui/HistoryMenu'
import { ToolRail } from './ui/ToolRail'
import { Pult } from './ui/Pult'
import { UpdateBadge } from './ui/UpdateBadge'
import { ReplaceButton } from './ui/ReplaceButton'
import { ImprovePanel } from './ui/ImprovePanel'
import { CensorPanel } from './ui/CensorPanel'
import { LutPanel } from './ui/LutPanel'
import { ReframeButton } from './ui/ReframeButton'
import { drawSafeZones } from './core/safezone'
import { autoColor, autoColorAll } from './core/autocolor'
import { HotkeysDialog } from './ui/HotkeysDialog'
import { DOODLE_DEFAULT } from './core/doodle'
import { SPOT } from './core/zoom'
import { stageText, useScene3d } from './core/scene3d'
import { TransitionPanel } from './ui/TransitionPanel'
import { LibraryPanel } from './ui/LibraryPanel'
import { ExportDialog } from './ui/ExportDialog'

// Свойства-трансформы (остальные анимируемые — эффекты)
const TRANSFORM = new Set<AnimProp>(['x', 'y', 'scale', 'rotation', 'opacity'])

// Доступные семейства шрифтов для текстовых слоёв
// Цвет тени для <input type=color> (ему нужен #rrggbb); rgba/пусто -> чёрный
function shadowHex(c: string | undefined): string {
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#000000'
}

// Русские подписи режимов наложения (ключ — значение BlendMode)
const BLEND_LABEL: Record<string, string> = {
  normal: 'обычный',
  multiply: 'умножение',
  screen: 'экран',
  overlay: 'перекрытие',
  darken: 'затемнение',
  lighten: 'осветление',
  'color-dodge': 'осветл. основы',
  'color-burn': 'затемн. основы',
  'hard-light': 'жёсткий свет',
  'soft-light': 'мягкий свет',
  difference: 'разница',
  exclusion: 'исключение',
  hue: 'цв. тон',
  saturation: 'насыщенность',
  color: 'цветность',
  luminosity: 'яркость'
}

// Генерим пример картинки прямо в рантайме — чтобы не зависеть от файла-ассета.
function makeSampleImage(): string {
  const c = document.createElement('canvas')
  c.width = 400
  c.height = 300
  const x = c.getContext('2d') as CanvasRenderingContext2D
  const g = x.createLinearGradient(0, 0, 400, 300)
  g.addColorStop(0, '#ff7a59')
  g.addColorStop(1, '#4c8dff')
  x.fillStyle = g
  x.fillRect(0, 0, 400, 300)
  x.fillStyle = 'rgba(255,255,255,0.92)'
  x.font = 'bold 40px Segoe UI, sans-serif'
  x.fillText('Nova', 24, 56)
  return c.toDataURL('image/png')
}

// «сегодня в 14:05» — для копии несохранённой работы
function whenText(at: number): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  const today = d.toDateString() === new Date().toDateString()
  return today ? `сегодня в ${time}` : `${d.toLocaleDateString('ru', { day: 'numeric', month: 'long' })} в ${time}`
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const NO_LINES: SnapLines = { x: [], y: [] }

// Хит-тест тела слоя на момент time (с учётом анимации и поворота вокруг центра).
function hitBody(doc: NovaDocument, p: Pt, selected: string | null = null): string | null {
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    // сквозь снег и пыль мышь берёт то, что под ними
    if (doc.layers[i].visible === false || doc.layers[i].air) continue
    // невидимую связку берут мышью, только когда она уже выбрана
    if (isUnseen(doc.layers[i]) && !(doc.layers[i].kind === 'null' && doc.layers[i].id === selected)) continue
    if (timingAlpha(doc.layers[i], doc.time, doc.duration) === null) continue // вне окна — не ловим
    const l = placedLayer(doc, doc.layers[i])
    if (l.opacity <= 0 && doc.layers[i].opacity > 0) continue // позади камеры
    // точка внутри четырёхугольника, если она по одну сторону от всех его граней
    const { corners } = layerHandles(l)
    const side = corners.map((a, k) => {
      const b = corners[(k + 1) % 4]
      return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    })
    if (side.every((s) => s >= 0) || side.every((s) => s <= 0)) return foldOf(doc.layers, doc.layers[i])?.id ?? l.id
  }
  return null
}

// Куда и насколько едет слой в кадре, если сдвинуть его собственные x и y на единицу: привязка,
// камера и глубина растягивают и поворачивают этот сдвиг. Возвращает обратный пересчёт.
function dragScale(doc: NovaDocument, raw: Layer): (dx: number, dy: number) => Pt {
  const base = sampleLayer(raw, doc.time)
  const at = (x: number, y: number): Layer =>
    placedLayer(doc, { ...base, keys: undefined, wiggle: undefined, x: base.x + x, y: base.y + y })
  const [o, px, py] = [at(0, 0), at(1, 0), at(0, 1)]
  const [a, b, c, d] = [px.x - o.x, py.x - o.x, px.y - o.y, py.y - o.y]
  const det = a * d - b * c
  return Math.abs(det) < 1e-9 ? (x, y) => ({ x, y }) : (x, y) => ({ x: (d * x - b * y) / det, y: (a * y - c * x) / det })
}

type Grab =
  | { mode: 'rotate'; off: number }
  | { mode: 'wrap' }
  | { mode: 'resize'; startScale: number; startDist: number }
  | { mode: 'move'; sx: number; sy: number; lx: number; ly: number; ox: number; oy: number; back: (dx: number, dy: number) => Pt; snap: ReturnType<typeof snapper>; others: Rider[] }
// другие выбранные слои едут вместе с тем, за который взялись
type Rider = { id: string; ox: number; oy: number; back: (dx: number, dy: number) => Pt }

// Из выбранных — те, что не едут за другим выбранным: двигать их, а не детей (иначе сдвиг удвоится)
function rootsOf(layers: Layer[], ids: string[]): Layer[] {
  const want = new Set(ids)
  return layers.filter((l) => {
    if (!want.has(l.id) || l.kind === 'audio' || l.kind === 'camera') return false
    let up = l.parent
    for (let i = 0; up && i < 16; i++) {
      if (want.has(up)) return false
      up = layers.find((o) => o.id === up)?.parent
    }
    return true
  })
}

export function App(): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const voidRef = useRef<HTMLDivElement>(null)
  const didInit = useRef(false)
  const [voicing, setVoicing] = useState(false) // открыта запись озвучки
  const [aim, setAim] = useState<{ id: string; stay: SpotStay } | null>(null) // выбирают место на кадре, куда подъедет камера
  const [safe, setSafe] = useState(() => localStorage.getItem('nova.safeZones') === '1') // показать зоны интерфейса площадок
  const [zoom, setZoom] = useState<number | 'fit'>('fit') // 'fit' = вписать, число = масштаб 1:1*z
  const [doc, setDoc] = useState<NovaDocument>(bus.getDocument())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  // буфер обмена слоёв: снимок без служебных полей, переживает переход между сценами
  const clip = useRef<Layer[] | null>(null)
  const [stashAt, setStashAt] = useState<number | null>(null) // «Мои заготовки» открыты: высота окошка
  const [markEdit, setMarkEdit] = useState<string | null>(null) // открыта карточка метки
  const [chatOpen, setChatOpen] = useState(() => localStorage.getItem('nova.chat') === '1')
  const toggleChat = (on: boolean): void => {
    setChatOpen(on)
    localStorage.setItem('nova.chat', on ? '1' : '0')
  }
  const aiLive = liveClients(useAiStatus(5000))
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renamingSceneId, setRenamingSceneId] = useState<string | null>(null)
  const [bezierProp, setBezierProp] = useState<AnimProp | null>(null)
  const [curvesOpen, setCurvesOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [mp4Progress, setMp4Progress] = useState<{ done: number; total: number; startedAt: number; label?: string } | null>(null)
  const exportAbort = useRef<AbortController | null>(null)
  const [jointId, setJointId] = useState<string | null>(null) // выбранный стык = id входящего клипа
  const playUntil = useRef<number | null>(null) // «проиграть стык»: где остановиться
  const renderSeq = useRef(0) // порядковые номера перерисовок: опоздавшая не должна затереть новую
  const renderedSeq = useRef(0)
  const [guides, setGuides] = useState<SnapLines>(NO_LINES)
  const [captioning, setCaptioning] = useState<{ replaceId?: string } | null>(null) // окно автосубтитров
  const [textCut, setTextCut] = useState(false) // окно «Монтаж по тексту»
  const [emojiAt, setEmojiAt] = useState<number | null>(null) // окошко эмодзи открыто: его высота
  const [dropping, setDropping] = useState(false) // над окном держат файлы
  const session = useSession()
  const [toast, setToast] = useState<string | null>(null)
  const [scene3d, setScene3d] = useState(false) // окно 3D-сцены
  const job3d = useScene3d()
  const [late, setLate] = useState(0) // кадр видео пришёл с опозданием: перерисовать
  const cutPick = useCutPick() // выбор объекта для вырезания
  const toastTimer = useRef<number | undefined>(undefined)

  const [library, setLibrary] = useState(false)
  function showToast(msg: string): void {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }

  useEffect(() => {
    if (!job3d.ready) return
    setScene3d(false)
    selectLayer(job3d.ready)
    showToast('3D-сцена готова и стоит в ролике')
  }, [job3d.ready])
  useEffect(() => {
    if (job3d.error) showToast(`3D-сцена не собралась: ${job3d.error}`)
  }, [job3d.error])

  const grab = useRef<{ id: string; g: Grab } | null>(null)
  const selRef = useRef<string | null>(null)
  selRef.current = selectedId
  // выбрано несколько слоёв (Ctrl/Shift+щелчок): все они, вместе с основным selectedId; один — пусто
  const sideRef = useRef<HTMLElement>(null)
  const [sideShare, setSideShare] = useState(() => Number(localStorage.getItem('nova.side.share')) || 0.38)
  const [onlyNow, setOnlyNow] = useState(false)
  const [multi, setMulti] = useState<string[]>([])
  const multiRef = useRef<string[]>([])
  multiRef.current = multi
  // частоту кадров записей узнаём заранее: шаг «на кадр» идёт по ней
  useEffect(() => {
    for (const l of doc.layers) if (l.kind === 'video' && l.src) fpsOf(l.src)
  }, [doc.layers])
  // выбор сменили в обход (вставка, отмена) или слоёв уже нет — несколько выбранных больше не в силе
  useEffect(() => {
    if (!multi.length) return
    const live = multi.filter((id) => doc.layers.some((l) => l.id === id))
    if (!selectedId || !live.includes(selectedId)) setMulti([])
    else if (live.length !== multi.length) setMulti(live.length > 1 ? live : [])
  }, [doc.layers, selectedId, multi])
  const jointRef = useRef<string | null>(null)
  jointRef.current = jointId
  const animClipRef = useRef<Layer['keys']>(undefined) // буфер скопированной анимации
  const [hasAnimClip, setHasAnimClip] = useState(false)
  const loopRef = useRef(loop)
  loopRef.current = loop
  const speedRef = useRef(speed)
  speedRef.current = speed
  const playingRef = useRef(playing)
  playingRef.current = playing
  const zoomRef = useRef<number | 'fit'>(zoom)
  zoomRef.current = zoom

  const ZOOM_MIN = 0.1
  const ZOOM_MAX = 8
  // текущий масштаб числом (для 'fit' — вычисляем из реального размера канваса)
  function currentZoom(): number {
    if (zoomRef.current !== 'fit') return zoomRef.current
    const c = canvasRef.current
    return c ? c.getBoundingClientRect().width / c.width : 1
  }
  // Насколько близко к ручке надо попасть, px документа: на экране это всегда одинаково,
  // но у мелкого слоя ручки не съедают его середину
  function reach(l: Layer): number {
    const px = 1 / currentZoom()
    const { w, h } = layerSize(l)
    return Math.min(12 * px, Math.max(5 * px, (Math.min(w, h) * l.scale) / 3))
  }
  function zoomBy(factor: number): void {
    const z = +Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, currentZoom() * factor)).toFixed(3)
    zoomRef.current = z // сразу, чтобы серия быстрых вызовов (колесо) накапливалась
    setZoom(z)
  }

  useEffect(() => bus.subscribe(setDoc), [])
  useEffect(() => installMcpBridge(), [])

  // Ctrl+колесо над холстом — зум (нативный listener, чтобы можно было preventDefault)
  useEffect(() => {
    const el = voidRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // стартовая сцена
  useEffect(() => {
    if (didInit.current) return
    didInit.current = true
    startSession()
    if (bus.getDocument().layers.length > 0) return // горячая перезагрузка: проект уже открыт, пример не подмешиваем
    bus.dispatch({
      type: 'layer.add',
      payload: { kind: 'image', src: makeSampleImage(), x: 360, y: 250, name: 'Пример (картинка)' }
    })
    bus.dispatch({
      type: 'layer.add',
      payload: {
        kind: 'solid',
        color: '#4c8dff',
        x: 880,
        y: 470,
        width: 340,
        height: 200,
        opacity: 0.85,
        name: 'Плашка'
      }
    })
    markClean()
  }, [])

  // перерисовка
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const seq = ++renderSeq.current
    loadImages(doc)
      .then(() => loadVideos(doc, { near: doc.time }))
      .then(async () => {
        const ready = playing || (await seekVideos(doc, doc.time)) // на паузе/скрабе — точный кадр видео
        if (seq < renderedSeq.current) return // пока ждали перемотку, нарисовали кадр новее
        renderedSeq.current = seq
        // кадр не успел за отведённое время: рисуем что есть, а когда придёт — ещё раз
        if (!ready) void seekVideos(doc, doc.time, 5000).then((ok) => ok && seq === renderSeq.current && setLate((n) => n + 1))
        const choosing = cutPick?.part === null
        // при выборе объекта видна только запись: титр поверх закрывал бы персонажа
        const bare = choosing ? { ...doc, look: undefined, layers: doc.layers.slice(0, doc.layers.findIndex((l) => l.id === cutPick.target.host) + 1) } : doc
        // выбрана связка — пунктиром видно, кто в ней
        const host = !multi.length && selectedId ? bare.layers.find((l) => l.id === selectedId && l.kind === 'null') : undefined
        const outline = multi.length ? multi : host ? bare.layers.filter((l) => l.parent === host.id).map((l) => l.id) : []
        renderDocument(ctx, bare, choosing ? null : selectedId, true, undefined, 1 / currentZoom(), choosing ? [] : outline)
        if (choosing) drawCut(ctx, doc, cutPick, 1 / currentZoom())
        if (safe && !choosing) drawSafeZones(ctx, doc.width, doc.height, 1 / currentZoom())
        if (guides.x.length || guides.y.length) {
          ctx.save()
          ctx.strokeStyle = '#22d3ee'
          const px = 1 / currentZoom()
          ctx.lineWidth = px
          ctx.setLineDash([6 * px, 4 * px])
          ctx.beginPath()
          for (const x of guides.x) {
            ctx.moveTo(x, 0)
            ctx.lineTo(x, doc.height)
          }
          for (const y of guides.y) {
            ctx.moveTo(0, y)
            ctx.lineTo(doc.width, y)
          }
          ctx.stroke()
          ctx.restore()
        }
      })
  }, [doc, selectedId, multi, playing, guides, zoom, cutPick, late, safe])

  // воспроизведение: крутим время по requestAnimationFrame (через apply — без записи в undo)
  useEffect(() => {
    if (!playing) {
      pauseVideos()
      return
    }
    // Видео и звук ведём от таймлайна на каждом кадре: играет только то, что сейчас в кадре
    const sync = (d: NovaDocument): void => {
      syncVideos(d, d.time, speedRef.current)
      applyAudio(d, d.time)
    }
    sync(bus.getDocument())
    resumeAudio() // есть жест пользователя — можно снять паузу контекста
    let raf = 0
    let last = performance.now()
    const tick = (now: number): void => {
      const dt = (now - last) / 1000
      last = now
      const d = bus.getDocument()
      let nt = d.time + dt * speedRef.current
      const until = playUntil.current
      if (until !== null && nt >= until) {
        bus.apply({ type: 'time.set', payload: { t: until } })
        setPlaying(false)
        return
      }
      if (nt >= d.duration) {
        if (loopRef.current) {
          nt = 0 // луп: syncVideos сам перемотает видео на начало
        } else {
          bus.apply({ type: 'time.set', payload: { t: d.duration } })
          setPlaying(false) // дошли до конца — стоп
          return
        }
      }
      bus.apply({ type: 'time.set', payload: { t: nt } })
      sync(bus.getDocument())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      playUntil.current = null
      pauseVideos()
    }
  }, [playing])

  function toDoc(e: { clientX: number; clientY: number }): Pt {
    const canvas = canvasRef.current as HTMLCanvasElement
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height
    }
  }

  // установить свойство слоя «живьём» во время жеста: если анимировано — ключ на текущем времени, иначе статично
  function liveProp(id: string, prop: AnimProp, v: number): void {
    const d = bus.getDocument()
    const raw = d.layers.find((x) => x.id === id)
    if (!raw) return
    if (hasKeys(raw, prop)) bus.apply({ type: 'key.set', payload: { id, prop, t: d.time, v } })
    else bus.apply({ type: 'layer.transform', payload: { id, [prop]: v } as never })
  }

  function onCanvasMouseDown(e: React.MouseEvent): void {
    const p = toDoc(e)
    const current = bus.getDocument()
    if (cutState()?.part === null) return clickCut(current, p.x, p.y, e.altKey)
    const rawSel = selectedId ? current.layers.find((l) => l.id === selectedId && l.kind !== 'audio' && l.kind !== 'camera') : null
    const sel = rawSel ? placedLayer(current, rawSel) : null

    // Shift+щелчок по холсту: добавить слой к выбранным или убрать
    if (e.shiftKey) {
      const hit = hitBody(current, p, null)
      if (hit) toggleMulti(hit)
      return
    }

    if (sel && !multiRef.current.length) {
      const H = layerHandles(sel, 1 / currentZoom())
      const tol = reach(sel)
      if (dist(p, H.rotate) <= tol) {
        grab.current = { id: sel.id, g: { mode: 'rotate', off: sel.rotation - sampleLayer(rawSel as Layer, current.time).rotation } }
        bus.beginTransaction()
        return
      }
      for (const corner of H.corners) {
        if (dist(p, corner) <= tol) {
          grab.current = {
            id: sel.id,
            g: { mode: 'resize', startScale: sampleLayer(rawSel as Layer, current.time).scale, startDist: dist(p, H.center) }
          }
          bus.beginTransaction()
          return
        }
      }
      if (H.sides?.some((s) => dist(p, s) <= tol)) {
        grab.current = { id: sel.id, g: { mode: 'wrap' } }
        bus.beginTransaction()
        return
      }
    }

    const id = hitBody(current, p, selectedId)
    // взялись за один из выбранных — едут все; иначе выбираем этот один
    const group = id && multiRef.current.includes(id) ? multiRef.current : null
    if (group) setSelectedId(id)
    else selectLayer(id)
    if (id) {
      const raw = current.layers.find((x) => x.id === id) as Layer
      const s = placedLayer(current, raw)
      const own = sampleLayer(raw, current.time)
      const others: Rider[] = group
        ? rootsOf(current.layers, group)
            .filter((l) => l.id !== id && !rootsOf(current.layers, [id, l.id]).every((r) => r.id === id))
            .map((l) => {
              const o = sampleLayer(l, current.time)
              return { id: l.id, ox: o.x, oy: o.y, back: dragScale(current, l) }
            })
        : []
      grab.current = { id, g: { mode: 'move', sx: p.x, sy: p.y, lx: s.x, ly: s.y, ox: own.x, oy: own.y, back: dragScale(current, raw), snap: snapper(current, id, s), others } }
      bus.beginTransaction()
    }
  }

  // Курсор на холсте по наведению (вне жеста): rotate/resize/move/crosshair — задаём императивно
  function onCanvasHover(e: React.MouseEvent): void {
    const canvas = canvasRef.current
    if (!canvas || grab.current) return
    if (cutState()?.part === null) {
      canvas.style.cursor = 'crosshair'
      return
    }
    const current = bus.getDocument()
    const rawSel = selRef.current ? current.layers.find((l) => l.id === selRef.current && l.kind !== 'audio' && l.kind !== 'camera') : null
    const sel = rawSel && rawSel.visible !== false ? placedLayer(current, rawSel) : null
    const p = toDoc(e)
    let cursor = 'crosshair'
    if (sel) {
      const H = layerHandles(sel, 1 / currentZoom())
      const tol = reach(sel)
      if (dist(p, H.rotate) <= tol) cursor = 'grab'
      else if (H.corners.some((c) => dist(p, c) <= tol)) cursor = 'nwse-resize'
      else if (H.sides?.some((c) => dist(p, c) <= tol)) cursor = 'ew-resize'
      else if (hitBody(current, p, sel.id) === sel.id) cursor = 'move'
      else if (hitBody(current, p)) cursor = 'move'
    } else if (hitBody(current, p)) {
      cursor = 'move'
    }
    canvas.style.cursor = cursor
  }

  useEffect(() => {
    function onMove(e: MouseEvent): void {
      const active = grab.current
      if (!active) return
      const p = toDoc(e)
      const g = active.g
      const d = bus.getDocument()
      const raw = d.layers.find((x) => x.id === active.id)
      if (!raw) return
      const s = placedLayer(d, raw)
      if (g.mode === 'move') {
        // магнит действует на 8 px экрана, Alt его отключает — как на таймлайне
        const to = g.snap(Math.round(g.lx + (p.x - g.sx)), Math.round(g.ly + (p.y - g.sy)), e.altKey ? -1 : 8 / currentZoom())
        const by = g.back(to.x - g.lx, to.y - g.ly)
        liveProp(active.id, 'x', +(g.ox + by.x).toFixed(2))
        liveProp(active.id, 'y', +(g.oy + by.y).toFixed(2))
        for (const o of g.others) {
          const b = o.back(to.x - g.lx, to.y - g.ly)
          liveProp(o.id, 'x', +(o.ox + b.x).toFixed(2))
          liveProp(o.id, 'y', +(o.oy + b.y).toFixed(2))
        }
        setGuides(to.lines)
      } else if (g.mode === 'resize') {
        const dd = dist(p, { x: s.x, y: s.y })
        const ratio = g.startDist > 1 ? dd / g.startDist : 1
        liveProp(active.id, 'scale', Math.max(0.02, +(g.startScale * ratio).toFixed(3)))
      } else if (g.mode === 'wrap') {
        // слой стоит центром, поэтому края расходятся поровну
        const th = (s.rotation * Math.PI) / 180
        const half = Math.abs((p.x - s.x) * Math.cos(th) + (p.y - s.y) * Math.sin(th))
        const wrap = Math.max((s.fontSize ?? 48) * 1.5, (half * 2) / s.scale)
        bus.apply({ type: 'layer.text', payload: { id: active.id, wrap: Math.round(wrap) } })
      } else if (g.mode === 'rotate') {
        let deg = (Math.atan2(p.y - s.y, p.x - s.x) * 180) / Math.PI + 90
        deg -= g.off
        if (e.shiftKey) deg = Math.round(deg / 15) * 15
        liveProp(active.id, 'rotation', Math.round(deg))
      }
    }
    function onUp(): void {
      if (grab.current) {
        bus.endTransaction()
        grab.current = null
        setGuides(NO_LINES)
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  // горячие клавиши
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (document.querySelector('dialog[open]')) return // открыто окно экспорта — клавиши его
      const mod = e.ctrlKey || e.metaKey
      // буквы сверяем по e.code: в русской раскладке e.key вернул бы «я», «ы», «в»
      if (e.key === ' ') {
        stopBack()
        setPlaying((v) => !v)
        e.preventDefault()
      } else if (!mod && !e.altKey && (e.code === 'KeyJ' || e.code === 'KeyK' || e.code === 'KeyL')) {
        shuttle(e.code === 'KeyJ' ? -1 : e.code === 'KeyK' ? 0 : 1)
        e.preventDefault()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && multiRef.current.length) {
        removePicked()
        e.preventDefault()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selRef.current) {
        bus.dispatch({ type: 'layer.remove', payload: { id: selRef.current } })
        setSelectedId(null)
        e.preventDefault()
      } else if (mod && e.code === 'KeyG') {
        if (e.shiftKey) unbundleSelected()
        else bundlePicked()
        e.preventDefault()
      } else if (mod && e.code === 'KeyA') {
        // все слои поверх видео (без клипов монтажа и звука)
        const all = [...bus.getDocument().layers].reverse().filter((l) => !l.trackClip && l.kind !== 'audio' && l.kind !== 'camera')
        if (all.length) {
          setSelectedId(all[0].id)
          setMulti(all.length > 1 ? all.map((l) => l.id) : [])
          setJointId(null)
        }
        e.preventDefault()
      } else if (e.key === 'Escape' && (multiRef.current.length || selRef.current)) {
        selectLayer(null)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && jointRef.current) {
        bus.dispatch({ type: 'track.transition', payload: { id: jointRef.current, duration: 0 } })
        e.preventDefault()
      } else if ((e.code === 'KeyS' && !mod && !e.altKey) || (mod && e.code === 'KeyB')) {
        splitAtPlayhead()
        e.preventDefault()
      } else if (e.code === 'KeyM' && !e.altKey) {
        // M — метка на плейхеде (уже стоит — открыть её), Shift+M — к следующей, Ctrl+Shift+M — к предыдущей
        const d = bus.getDocument()
        const marks = d.marks ?? []
        if (e.shiftKey) {
          const to = mod ? [...marks].reverse().find((m) => m.t < d.time - 1e-3) : marks.find((m) => m.t > d.time + 1e-3)
          if (to) {
            setPlaying(false)
            bus.apply({ type: 'time.set', payload: { t: to.t } })
          }
        } else if (!mod) {
          const here = marks.find((m) => Math.abs(m.t - d.time) < 1 / 120)
          if (here) setMarkEdit(here.id)
          else bus.dispatch({ type: 'mark.add', payload: { t: d.time } })
        }
        e.preventDefault()
      } else if ((e.code === 'KeyQ' || e.code === 'KeyW') && !mod && !e.altKey) {
        trimToPlayhead(e.code === 'KeyQ' ? 'start' : 'end')
        e.preventDefault()
      } else if (mod && (e.code === 'KeyC' || e.code === 'KeyX') && !window.getSelection()?.toString()) {
        // выделен текст (ответ нейросети, подсказка) — Ctrl+C копирует его, а не слой
        if (copySelected() && e.code === 'KeyX') {
          if (multiRef.current.length) removePicked()
          else {
            bus.dispatch({ type: 'layer.remove', payload: { id: selRef.current! } })
            setSelectedId(null)
          }
        }
        e.preventDefault()
      } else if (mod && e.code === 'KeyV') {
        pasteClip()
        e.preventDefault()
      } else if (e.key === 'F1' || (e.code === 'Slash' && e.shiftKey)) {
        setKeysOpen(true)
        e.preventDefault()
      } else if (mod && e.code === 'KeyZ') {
        if (e.shiftKey) bus.redo()
        else bus.undo()
        e.preventDefault()
      } else if (mod && e.code === 'KeyY') {
        bus.redo()
        e.preventDefault()
      } else if (mod && e.code === 'KeyS') {
        void saveProject(e.shiftKey)
        e.preventDefault()
      } else if (mod && e.code === 'KeyO') {
        void openProject()
        e.preventDefault()
      } else if (mod && e.code === 'KeyD') {
        if (selRef.current) duplicateSelected()
        e.preventDefault()
      } else if (e.key === 'Home') {
        setPlaying(false)
        bus.apply({ type: 'time.set', payload: { t: 0 } })
        e.preventDefault()
      } else if (e.key === 'End') {
        setPlaying(false)
        bus.apply({ type: 'time.set', payload: { t: bus.getDocument().duration } })
        e.preventDefault()
      } else if (e.code === 'Comma' || e.code === 'Period') {
        setPlaying(false)
        stepFrame(e.code === 'Period' ? 1 : -1)
        e.preventDefault()
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !selRef.current) {
        // без выбранного слоя стрелки листают время: по кадру, с Shift — по секунде
        setPlaying(false)
        const d = bus.getDocument()
        if (e.shiftKey) bus.apply({ type: 'time.set', payload: { t: Math.max(0, Math.min(d.duration, d.time + (e.key === 'ArrowRight' ? 1 : -1))) } })
        else stepFrame(e.key === 'ArrowRight' ? 1 : -1)
        e.preventDefault()
      } else if (e.key.startsWith('Arrow') && selRef.current) {
        const step = e.shiftKey ? 10 : 1
        if (e.key === 'ArrowLeft') nudge(-step, 0)
        else if (e.key === 'ArrowRight') nudge(step, 0)
        else if (e.key === 'ArrowUp') nudge(0, -step)
        else if (e.key === 'ArrowDown') nudge(0, step)
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // слой и стык выбираются взаимоисключающе: инспектор показывает что-то одно
  // граница между списком слоёв и свойствами
  function dragSide(e: React.MouseEvent): void {
    e.preventDefault()
    const box = sideRef.current?.getBoundingClientRect()
    if (!box) return
    let v = sideShare
    const move = (ev: MouseEvent): void => {
      v = Math.max(0.15, Math.min(0.75, (ev.clientY - box.top) / box.height))
      setSideShare(v)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      localStorage.setItem('nova.side.share', String(v))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  function selectLayer(id: string | null): void {
    selRef.current = id // следующий щелчок может прийти раньше перерисовки
    multiRef.current = []
    setSelectedId(id)
    setMulti([])
    setJointId(null)
  }
  // Ctrl+щелчок: добавить слой к выбранным или убрать из них
  function toggleMulti(id: string): void {
    const base = multiRef.current.length ? multiRef.current : selRef.current ? [selRef.current] : []
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id]
    const main = next.length ? (base.includes(id) ? next[next.length - 1] : id) : null
    multiRef.current = next.length > 1 ? next : []
    selRef.current = main
    setMulti(multiRef.current)
    setSelectedId(main)
    setJointId(null)
  }
  // Shift+щелчок в списке: все слои между выбранным и этим
  function rangeMulti(id: string, order: Layer[]): void {
    const from = order.findIndex((l) => l.id === selRef.current)
    const to = order.findIndex((l) => l.id === id)
    if (from < 0 || to < 0) return selectLayer(id)
    const span = order.slice(Math.min(from, to), Math.max(from, to) + 1).map((l) => l.id)
    setMulti(span.length > 1 ? span : [])
    setSelectedId(id)
    setJointId(null)
  }
  // Все выбранные (или один)
  const picked = (): string[] => (multiRef.current.length ? multiRef.current : selRef.current ? [selRef.current] : [])
  function removePicked(): void {
    const ids = picked()
    if (!ids.length) return
    bus.beginTransaction()
    for (const id of ids) if (bus.getDocument().layers.some((l) => l.id === id)) bus.apply({ type: 'layer.remove', payload: { id } })
    bus.endTransaction()
    selectLayer(null)
  }
  function bundlePicked(): void {
    const ids = picked()
    const before = new Set(bus.getDocument().layers.map((l) => l.id))
    bus.dispatch({ type: 'layer.bundle', payload: { ids } })
    const host = bus.getDocument().layers.find((l) => !before.has(l.id))
    if (!host) return showToast('Связать можно два слоя и больше поверх видео: выбери их с Ctrl')
    selectLayer(host.id)
    showToast('Связано: двигай связку, слои едут за ней. Развязать — Ctrl+Shift+G')
  }
  function unbundleSelected(): void {
    const host = bus.getDocument().layers.find((l) => l.id === selRef.current)
    if (host?.kind !== 'null') return
    const kids = bus.getDocument().layers.filter((l) => l.parent === host.id).map((l) => l.id)
    bus.dispatch({ type: 'layer.unbundle', payload: { id: host.id } })
    setSelectedId(kids[0] ?? null)
    setMulti(kids.length > 1 ? kids : [])
  }
  function selectJoint(id: string): void {
    setSelectedId(null)
    setJointId(id)
  }

  const selected = doc.layers.find((l) => l.id === selectedId) ?? null
  // сверху вниз — как на холсте, звук отдельной группой под картинкой
  const panelLayers = useMemo(() => {
    const topDown = [...doc.layers].reverse()
    return [...topDown.filter((l) => l.kind !== 'audio' && !foldOf(doc.layers, l)), ...topDown.filter((l) => l.kind === 'audio')]
  }, [doc.layers])
  // «В кадре»: только то, что видно под плейхедом; выбранный слой из списка не пропадает
  const listLayers = onlyNow
    ? panelLayers.filter((l) => l.id === selectedId || (doc.time >= (l.inPoint ?? 0) - 1e-6 && doc.time < (l.outPoint ?? doc.duration)))
    : panelLayers
  // строки списка не зависят от плейхеда (кроме режима «В кадре»), поэтому при просмотре не пересобираются
  const layerRows = useMemo(
    () =>
      listLayers.map((l) => (
                    <li
                      key={l.id}
                      className={`k-${l.air ? 'air' : l.kind} ${l.id === selectedId ? 'selected' : multi.includes(l.id) ? 'selected also' : ''} ${l.visible === false || l.muted ? 'off' : ''}`}
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) toggleMulti(l.id)
                        else if (e.shiftKey) rangeMulti(l.id, panelLayers)
                        else selectLayer(l.id)
                      }}
                    >
                      {l.kind === 'audio' ? (
                        <button
                          className={`eye ${l.muted ? 'off' : ''}`}
                          title={l.muted ? 'Включить звук' : 'Выключить звук'}
                          onClick={(e) => {
                            e.stopPropagation()
                            bus.dispatch({ type: 'layer.audio', payload: { id: l.id, muted: !l.muted } })
                          }}
                        >
                          <Icon name={l.muted ? 'volume-off' : 'volume'} size={14} />
                        </button>
                      ) : (
                        <button
                          className={`eye ${l.visible === false ? 'off' : ''}`}
                          title={l.visible === false ? 'Показать слой' : 'Скрыть слой'}
                          onClick={(e) => {
                            e.stopPropagation()
                            bus.dispatch({ type: 'layer.visible', payload: { id: l.id, visible: l.visible === false } })
                          }}
                        >
                          <Icon name={l.visible === false ? 'eye-off' : 'eye'} size={14} />
                        </button>
                      )}
                      <span className="kind-glyph" title={l.kind}>
                        <Icon name={layerIcon(l)} size={14} />
                      </span>
                      {renamingId === l.id ? (
                        <input
                          className="rename-input"
                          autoFocus
                          defaultValue={l.name}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={(e) => {
                            const v = e.target.value.trim()
                            if (v) bus.dispatch({ type: 'layer.rename', payload: { id: l.id, name: v } })
                            setRenamingId(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                            else if (e.key === 'Escape') setRenamingId(null)
                          }}
                        />
                      ) : (
                        <span
                          className="layer-name"
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            setRenamingId(l.id)
                          }}
                        >
                          {shownName(l)}
                        </span>
                      )}
                      {l.kind === 'null' && doc.layers.some((o) => o.parent === l.id) && (
                        <button
                          className="fold"
                          title={l.folded ? 'Показать слои связки' : 'Свернуть слои связки в одну строку'}
                          aria-expanded={!l.folded}
                          onClick={(e) => {
                            e.stopPropagation()
                            bus.dispatch({ type: 'layer.motion', payload: { id: l.id, folded: l.folded ? undefined : true } })
                          }}
                        >
                          {doc.layers.filter((o) => o.parent === l.id).length}
                          <Icon name={l.folded ? 'down' : 'up'} size={12} />
                        </button>
                      )}
                    </li>
                  )),
    [onlyNow ? listLayers.map((l) => l.id).join() : panelLayers, doc.layers, selectedId, multi, renamingId]
  )
  const canStack = !!selected && !selected.trackClip && selected.kind !== 'audio' // у монтажа и звука порядка наложения нет
  const sampled = selected ? sampleLayer(selected, doc.time) : null

  // правка свойства из инспектора: ключ (если анимировано) или статика
  function setProp(prop: AnimProp, v: number): void {
    if (!selected) return
    if (hasKeys(selected, prop)) {
      bus.dispatch({ type: 'key.set', payload: { id: selected.id, prop, t: doc.time, v } })
    } else if (TRANSFORM.has(prop)) {
      bus.dispatch({ type: 'layer.transform', payload: { id: selected.id, [prop]: v } as never })
    } else {
      bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, [prop]: v } as never })
    }
  }

  // включить/выключить анимацию свойства (как «секундомер» в After Effects)
  function toggleAnim(prop: AnimProp): void {
    if (!selected) return
    if (hasKeys(selected, prop)) {
      const v = sampleProp(selected, prop, doc.time) // зафиксировать текущее, чтобы не прыгнуло
      if (TRANSFORM.has(prop)) bus.dispatch({ type: 'layer.transform', payload: { id: selected.id, [prop]: v } as never })
      else bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, [prop]: v } as never })
      bus.dispatch({ type: 'key.clear', payload: { id: selected.id, prop } })
    } else {
      const cur = (selected[prop] as number | undefined) ?? (ZERO_DEFAULT_PROPS.includes(prop) ? 0 : 1)
      bus.dispatch({ type: 'key.set', payload: { id: selected.id, prop, t: doc.time, v: cur } })
    }
  }

  const animField = (prop: AnimProp, label: string, step: number): JSX.Element | null =>
    selected && sampled ? (
      <AnimField
        label={label}
        prop={prop}
        value={sampled[prop] ?? (ZERO_DEFAULT_PROPS.includes(prop) ? 0 : 1)}
        step={step}
        selected={selected}
        t={doc.time}
        onChange={setProp}
        onKey={toggleAnim}
        onScrub={(p, v) => liveProp(selected.id, p, v)}
        onScrubStart={() => bus.beginTransaction()}
        onScrubEnd={() => bus.endTransaction()}
      />
    ) : null

  function setTime(t: number): void {
    bus.apply({ type: 'time.set', payload: { t } }) // скраб/плейбек — без undo
  }

  function removeSelected(): void {
    if (!selected) return
    bus.dispatch({ type: 'layer.remove', payload: { id: selected.id } })
    setSelectedId(null)
  }

  function reorder(dir: 'up' | 'down'): void {
    if (!selected) return
    bus.dispatch({ type: 'layer.reorder', payload: { id: selected.id, dir } })
  }

  // --- Сцены (секвенции) ---
  function addScene(): void {
    setPlaying(false)
    bus.dispatch({ type: 'scene.add', payload: {} })
    setSelectedId(null)
    showToast('Добавлена сцена')
  }
  function switchScene(id: string): void {
    if (id === (doc.activeSceneId ?? '')) return
    setPlaying(false)
    bus.dispatch({ type: 'scene.switch', payload: { id } })
    selectLayer(null)
  }
  // Вставить сцену целиком клипом в конец монтажа открытой сцены
  function nestScene(id: string): void {
    bus.dispatch({ type: 'track.add', payload: { kind: 'scene', sceneId: id } })
    const clip = getTrackClips(bus.getDocument()).at(-1)
    if (clip) selectLayer(clip.id)
  }

  // J / K / L как в Premiere: L — вперёд (ещё раз — 2×, 4×), J — назад так же, K — стоп.
  // Назад <video> играть не умеет, поэтому назад плейхед едет сам, а кадры перематываются как при перетаскивании.
  const back = useRef<{ raf: number; rate: number } | null>(null)
  function stopBack(): void {
    if (back.current) cancelAnimationFrame(back.current.raf)
    back.current = null
  }
  function shuttle(dir: -1 | 0 | 1): void {
    if (dir === 0) {
      stopBack()
      setPlaying(false)
      setSpeed(1)
      return
    }
    if (dir === 1) {
      const was = back.current
      stopBack()
      setSpeed(was || !playingRef.current ? 1 : Math.min(4, speedRef.current * 2))
      setPlaying(true)
      return
    }
    setPlaying(false)
    const rate = back.current ? Math.min(4, back.current.rate * 2) : 1
    stopBack()
    let last = performance.now()
    const step = (now: number): void => {
      const t = bus.getDocument().time - ((now - last) / 1000) * rate
      last = now
      bus.apply({ type: 'time.set', payload: { t: Math.max(0, t) } })
      if (t <= 0) return stopBack()
      if (back.current) back.current.raf = requestAnimationFrame(step)
    }
    back.current = { raf: requestAnimationFrame(step), rate }
  }

  // Стоп-кадр под плейхедом (если выбран клип монтажа под плейхедом — из него)
  async function freezeAtPlayhead(): Promise<void> {
    const doc = bus.getDocument()
    const sel = doc.layers.find((l) => l.id === selectedId)
    const own = sel?.trackClip && sel.kind === 'video' && doc.time >= (sel.inPoint ?? 0) && doc.time < (sel.outPoint ?? 0)
    try {
      const r = await freezeFrame({ id: own ? sel.id : undefined })
      if (r.id) setSelectedId(r.id)
      showToast('Стоп-кадр на 2 с — длину меняй краем клипа. Вернуть — Ctrl+Z')
    } catch (e) {
      showToast('Стоп-кадр не получился: ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  // Разрезать клип под плейхедом (если выбран клип дорожки — именно его)
  function splitAtPlayhead(): void {
    const d = bus.getDocument()
    const sel = d.layers.find((l) => l.id === selRef.current)
    const n = d.layers.length
    if (sel) bus.dispatch({ type: 'track.split', payload: { id: sel.id, t: d.time } })
    if (bus.getDocument().layers.length === n) bus.dispatch({ type: 'track.split', payload: { t: d.time } })
    if (bus.getDocument().layers.length === n) showToast('Поставь плейхед внутрь клипа, чтобы его разрезать')
  }

  // Проиграть кусок ролика и остановиться
  function playPart(from: number, to: number): void {
    setPlaying(false)
    bus.apply({ type: 'time.set', payload: { t: Math.max(0, from) } })
    // запускаем следующим тиком: если плейбек уже шёл, сначала отработает его остановка
    window.setTimeout(() => {
      playUntil.current = Math.min(bus.getDocument().duration, to)
      setPlaying(true)
    }, 0)
  }
  // Наезд в выбранное место: ставим с бегунка и сразу показываем, что вышло
  function aimSpot(p: SpotPick): void {
    if (!aim) return
    setAim(null)
    const before = bus.getDocument()
    bus.dispatch({ type: 'layer.spot', payload: { id: aim.id, x: Math.round(p.x), y: Math.round(p.y), box: p.box, light: !!p.box, ...aim.stay } })
    if (bus.getDocument() === before) return
    playPart(before.time - 0.3, before.time + SPOT.sec * (aim.stay.back ? 2 : 1) + aim.stay.hold + 0.4)
  }
  // Показать стык: отъехать чуть назад и проиграть переход
  function playJoint(id: string): void {
    const c = bus.getDocument().layers.find((l) => l.id === id)
    if (c) playPart((c.inPoint ?? 0) - 0.7, (c.inPoint ?? 0) + (c.fadeIn ?? 0) + 0.7)
  }
  // Показать, как появляется текст: с начала слоя и ещё немного после
  function playText(id: string): void {
    const l = bus.getDocument().layers.find((x) => x.id === id)
    if (l) playPart(l.inPoint ?? 0, Math.min((l.inPoint ?? 0) + textFxTime(l) + 0.6, (l.outPoint ?? Infinity) - 0.05))
  }
  // пометку видно, как её рисуют: с начала слоя до конца рисунка и ещё полсекунды
  function playDoodle(id: string): void {
    const l = bus.getDocument().layers.find((x) => x.id === id)
    if (l?.doodle) playPart(l.inPoint ?? 0, Math.min((l.inPoint ?? 0) + (l.doodle.draw ?? DOODLE_DEFAULT.draw) + 0.5, (l.outPoint ?? Infinity) - 0.05))
  }
  function pickTransition(id: string, kind: TransitionType, dir?: TransitionDir): void {
    bus.dispatch({ type: 'track.transition', payload: { id, kind, dir } })
    playJoint(id)
  }
  function removeScene(id: string): void {
    setPlaying(false)
    const uses = (doc.scenes ?? []).reduce(
      (n, sc) => n + (getScene(doc, sc.id)?.layers.filter((l) => l.kind === 'scene' && l.sceneId === id).length ?? 0),
      0
    )
    bus.dispatch({ type: 'scene.remove', payload: { id } })
    selectLayer(null)
    if (uses) showToast(`Сцена удалена вместе с её клипами (${uses}). Вернуть: Ctrl+Z`)
  }

  // копировать/вставить анимацию (все ключи слоя) через буфер
  function copyAnim(): void {
    if (!selected?.keys) return
    animClipRef.current = JSON.parse(JSON.stringify(selected.keys))
    setHasAnimClip(true)
    showToast('Анимация скопирована')
  }
  function pasteAnim(): void {
    if (!selected || !animClipRef.current) return
    bus.dispatch({ type: 'key.paste', payload: { id: selected.id, keys: animClipRef.current } })
    showToast('Анимация вставлена')
  }

  // выравнивание выбранного слоя по холсту (центр слоя = x,y)
  function alignLayer(h?: 'left' | 'center' | 'right', v?: 'top' | 'middle' | 'bottom'): void {
    if (!selected) return
    const pos = computeAlign(bus.getDocument(), selected.id, h, v)
    if (pos.x != null || pos.y != null) bus.dispatch({ type: 'layer.transform', payload: { id: selected.id, ...pos } })
  }

  // Выровнять выбранные слои между собой или раздать равными промежутками — одна отмена на всё
  function alignPicked(op: AlignManyOp): void {
    const doc0 = bus.getDocument()
    const moves = computeAlignMany(doc0, multiRef.current, op)
    if (!moves.length) {
      if (op.startsWith('spread') && multiRef.current.length < 3) showToast('Раздать поровну можно от трёх слоёв')
      return
    }
    bus.beginTransaction()
    for (const m of moves) {
      const raw = doc0.layers.find((l) => l.id === m.id)
      if (!raw) continue
      for (const prop of ['x', 'y'] as const) {
        const v = m[prop]
        if (v == null) continue
        if (hasKeys(raw, prop)) bus.apply({ type: 'key.set', payload: { id: raw.id, prop, t: doc0.time, v } })
        else bus.apply({ type: 'layer.transform', payload: { id: raw.id, [prop]: v } as never })
      }
    }
    bus.endTransaction()
  }

  // Применить значение свойства с учётом анимации (ключ на текущем времени или статика).
  // Берёт состояние из шины, поэтому безопасно вызывать и из обработчика клавиш.
  function dispatchProp(raw: Layer, prop: AnimProp, v: number): void {
    const t = bus.getDocument().time
    if (hasKeys(raw, prop)) bus.dispatch({ type: 'key.set', payload: { id: raw.id, prop, t, v } })
    else bus.dispatch({ type: 'layer.transform', payload: { id: raw.id, [prop]: v } as never })
  }

  // Дублировать выбранный слой (копия со сдвигом; анимация и свойства копируются)
  // Q / W: срезать начало или конец клипа до плейхеда (как в CapCut). Берём выбранный слой, если плейхед внутри него,
  // иначе клип монтажа под плейхедом
  function trimToPlayhead(side: 'start' | 'end'): void {
    const d = bus.getDocument()
    const t = d.time
    const inside = (l: Layer): boolean => t - (l.inPoint ?? 0) >= 0.1 && (l.outPoint ?? d.duration) - t >= 0.1
    const sel = d.layers.find((l) => l.id === selRef.current)
    const target = sel && inside(sel) ? sel : [...getTrackClips(d)].reverse().find(inside)
    if (!target) return showToast('Поставь плейхед внутрь клипа: Q срежет начало до него, W — конец после него')
    if (target.trackClip) {
      const a = target.inPoint ?? 0
      bus.dispatch({ type: 'track.trim', payload: side === 'start' ? { id: target.id, startDelta: t - a } : { id: target.id, endDelta: t - (target.outPoint ?? 0) } })
      // после среза начала кадр под плейхедом уехал к началу клипа — встаём туда же
      if (side === 'start') bus.apply({ type: 'time.set', payload: { t: a } })
    } else {
      bus.dispatch({ type: 'layer.cut', payload: side === 'start' ? { id: target.id, inPoint: t } : { id: target.id, outPoint: t } })
    }
  }

  // Ctrl+C: снимок выбранного слоя (с детьми свёрнутой группы), без служебных полей отрисовки
  function copySelected(): boolean {
    const d = bus.getDocument()
    if (multiRef.current.length) {
      const all = new Set(multiRef.current.flatMap((id) => [...groupOf(d.layers, id)]))
      const clean = (l: Layer): Layer => Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith('_'))) as unknown as Layer
      // клипы монтажа вставляются по одному — в наборе их не берём
      clip.current = d.layers.filter((l) => all.has(l.id) && !l.trackClip).map(clean)
      if (!clip.current.length) return false
      showToast(`Скопировано слоёв: ${clip.current.length}. Ctrl+V вставит их в место плейхеда`)
      return true
    }
    const id = selRef.current
    if (!id || !d.layers.some((l) => l.id === id)) return false
    const all = groupOf(d.layers, id)
    const clean = (l: Layer): Layer => Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith('_'))) as unknown as Layer
    const me = d.layers.find((l) => l.id === id)!
    clip.current = [clean(me), ...d.layers.filter((l) => all.has(l.id) && l.id !== id).map(clean)]
    showToast(me.trackClip ? 'Клип скопирован: Ctrl+V вставит его после клипа под плейхедом' : 'Скопировано: Ctrl+V вставит в место плейхеда')
    return true
  }

  function pasteClip(): void {
    if (!clip.current) return showToast('Сначала скопируй слой: выбери его и нажми Ctrl+C')
    const before = new Set(bus.getDocument().layers.map((l) => l.id))
    bus.dispatch({ type: 'layer.paste', payload: { layers: clip.current, t: bus.getDocument().time } })
    const added = bus.getDocument().layers.filter((l) => !before.has(l.id))
    if (!added.length) return showToast('Сюда этот слой вставить нельзя')
    const main = added.find((l) => l.trackClip) ?? added[added.length - 1]
    setSelectedId(main.id)
    // вставили несколько отдельных слоёв — они и остаются выбранными
    const tops = added.filter((l) => !l.parent || !added.some((o) => o.id === l.parent))
    setMulti(!main.trackClip && tops.length > 1 ? tops.map((l) => l.id) : [])
  }

  function duplicateSelected(): void {
    const src = bus.getDocument().layers.find((l) => l.id === selRef.current)
    if (!src) return
    bus.dispatch({ type: 'layer.copy', payload: { id: src.id } })
    const nl = bus.getDocument().layers.at(-1)
    if (nl) setSelectedId(nl.id)
  }

  // Сдвиг выбранного слоя стрелками (учитывает анимацию)
  // Шаг на кадр по частоте записи под плейхедом (запись 60 к/с — шаг 1/60 с); где записи нет — 30 к/с.
  // Время встаёт ровно на кадр, поэтому шаги не накапливают ошибку.
  // выбрал клип на таймлайне или на холсте — его строка в списке слоёв тоже на виду
  useEffect(() => {
    if (selectedId) sideRef.current?.querySelector('.layers li.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  function frameRate(d: NovaDocument): number {
    const v = [...d.layers]
      .reverse()
      .find((l) => l.kind === 'video' && l.src && l.visible !== false && d.time >= (l.inPoint ?? 0) - 1e-6 && d.time < (l.outPoint ?? d.duration))
    return (v?.src && fpsOf(v.src)) || 30
  }

  function stepFrame(dir: 1 | -1): void {
    const d = bus.getDocument()
    const fps = frameRate(d)
    const t = (Math.round(d.time * fps + 1e-6) + dir) / fps
    bus.apply({ type: 'time.set', payload: { t: Math.max(0, Math.min(d.duration, +t.toFixed(6))) } })
  }

  function nudge(dx: number, dy: number): void {
    const d = bus.getDocument()
    if (multiRef.current.length) {
      bus.beginTransaction()
      for (const l of rootsOf(d.layers, multiRef.current)) {
        const s = sampleLayer(l, d.time)
        if (dx) liveProp(l.id, 'x', Math.round(s.x + dx))
        if (dy) liveProp(l.id, 'y', Math.round(s.y + dy))
      }
      bus.endTransaction()
      return
    }
    const raw = d.layers.find((l) => l.id === selRef.current)
    if (!raw || raw.kind === 'audio') return
    const s = sampleLayer(raw, d.time)
    if (dx) dispatchProp(raw, 'x', Math.round(s.x + dx))
    if (dy) dispatchProp(raw, 'y', Math.round(s.y + dy))
  }

  // Добавить текстовый слой
  function addText(): void {
    bus.beginTransaction()
    bus.apply({
      type: 'layer.add',
      payload: {
        kind: 'text',
        text: 'Твой титр',
        color: '#ffffff',
        fontSize: Math.round(Math.min(doc.width, doc.height) * 0.09),
        fontWeight: 'bold',
        wrap: Math.round(doc.width * 0.9),
        x: doc.width / 2,
        y: doc.height / 2,
        name: 'Титр',
        ...overlaySpan(doc.time)
      }
    })
    const id = bus.getDocument().layers.at(-1)?.id ?? ''
    bus.apply({ type: 'layer.title', payload: { id, style: 'poster' } })
    const made = bus.getDocument().layers.at(-1) as Layer
    bus.apply({ type: 'layer.transform', payload: { id, y: titleY(made, doc.height) } })
    bus.endTransaction()
    selectLayer(id) // сразу можно печатать в инспекторе
    playText(id) // заодно бегунок встаёт туда, где титр уже собран
  }

  // Добавить слой-фигуру (заливка) в центр холста
  function addSolid(): void {
    bus.dispatch({
      type: 'layer.add',
      payload: {
        kind: 'solid',
        color: '#4c8dff',
        width: Math.round(doc.width / 3),
        height: Math.round(doc.height / 3),
        x: doc.width / 2,
        y: doc.height / 2,
        name: 'Фигура',
        ...overlaySpan(doc.time)
      }
    })
    selectLayer(bus.getDocument().layers.at(-1)?.id ?? null)
  }

  // «Скрыть»: прямоугольник, который пикселит то, что под ним (ник, номер, лицо)
  function addCensor(): void {
    bus.dispatch({
      type: 'layer.add',
      payload: {
        kind: 'solid',
        color: '#000000',
        width: Math.round(doc.width * 0.25),
        height: Math.round(doc.height * 0.08),
        x: doc.width / 2,
        y: doc.height / 2,
        radius: Math.round(Math.min(doc.width, doc.height) * 0.01),
        censor: { mode: 'pixel', amount: Math.max(8, Math.round(Math.min(doc.width, doc.height) * 0.02)) },
        name: 'Скрыть',
        ...overlaySpan(doc.time)
      }
    })
    selectLayer(bus.getDocument().layers.at(-1)?.id ?? null)
  }

  // Камера и связка — невидимые слои на всю сцену: ими двигают остальные
  function addControl(kind: 'camera' | 'null'): void {
    if (kind === 'camera') {
      const have = doc.layers.find((l) => l.kind === 'camera')
      if (have) return selectLayer(have.id) // вторая камера перекрыла бы первую
    }
    bus.dispatch({
      type: 'layer.add',
      payload: { kind, name: kind === 'camera' ? 'Камера' : 'Связка', x: doc.width / 2, y: doc.height / 2 }
    })
    selectLayer(bus.getDocument().layers.at(-1)?.id ?? null)
  }

  // Снег по умолчанию; дождь, пыль и искры выбираются в инспекторе. Идёт весь ролик.
  function addAir(): void {
    const before = new Set(bus.getDocument().layers.map((l) => l.id))
    bus.dispatch({ type: 'air.add', payload: { air: { kind: 'snow' } } })
    selectLayer(bus.getDocument().layers.find((l) => !before.has(l.id))?.id ?? null)
  }

  // Пометка рисуется с бегунка: кольцо по центру кадра, вид и место меняются в инспекторе и на холсте
  function addDoodle(): void {
    const before = new Set(bus.getDocument().layers.map((l) => l.id))
    bus.dispatch({ type: 'doodle.add', payload: { doodle: { kind: 'circle' } } })
    selectLayer(bus.getDocument().layers.find((l) => !before.has(l.id))?.id ?? null)
  }

  // ---- файл проекта ----
  async function saveProject(ask = false): Promise<void> {
    if (!window.novaFiles) {
      downloadProject() // обычный браузер: диска нет, отдаём файлом
      return
    }
    try {
      const path = await saveSession(undefined, ask)
      if (path) showToast(`Сохранено: ${baseName(path)}`)
    } catch (err) {
      showToast(`Не сохранилось: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  async function collectProject(): Promise<void> {
    try {
      const r = await collect()
      if (r) showToast(`Собрано в папку «${baseName(r.path).replace(/\.nova$/i, '')}», файлов: ${r.files}`)
    } catch (err) {
      showToast(`Не собралось: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  function downloadProject(): void {
    const url = URL.createObjectURL(new Blob([serializeProject(bus.getDocument())], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'project.nova'
    a.click()
    URL.revokeObjectURL(url)
  }

  // Заменить текущий проект: новым, открытым или возвращённым после сбоя
  function replaceProject(swap: () => void, name: string): void {
    const unsaved = session.dirty
    try {
      swap()
      selectLayer(null)
      setPlaying(false)
      if (unsaved) showToast('Прежний проект не был сохранён. Вернуться к нему: Ctrl+Z')
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[Nova] ошибка загрузки проекта:', err)
      showToast(`Не удалось открыть «${name}»: файл повреждён или это не проект Nova`)
    }
  }
  // Проект из списка недавних: файла может уже не быть на месте
  async function openVersionFile(file: string, at: number): Promise<void> {
    const path = session.path
    if (!path) return
    try {
      const text = (await window.novaFiles?.read(file)) ?? ''
      replaceProject(() => openVersion(text, path), baseName(path))
      const d = new Date(at)
      showToast(`Открыта версия от ${d.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. Оставить — Ctrl+S, вернуть как было — Ctrl+Z`)
    } catch (err) {
      showToast(`Версия не открылась: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  async function openRecent(path: string): Promise<void> {
    let text: string
    try {
      text = (await window.novaFiles?.read(path)) ?? ''
    } catch {
      showToast(`Файла «${baseName(path)}» нет на месте: его перенесли или удалили`)
      return
    }
    replaceProject(() => openText(text, path), baseName(path))
  }
  async function openProject(): Promise<void> {
    if (window.novaFiles) {
      const f = await window.novaFiles.open()
      if (f) replaceProject(() => openText(f.text, f.path), baseName(f.path))
      return
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.nova,application/json'
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) void loadProjectFile(file)
    }
    input.click()
  }
  async function loadProjectFile(file: File): Promise<void> {
    const text = await file.text()
    replaceProject(() => openText(text, window.novaFiles?.pathOf(file) || null), file.name)
  }

  // Экспорт всей композиции в видео (webm) через MediaRecorder: играем 0→duration и пишем холст
  function exportVideo(): void {
    const canvas = canvasRef.current
    if (!canvas || exporting) return
    setExporting(true)
    const d = bus.getDocument()
    const stream = canvas.captureStream(30)
    // Подмешать звук видео-слоёв (если есть) в записываемый поток
    resumeAudio()
    const audioTrack = beginAudioRecord(d)
    if (audioTrack) stream.addTrack(audioTrack)
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm'
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 })
    const chunks: BlobPart[] = []
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    rec.onstop = () => {
      endAudioRecord()
      if (audioTrack) stream.removeTrack(audioTrack)
      const blob = new Blob(chunks, { type: 'video/webm' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'nova.webm'
      a.click()
      URL.revokeObjectURL(url)
      setExporting(false)
      showToast(`Видео сохранено — ${Math.round(blob.size / 1024)} КБ${audioTrack ? ' (со звуком)' : ''}`)
    }
    bus.apply({ type: 'time.set', payload: { t: 0 } })
    rec.start(100)
    setPlaying(true)
    window.setTimeout(() => {
      setPlaying(false)
      rec.stop()
    }, d.duration * 1000 + 250)
  }

  // Экспорт в MP4 офлайн-рендером: через ffmpeg (видеокарта, до 8K) или встроенным кодером.
  async function exportMp4File(
    set: ExportSettings,
    size: { width: number; height: number; bitrate: number },
    plan: ExportPlan,
    span?: [number, number],
    gif?: boolean
  ): Promise<void> {
    if (exporting || mp4Progress !== null || 'error' in plan) return
    const native = plan.engine === 'native' ? window.novaExport : undefined
    if (gif) {
      if (!native) return showToast('GIF сохраняется только в приложении Nova')
      // GIF тяжёлый: не шире 640 px и 15 кадров в секунду; промежуточный MP4 — с запасом качества
      const k = Math.min(1, 640 / size.width)
      size = { width: Math.round((size.width * k) / 2) * 2, height: Math.round((size.height * k) / 2) * 2, bitrate: 12e6 }
      set = { ...set, fps: 30 }
    }
    if (!native && !mp4Supported()) {
      showToast('MP4 недоступен в этой среде. Сохрани ролик в WebM')
      return
    }
    setPlaying(false)
    if (native && !(await native.pickFile(gif ? 'nova.gif' : 'nova.mp4', gif ? { fps: 15 } : undefined))) return // передумал сохранять
    const startedAt = performance.now()
    const abort = new AbortController()
    exportAbort.current = abort
    setMp4Progress({ done: 0, total: 1, startedAt })
    const options = {
      ...size,
      fps: set.fps,
      sharpen: set.sharpen,
      loud: set.loud,
      from: span?.[0],
      to: span?.[1],
      signal: abort.signal,
      onProgress: (done: number, total: number) => setMp4Progress({ done, total, startedAt })
    }
    try {
      let bytes: number
      let audio: boolean
      if (native) {
        const r = await exportNative(bus.getDocument(), plan.codec, options)
        bytes = r.size
        audio = r.audio
      } else {
        const r = await exportMp4(bus.getDocument(), options)
        bytes = r.blob.size
        audio = r.audio
        const url = URL.createObjectURL(r.blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'nova.mp4'
        a.click()
        URL.revokeObjectURL(url)
      }
      setExportOpen(false)
      showToast(
        gif
          ? `GIF готов: ${size.width}×${size.height}, ${(bytes / 1024 / 1024).toFixed(1)} МБ`
          : `MP4 готов: ${size.width}×${size.height}, ${(bytes / 1024 / 1024).toFixed(1)} МБ${audio ? '' : ', без звука'}`
      )
    } catch (err) {
      if (abort.signal.aborted) {
        showToast('Экспорт отменён')
      } else {
        // eslint-disable-next-line no-console
        console.error('[Nova] ошибка экспорта MP4:', err)
        showToast('Ошибка экспорта MP4: ' + (err instanceof Error ? err.message : String(err)))
      }
    } finally {
      exportAbort.current = null
      setMp4Progress(null)
      // экспорт перематывал видео — вернуть на холст кадр под плейхедом
      bus.apply({ type: 'time.set', payload: { t: bus.getDocument().time } })
    }
  }

  // Все сцены проекта — каждая своим MP4 в одну папку. Сцены не переключаем: документ сцены собираем сами
  async function exportAllScenes(set: ExportSettings, size: { width: number; height: number; bitrate: number }, plan: ExportPlan): Promise<void> {
    const native = window.novaExport
    if (exporting || mp4Progress !== null || 'error' in plan || plan.engine !== 'native' || !native) return
    const base = bus.getDocument()
    const scenes = base.scenes ?? []
    if (scenes.length < 2) return
    setPlaying(false)
    const dir = await native.pickFolder()
    if (!dir) return
    const startedAt = performance.now()
    const abort = new AbortController()
    exportAbort.current = abort
    const durations = scenes.map((sc) => Math.max(0.1, sc.id === base.activeSceneId ? base.duration : sc.duration))
    const all = durations.reduce((a, b) => a + b, 0)
    const saved: string[] = []
    let doneBefore = 0
    try {
      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i]
        const label = `Сцена ${i + 1} из ${scenes.length}: ${sc.name}`
        setMp4Progress({ done: doneBefore, total: all, startedAt, label })
        const sceneDoc = sc.id === base.activeSceneId ? base : applyCommand(base, { type: 'scene.switch', payload: { id: sc.id } })
        const file = await native.useInFolder(sc.name || `Сцена ${i + 1}`)
        await exportNative(sceneDoc, plan.codec, {
          ...size,
          fps: set.fps,
          sharpen: set.sharpen,
          loud: set.loud,
          signal: abort.signal,
          onProgress: (done: number, total: number) =>
            setMp4Progress({ done: doneBefore + (done / Math.max(1, total)) * durations[i], total: all, startedAt, label })
        })
        saved.push(file)
        doneBefore += durations[i]
      }
      setExportOpen(false)
      showToast(`Сохранено роликов: ${saved.length} — в папку «${dir}»`)
    } catch (err) {
      const kept = saved.length ? ` Готовы: ${saved.join(', ')}` : ''
      if (abort.signal.aborted) showToast('Экспорт отменён.' + kept)
      else {
        // eslint-disable-next-line no-console
        console.error('[Nova] ошибка экспорта сцен:', err)
        showToast('Ошибка экспорта: ' + (err instanceof Error ? err.message : String(err)) + '.' + kept)
      }
    } finally {
      exportAbort.current = null
      setMp4Progress(null)
      bus.apply({ type: 'time.set', payload: { t: bus.getDocument().time } })
    }
  }

  function exportPng(): void {
    const off = document.createElement('canvas')
    off.width = doc.width
    off.height = doc.height
    const octx = off.getContext('2d')
    if (!octx) return
    loadImages(doc).then(() => {
      renderDocument(octx, doc, null, false)
      off.toBlob((blob) => {
        if (!blob) return
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'nova.png'
        a.click()
        URL.revokeObjectURL(url)
        showToast('Кадр сохранён в PNG')
      }, 'image/png')
    })
  }

  // Добавить файлы: кнопками или перетаскиванием. where: track — в монтаж, over — слоем поверх
  async function addFiles(files: File[], where: 'track' | 'over'): Promise<void> {
    if (!files.length) return
    const { ids, failed } = await importFiles(files, where)
    if (ids.length) selectLayer(ids[ids.length - 1])
    if (failed.length) showToast(`Не открылось: ${failed.join(', ')}`)
    else if (ids.length > 1) showToast(`Добавлено файлов: ${ids.length}`)
  }
  function pickFiles(accept: string, where: 'track' | 'over'): void {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = accept
    input.onchange = () => void addFiles([...(input.files ?? [])], where)
    input.click()
  }
  // звук или накладка, которые притащили из библиотеки; src — её же ссылка на файл
  function dropFromLibrary(src: string, t: number): void {
    if (mp4Progress !== null) return
    void loadLibrary()
      .then((list) => {
        const f = list?.find((x) => x.src === src)
        if (!f) throw new Error('Этого файла в библиотеке уже нет')
        return addFromLibrary(f, t)
      })
      .then(selectLayer, (err: Error) => showToast(err.message))
  }
  function onDrop(e: React.DragEvent): void {
    e.preventDefault()
    setDropping(false)
    if (mp4Progress !== null) return
    const own = e.dataTransfer.getData(LIBRARY_DRAG)
    if (own) {
      dropFromLibrary(own, bus.getDocument().time)
      return
    }
    const files = [...e.dataTransfer.files]
    const project = files.find((f) => f.name.toLowerCase().endsWith('.nova'))
    if (project) {
      void loadProjectFile(project)
      return
    }
    // на холст — слоем поверх, в остальное окно — в монтаж
    void addFiles(files, voidRef.current?.contains(e.target as Node) ? 'over' : 'track')
  }
  function detachAudio(id: string): void {
    bus.dispatch({ type: 'audio.detach', payload: { id } })
    const snd = bus.getDocument().layers[0]
    if (snd?.kind === 'audio') selectLayer(snd.id)
  }

  const trackClips = getTrackClips(doc)
  const jointIdx = jointId ? trackClips.findIndex((c) => c.id === jointId) : -1
  const joint = jointIdx > 0 ? { clip: trackClips[jointIdx], prev: trackClips[jointIdx - 1] } : null

  return (
    <div
      className={`app ${dropping ? 'dropping' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(LIBRARY_DRAG)) e.preventDefault()
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        if (!dropping) setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <span className="brand" title="Nova">
          <Icon name="nova" size={20} />
        </span>
        <button className="btn" onClick={() => replaceProject(() => newProject(), '')} title="Начать пустой проект">
          Новый
        </button>
        <div className="btn-split">
          <button className="btn" onClick={() => void openProject()} title="Открыть проект .nova (Ctrl+O)">
            Открыть
          </button>
          <RecentButton onOpen={(p) => void openRecent(p)} />
        </div>
        <button
          className="btn"
          onClick={() => void saveProject()}
          title="Сохранить проект (Ctrl+S). Сохранить в другой файл: Ctrl+Shift+S"
        >
          Сохранить
        </button>
        {window.novaFiles && (
          <button
            className="btn icon-btn"
            onClick={() => void collectProject()}
            disabled={session.collecting !== null}
            aria-label="Собрать проект в папку"
            title="Собрать в папку: проект и копии всех его файлов вместе, чтобы перенести на другой диск или компьютер"
          >
            <Icon name="folder" size={15} />
          </button>
        )}
        <span className="tbsep" />
        <span className="proj" title={session.path ?? undefined}>
          <span className="proj-name">{session.path ? baseName(session.path).replace(/\.nova$/i, '') : 'Без названия'}</span>
          {session.collecting !== null ? (
            <span className="proj-state" role="status">
              собираю файлы, {Math.round(session.collecting * 100)}%
            </span>
          ) : (
            session.dirty && <span className="proj-state">не сохранён</span>
          )}
        </span>
        {session.path && window.novaFiles && <VersionsButton path={session.path} onOpen={(file, at) => void openVersionFile(file, at)} />}
        <div className="spacer" />
        <UpdateBadge />
        <button className="btn icon-btn" onClick={() => bus.undo()} title="Отменить (Ctrl+Z)">
          <Icon name="undo" size={15} />
        </button>
        <button className="btn icon-btn" onClick={() => bus.redo()} title="Повторить (Ctrl+Shift+Z или Ctrl+Y)">
          <Icon name="redo" size={15} />
        </button>
        <HistoryButton />
        <span className="tbsep" />
        <button
          className="btn with-icon ai-btn"
          aria-pressed={chatOpen}
          onClick={() => toggleChat(!chatOpen)}
          title={aiLive.length ? `Подключены: ${aiLive.map((c) => clientName(c.name)).join(', ')}` : 'Чат с нейросетью: DeepSeek, Qwen, OpenAI, Claude, Gemini — или подключи Claude Code, Codex, Qwen Code'}
        >
          <Icon name="ai" size={14} /> <span className="lbl">Нейросеть</span>
          {aiLive.length > 0 && <span className="ai-dot on" aria-label="подключена" />}
        </button>
        <button className="btn icon-btn" onClick={() => setKeysOpen(true)} title="Справка: горячие клавиши и что установлено (F1)">
          <Icon name="keyboard" size={15} />
        </button>
        <span className="tbsep" />
        <CoverButton onDone={showToast} />
        <button className="btn with-icon" onClick={exportPng} title="Сохранить кадр как PNG">
          <Icon name="download" size={14} /> <span className="lbl">PNG</span>
        </button>
        <button className="btn with-icon primary" onClick={() => setExportOpen(true)} disabled={exporting} title="Размер, качество, профили TikTok и YouTube">
          {exporting ? '● Запись…' : (<><Icon name="download" size={14} /> Экспорт</>)}
        </button>
      </header>

      {session.recovery && (
        <div className="notice" role="status">
          <span>
            {session.recovery.project ? `«${baseName(session.recovery.project)}»: есть` : 'Есть'} работа, которую не успели
            сохранить {whenText(session.recovery.at)}
          </span>
          <button className="btn primary" onClick={() => replaceProject(() => takeRecovery(true), 'копия')}>
            Вернуть
          </button>
          <button className="btn" onClick={() => takeRecovery(false)}>
            Удалить копию
          </button>
        </div>
      )}
      {session.missing.length > 0 && (
        <div className="notice" role="alert">
          <span title={session.missing.join('\n')}>
            {session.missing.length === 1 ? 'Не найден файл' : `Не найдены файлы (${session.missing.length}):`}{' '}
            {session.missing.slice(0, 3).map(baseName).join(', ')}
            {session.missing.length > 3 ? '…' : ''}. Их переместили или переименовали
          </span>
          <button className="btn primary" onClick={() => void relink(session.missing[0])}>
            Показать, где «{baseName(session.missing[0])}»
          </button>
        </div>
      )}

      <main className={`workspace ${library ? 'with-library' : ''} ${chatOpen ? 'with-chat' : ''}`}>
        <ToolRail
          groups={[
            {
              id: 'media',
              icon: 'video',
              name: 'Медиа',
              items: [
                { icon: 'film', name: 'Клип в монтаж', hint: 'Видео и фото встык, можно сразу несколько', kind: 'video', onPick: () => pickFiles(`${ACCEPT.video},${ACCEPT.image}`, 'track') },
                { icon: 'video', name: 'Видео поверх', hint: 'Вторая запись над монтажом', kind: 'video', onPick: () => pickFiles(ACCEPT.video, 'over') },
                { icon: 'image', name: 'Фото поверх', hint: 'Картинка, скриншот, логотип', kind: 'image', onPick: () => pickFiles(ACCEPT.image, 'over') }
              ]
            },
            {
              id: 'text',
              icon: 'text',
              name: 'Текст',
              items: [
                { icon: 'text', name: 'Титр', hint: 'Надпись, стиль выберешь справа', kind: 'text', onPick: addText },
                { icon: 'captions', name: 'Автосубтитры', hint: 'Распознать речь и подписать по словам', kind: 'captions', onPick: () => setCaptioning({}) },
                { icon: 'textcut', name: 'Монтаж по тексту', hint: 'Вырезать слова, дубли и оговорки', onPick: () => setTextCut(true) }
              ]
            },
            {
              id: 'audio',
              icon: 'music',
              name: 'Звук',
              items: [
                { icon: 'music', name: 'Музыка или голос', hint: 'Файл с диска на свою дорожку', kind: 'audio', onPick: () => pickFiles(ACCEPT.audio, 'over') },
                { icon: 'mic', name: 'Записать озвучку', hint: 'С микрофона под ролик, с места бегунка', kind: 'audio', onPick: () => setVoicing(true) },
                { icon: 'library', name: 'Из библиотеки', hint: 'Удары, вжухи, музыка, засветки', kind: 'audio', onPick: () => setLibrary(true) }
              ]
            },
            {
              id: 'draw',
              icon: 'doodle',
              name: 'Графика',
              items: [
                { icon: 'doodle', name: 'Пометка от руки', hint: 'Обвести, стрелка, подчеркнуть', kind: 'solid', onPick: addDoodle },
                { icon: 'emoji', name: 'Эмодзи-реакция', hint: 'Выскакивает на две секунды', kind: 'solid', onPick: (at) => setEmojiAt(Math.max(60, Math.min(window.innerHeight - 360, at))) },
                { icon: 'solid', name: 'Фигура', hint: 'Прямоугольник, круг, плашка под текст', kind: 'solid', onPick: addSolid },
                { icon: 'censor', name: 'Скрыть', hint: 'Пиксели или размытие на ник, номер, лицо', kind: 'solid', onPick: addCensor }
              ]
            },
            {
              id: 'fx',
              icon: 'air',
              name: 'Эффекты',
              busy: job3d.progress ? `3D-сцена. ${stageText(job3d.progress)}` : undefined,
              items: [
                { icon: 'air', name: 'Частицы', hint: 'Снег, дождь, пыль, искры', kind: 'camera', onPick: addAir },
                { icon: 'camera', name: 'Камера', hint: 'Наезд, облёт, глубина резкости', kind: 'camera', onPick: () => addControl('camera') },
                { icon: 'link', name: 'Связка', hint: 'Двигать несколько слоёв вместе', kind: 'camera', onPick: () => addControl('null') },
                { icon: 'cube', name: '3D-сцена', hint: job3d.progress ? stageText(job3d.progress) : 'Пролёт камеры и объёмная надпись', kind: 'camera', onPick: () => setScene3d(true) }
              ]
            },
            null,
            { id: 'library', icon: 'library', name: 'Библиотека', on: library, onToggle: () => setLibrary(!library) },
            {
              id: 'stash',
              icon: 'stash',
              name: 'Заготовки',
              className: 'stash-toggle',
              on: stashAt !== null,
              onToggle: (at) => setStashAt(stashAt !== null ? null : Math.max(60, Math.min(window.innerHeight - 440, at - 40)))
            }
          ]}
        />
        {emojiAt !== null && (
          <EmojiPanel
            top={emojiAt}
            onClose={() => setEmojiAt(null)}
            onPick={(e) => {
              setPlaying(false)
              selectLayer(addEmoji(e))
            }}
          />
        )}
        {stashAt !== null && (
          <StashPanel
            picked={multi.length ? multi : selectedId ? [selectedId] : []}
            top={stashAt}
            onClose={() => setStashAt(null)}
            onSaved={showToast}
            onInserted={(ids, text) => {
              const tops = ids.filter((id) => !bus.getDocument().layers.find((l) => l.id === id)?.parent)
              if (tops.length) setSelectedId(tops[tops.length - 1])
              setMulti(tops.length > 1 ? tops : [])
              setStashAt(null)
              showToast(text)
            }}
          />
        )}
        {library && (
          <LibraryPanel
            at={() => (joint ? (joint.clip.inPoint ?? 0) + (joint.clip.fadeIn ?? 0) / 2 : bus.getDocument().time)}
            onAdded={selectLayer}
            onError={showToast}
            onClose={() => setLibrary(false)}
            cuts={Math.max(0, trackClips.length - 1)}
            marks={doc.marks?.length ?? 0}
          />
        )}

        <section className="stage" aria-label="Кадр">
        <div className="canvas-void" ref={voidRef}>
          {exporting && <div className="rec-badge">● Идёт запись видео…</div>}
          {doc.layers.length === 0 && (
            <div className="empty-state">
              <div className="empty-title">Добавь первую запись</div>
              <div className="empty-hint">Видео, фото и музыку можно просто перетащить в это окно</div>
              <div className="empty-actions">
                <button className="btn primary with-icon" onClick={() => pickFiles(`${ACCEPT.video},${ACCEPT.image}`, 'track')}>
                  <Icon name="film" size={15} /> Выбрать видео и фото
                </button>
                <button className="btn" onClick={() => void openProject()} title="Ctrl+O">
                  Открыть проект
                </button>
              </div>
              <RecentList onOpen={(p) => void openRecent(p)} />
            </div>
          )}
          <canvas
            ref={canvasRef}
            width={doc.width}
            height={doc.height}
            className="canvas"
            style={
              zoom === 'fit'
                ? undefined
                : { width: doc.width * zoom, height: doc.height * zoom, maxWidth: 'none', maxHeight: 'none' }
            }
            onMouseDown={onCanvasMouseDown}
            onMouseMove={onCanvasHover}
          />
          {aim && aim.id === selectedId && !playing && canvasRef.current && (
            <SpotPicker canvas={canvasRef.current} width={doc.width} height={doc.height} onPick={aimSpot} onClose={() => setAim(null)} />
          )}
        </div>
        {voicing && (
          <VoiceOver
            playing={playing}
            onPlay={() => {
              playUntil.current = bus.getDocument().duration // даже при включённом повторе ролик идёт один раз
              setPlaying(true)
            }}
            onStop={() => setPlaying(false)}
            onDone={(id, text) => {
              setVoicing(false)
              if (id) selectLayer(id)
              showToast(text)
            }}
            onClose={() => setVoicing(false)}
          />
        )}
        <Pult
          time={doc.time}
          duration={doc.duration}
          playing={playing}
          onPlaying={setPlaying}
          onSeek={(t) => bus.dispatch({ type: 'time.set', payload: { t } })}
          onStep={stepFrame}
          loop={loop}
          onLoop={setLoop}
          speed={speed}
          onSpeed={setSpeed}
          zoom={currentZoom()}
          fit={zoom === 'fit'}
          onZoom={zoomBy}
          onFit={() => setZoom('fit')}
          onFull={() => setZoom(1)}
          safe={safe}
          safeHint={doc.height > doc.width * 1.2 ? 'Зоны TikTok, Shorts и Reels: что закроют подпись, кнопки и поиск. В ролик не попадает' : 'Рамка 5% от краёв: титры держать внутри. В ролик не попадает'}
          onSafe={() => {
            localStorage.setItem('nova.safeZones', safe ? '0' : '1')
            setSafe(!safe)
          }}
        />
        </section>

        <aside className="side" ref={sideRef}>
          <section className="panel layers-panel" style={{ height: `${sideShare * 100}%` }}>
          <div className="panel-title">
            Слои <span className="count">{panelLayers.length}</span>
            <button className="pbtn" aria-pressed={onlyNow} onClick={() => setOnlyNow(!onlyNow)} title="Показывать только слои, которые видны под плейхедом">
              В кадре
            </button>
            <span className="grow" />
          <div className="layer-ops">
            <button className="pbtn" onClick={() => reorder('up')} disabled={!canStack} title="Выше">
              <Icon name="up" size={14} />
            </button>
            <button className="pbtn" onClick={() => reorder('down')} disabled={!canStack} title="Ниже">
              <Icon name="down" size={14} />
            </button>
            <button className="pbtn" onClick={duplicateSelected} disabled={!selected} title="Дублировать (Ctrl+D)">
              <Icon name="duplicate" size={14} />
            </button>
            <button
              className="pbtn"
              onClick={copyAnim}
              disabled={!selected || !selected.keys}
              title="Копировать анимацию"
            >
              <Icon name="copy-keys" size={14} />
            </button>
            <button
              className="pbtn"
              onClick={pasteAnim}
              disabled={!selected || !hasAnimClip}
              title="Вставить анимацию"
            >
              <Icon name="paste-keys" size={14} />
            </button>
            <button className="pbtn danger" onClick={removeSelected} disabled={!selected} title="Удалить (Del)">
              <Icon name="trash" size={14} />
            </button>
          </div>
          </div>
          {listLayers.length === 0 && <div className="layers-empty">{panelLayers.length ? 'Под плейхедом ничего нет' : 'Здесь появятся клипы, титры и звук'}</div>}
          <ul className="layers">
            {layerRows}
          </ul>
          </section>
          <div className="side-split" onMouseDown={dragSide} onDoubleClick={() => setSideShare(0.4)} title="Тащи, чтобы изменить высоту списка слоёв" />
          <section className="panel props-panel">
          <div className="panel-title">{joint ? 'Переход' : multi.length > 1 ? `Выбрано слоёв: ${multi.length}` : selected ? shownName(selected) : 'Ролик'}</div>
          <div className="inspector">
            {multi.length > 1 && (
              <div className="multi-bar">
                <div className="multi-hint">Тащи любой из них на холсте — поедут все. Стрелки двигают все сразу.</div>
                <div className="multi-align" role="group" aria-label="Выровнять между собой">
                  {(
                    [
                      ['left', 'align-left', 'По левому краю'],
                      ['center', 'align-hcenter', 'По центру'],
                      ['right', 'align-right', 'По правому краю'],
                      ['top', 'align-top', 'По верху'],
                      ['middle', 'align-vcenter', 'По середине'],
                      ['bottom', 'align-bottom', 'По низу'],
                      ['spread-x', 'spread-x', 'Раздать поровну по ширине (от трёх слоёв)'],
                      ['spread-y', 'spread-y', 'Раздать поровну по высоте (от трёх слоёв)']
                    ] as const
                  ).map(([op, icon, title]) => (
                    <button key={op} className="btn sm icon" onClick={() => alignPicked(op)} title={title} aria-label={title} disabled={op.startsWith('spread') && multi.length < 3}>
                      <Icon name={icon} size={14} />
                    </button>
                  ))}
                </div>
                <div className="multi-actions">
                  <button className="btn sm" onClick={bundlePicked} title="Связать в одну связку (Ctrl+G)">
                    <Icon name="link" size={13} /> Связать
                  </button>
                  <button className="btn sm" onClick={() => copySelected()} title="Копировать (Ctrl+C)">
                    Копировать
                  </button>
                  <button className="btn sm stash-toggle" onClick={() => setStashAt(120)} title="Сохранить выбранные слои в «Мои заготовки»">
                    В заготовки
                  </button>
                  <button className="btn sm danger" onClick={removePicked} title="Удалить все (Del)">
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            )}
            {joint && (
              <TransitionPanel
                key={joint.clip.id}
                clip={joint.clip}
                prev={joint.prev}
                max={maxTransition(doc, joint.clip.id)}
                joints={trackClips.length - 1}
                onPick={(kind, dir) => pickTransition(joint.clip.id, kind, dir)}
                onDurationStart={() => bus.beginTransaction()}
                onDuration={(duration) => bus.apply({ type: 'track.transition', payload: { id: joint.clip.id, duration } })}
                onDurationEnd={() => bus.endTransaction()}
                onAll={() => {
                  const { transition, fadeIn } = joint.clip
                  bus.dispatch({
                    type: 'track.transition',
                    payload: { all: true, kind: transition?.type, dir: transition?.dir, duration: fadeIn }
                  })
                  showToast(`«${transitionInfo(transition?.type).name}» на всех стыках`)
                }}
                onRemove={() => bus.dispatch({ type: 'track.transition', payload: { id: joint.clip.id, duration: 0 } })}
                onPlay={() => playJoint(joint.clip.id)}
              />
            )}
            {!joint && !sampled && (
              <>
                <div className="sep">Формат</div>
                <div className="format-row">
                  {(
                    [
                      ['16:9', 1920, 1080, 'YouTube, экран'],
                      ['9:16', 1080, 1920, 'TikTok, Shorts, Reels'],
                      ['1:1', 1080, 1080, 'Квадрат']
                    ] as const
                  ).map(([name, w, h, hint]) => (
                    <button
                      key={name}
                      className={`align-btn ${Math.abs(doc.width / doc.height - w / h) < 0.01 ? 'active' : ''}`}
                      title={`${hint}: ${w}×${h}`}
                      onClick={() => bus.dispatch({ type: 'doc.resize', payload: { width: w, height: h } })}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <label className="field">
                  <span className="field-wide">Ширина</span>
                  <input
                    type="number"
                    min={1}
                    step={10}
                    value={doc.width}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'doc.resize', payload: { width: v } })
                    }}
                  />
                </label>
                <label className="field">
                  <span className="field-wide">Высота</span>
                  <input
                    type="number"
                    min={1}
                    step={10}
                    value={doc.height}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'doc.resize', payload: { height: v } })
                    }}
                  />
                </label>
                <label className="field">
                  <span className="field-wide">Длительность, с</span>
                  <input
                    type="number"
                    min={0.1}
                    step={0.5}
                    value={doc.duration}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'doc.duration', payload: { duration: v } })
                    }}
                  />
                </label>
                <LookPanel look={doc.look} width={doc.width} height={doc.height} />
                <div className="hint">Выбери слой на холсте</div>
              </>
            )}
            {selected?.kind === 'audio' && (
              <>
                <ReplaceButton layer={selected} onDone={showToast} />
                <AudioPanel layer={selected} />
                <VoicePanel layer={selected} onDone={showToast} />
                {/* у короткого эффекта темпа нет */}
                {(selected.vduration ?? 0) > 8 && <BeatPanel key={selected.id} layer={selected} />}
                <SpeedPanel layer={selected} />
              </>
            )}
            {selected && (selected.kind === 'camera' || selected.kind === 'null') && (
              <>
                <div className="sep">{selected.kind === 'camera' ? 'Камера' : 'Связка'}</div>
                <div className="field-row2">
                  {animField('x', 'X', 1)}
                  {animField('y', 'Y', 1)}
                </div>
                {animField('scale', selected.kind === 'camera' ? 'Зум' : 'Масштаб', 0.01)}
                {animField('rotation', selected.kind === 'camera' ? 'Крен°' : 'Поворот°', 1)}
                <MotionPanel layer={selected} layers={doc.layers} field={animField} />
                <div className="hint">
                  {selected.kind === 'camera'
                    ? 'Поставь слоям разную глубину, а камере — ключи: ближние поедут быстрее дальних'
                    : 'Выбери слои с Ctrl и нажми Ctrl+G — они свяжутся сами. Или поставь слою «Ехать за» эту связку. Дальше двигай её одну'}
                </div>
                {selected.kind === 'null' && doc.layers.some((l) => l.parent === selected.id) && (
                  <button className="btn sm" onClick={unbundleSelected} title="Развязать: слои останутся где есть, связка уйдёт (Ctrl+Shift+G)">
                    Развязать
                  </button>
                )}
              </>
            )}
            {sampled && selected && !isUnseen(selected) && (
              <>
                {selected.kind === 'captions' && (
                  <>
                    <CaptionsPanel
                      layer={selected}
                      time={doc.time}
                      onAgain={() => setCaptioning({ replaceId: selected.id })}
                    />
                  </>
                )}
                {selected.kind === 'text' && <TextPanel layer={selected} frameWidth={doc.width} onPreview={() => playText(selected.id)} />}
                {selected.air && <AirPanel layer={{ ...selected, air: selected.air }} />}
                {selected.doodle && <DoodlePanel layer={{ ...selected, doodle: selected.doodle }} onPreview={() => playDoodle(selected.id)} />}
                {selected.censor && <CensorPanel layer={selected} />}
                {selected.kind === 'solid' && !selected.air && !selected.doodle && !selected.censor && (
                  <>
                    <label className="field">
                      <span className="field-wide">Форма</span>
                      <select
                        className="field-select"
                        value={selected.shape ?? 'rect'}
                        onChange={(e) =>
                          bus.dispatch({
                            type: 'layer.shape',
                            payload: { id: selected.id, shape: e.target.value as 'rect' | 'ellipse' }
                          })
                        }
                      >
                        <option value="rect">прямоугольник</option>
                        <option value="ellipse">эллипс</option>
                        {selected.shape === 'path' && <option value="path">свой рисунок</option>}
                      </select>
                    </label>
                    <StrokePanel layer={selected} field={animField} />
                    {(selected.shape ?? 'rect') === 'rect' && (
                      <label className="field">
                        <span className="field-wide">Скругление</span>
                        <input
                          type="number"
                          min={0}
                          step={2}
                          value={selected.radius ?? 0}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value)
                            if (!Number.isNaN(v))
                              bus.dispatch({ type: 'layer.shape', payload: { id: selected.id, radius: v } })
                          }}
                        />
                      </label>
                    )}
                    {!selected.gradient && (
                      <label className="field">
                        <span className="field-wide">Цвет</span>
                        <input
                          type="color"
                          value={selected.color ?? '#888888'}
                          onChange={(e) =>
                            bus.dispatch({ type: 'layer.text', payload: { id: selected.id, color: e.target.value } })
                          }
                        />
                      </label>
                    )}
                    <label className="field">
                      <span className="field-wide">Градиент</span>
                      <input
                        type="checkbox"
                        className="field-check"
                        checked={!!selected.gradient}
                        onChange={(e) =>
                          bus.dispatch({
                            type: 'layer.gradient',
                            payload: {
                              id: selected.id,
                              gradient: e.target.checked
                                ? { from: selected.color ?? '#4c8dff', to: '#141517', angle: 90 }
                                : undefined
                            }
                          })
                        }
                      />
                    </label>
                    {selected.gradient && (
                      <>
                        <label className="field">
                          <span className="field-wide">От</span>
                          <input
                            type="color"
                            value={selected.gradient.from}
                            onChange={(e) =>
                              bus.dispatch({
                                type: 'layer.gradient',
                                payload: { id: selected.id, gradient: { ...selected.gradient!, from: e.target.value } }
                              })
                            }
                          />
                        </label>
                        <label className="field">
                          <span className="field-wide">До</span>
                          <input
                            type="color"
                            value={selected.gradient.to}
                            onChange={(e) =>
                              bus.dispatch({
                                type: 'layer.gradient',
                                payload: { id: selected.id, gradient: { ...selected.gradient!, to: e.target.value } }
                              })
                            }
                          />
                        </label>
                        <label className="field">
                          <span className="field-wide">Угол°</span>
                          <input
                            type="number"
                            step={15}
                            value={selected.gradient.angle}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value)
                              if (!Number.isNaN(v))
                                bus.dispatch({
                                  type: 'layer.gradient',
                                  payload: { id: selected.id, gradient: { ...selected.gradient!, angle: v } }
                                })
                            }}
                          />
                        </label>
                      </>
                    )}
                  </>
                )}
                {selected.kind === 'video' && (
                  <>
                    <div className="sep">Клип{Number.isFinite(selected.vduration) ? `, в записи ${selected.vduration!.toFixed(1).replace('.', ',')} с` : ''}</div>
                    <ReplaceButton layer={selected} onDone={showToast} />
                    {/* клипу монтажа место задаёт дорожка */}
                    {!selected.trackClip && (
                      <label className="field">
                        <span className="field-wide">Старт, с</span>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={selected.clipStart ?? 0}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value)
                            if (!Number.isNaN(v))
                              bus.dispatch({ type: 'layer.clip', payload: { id: selected.id, clipStart: v } })
                          }}
                        />
                      </label>
                    )}
                    <label className="field">
                      <span className="field-wide">Обрезка, с</span>
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        value={selected.trim ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value)
                          if (!Number.isNaN(v))
                            bus.dispatch({ type: 'layer.clip', payload: { id: selected.id, trim: v } })
                        }}
                      />
                    </label>
                    <AudioPanel layer={selected} onDetach={selected.muted ? undefined : () => detachAudio(selected.id)} />
                    <VoicePanel layer={selected} onDone={showToast} />
                    <ImprovePanel layer={selected} onDone={showToast} />
                  </>
                )}
                {(selected.kind === 'video' || selected.kind === 'scene') && <SpeedPanel layer={selected} />}
                {selected.kind === 'video' && selected.trackClip && !selected.ramp && <PausePanel layer={selected} onDone={showToast} />}
                {['video', 'image', 'scene'].includes(selected.kind) && (
                  <>
                    <div className="sep">В кадре</div>
                    <FitPanel layer={selected} />
                    {selected.trackClip && <ReframeButton layer={selected} onDone={showToast} />}
                    <div className="sep">Камера</div>
                    <ZoomPanel
                      layer={selected}
                      aiming={aim?.id === selected.id}
                      onAim={(stay) => {
                        setPlaying(false)
                        const [a, b] = [selected.inPoint ?? 0, selected.outPoint ?? doc.duration]
                        // бегунок стоит не на этом клипе: показываем его начало, иначе место не разглядеть
                        if (doc.time < a || doc.time > b - 0.3) bus.apply({ type: 'time.set', payload: { t: a } })
                        setAim(aim?.id === selected.id ? null : { id: selected.id, stay })
                      }}
                    />
                  </>
                )}
                {(selected.kind === 'video' || (canStandBehind(selected) && !selected.air && !selected.censor)) && <CutoutPanel layer={selected} time={doc.time} />}
                {!selected.trackClip && !selected.air && !selected.stage && !selected.censor && <FocusPanel layer={selected} />}
                {!selected.trackClip && !selected.air && !['video', 'audio', 'scene', 'camera', 'null'].includes(selected.kind) && <FollowPanel layer={selected} time={doc.time} />}
                <div className="sep">Трансформ</div>
                <div className="field-row2">
                  <AnimField label="X" prop="x" value={sampled.x} step={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                  <AnimField label="Y" prop="y" value={sampled.y} step={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                </div>
                <AnimField label="Масштаб" prop="scale" value={sampled.scale} step={0.05} min={0.02} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Поворот°" prop="rotation" value={sampled.rotation} step={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Прозр." prop="opacity" value={sampled.opacity} step={0.05} min={0} max={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <label className="field">
                  <span className="field-wide">Наложение</span>
                  <select
                    className="field-select"
                    value={selected.blend ?? 'normal'}
                    onChange={(e) =>
                      bus.dispatch({
                        type: 'layer.blend',
                        payload: { id: selected.id, blend: e.target.value as (typeof BLEND_MODES)[number] }
                      })
                    }
                  >
                    {BLEND_MODES.map((m) => (
                      <option key={m} value={m}>
                        {BLEND_LABEL[m] ?? m}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="align-row" title="Выровнять слой по холсту">
                  <button className="align-btn" title="К левому краю" onClick={() => alignLayer('left')}><Icon name="align-left" size={15} /></button>
                  <button className="align-btn" title="Центр по горизонтали" onClick={() => alignLayer('center')}><Icon name="align-hcenter" size={15} /></button>
                  <button className="align-btn" title="К правому краю" onClick={() => alignLayer('right')}><Icon name="align-right" size={15} /></button>
                  <span className="align-gap" />
                  <button className="align-btn" title="К верхнему краю" onClick={() => alignLayer(undefined, 'top')}><Icon name="align-top" size={15} /></button>
                  <button className="align-btn" title="Центр по вертикали" onClick={() => alignLayer(undefined, 'middle')}><Icon name="align-vcenter" size={15} /></button>
                  <button className="align-btn" title="К нижнему краю" onClick={() => alignLayer(undefined, 'bottom')}><Icon name="align-bottom" size={15} /></button>
                  <span className="align-gap" />
                  <button className="align-btn wide" title="В центр холста" onClick={() => alignLayer('center', 'middle')}><Icon name="align-center" size={15} /></button>
                  <span className="align-gap" />
                  <button className="align-btn" title="Отразить слева направо" aria-pressed={!!selected.flipX} onClick={() => bus.dispatch({ type: 'layer.flip', payload: { id: selected.id, flipX: !selected.flipX } })}>⇋</button>
                  <button className="align-btn" title="Отразить сверху вниз" aria-pressed={!!selected.flipY} onClick={() => bus.dispatch({ type: 'layer.flip', payload: { id: selected.id, flipY: !selected.flipY } })}>⇵</button>
                </div>
                <Section title="Объём и движение">
                  <MotionPanel layer={selected} layers={doc.layers} field={animField} />
                </Section>
                {selected.kind === 'image' && <ReplaceButton layer={selected} onDone={showToast} />}
                <Section title="Образы">
                {(selected.kind === 'video' || selected.kind === 'image') && !!selected.src && !selected.src.startsWith('data:') && (
                  <button
                    type="button"
                    className="btn sm auto-color"
                    title="Тоновые кривые по кадру под плейхедом: тёмное вытянет, серое сделает контрастнее, оттенок от фонарей выровняет"
                    onClick={() =>
                      void autoColor(selected.id)
                        .then(() => showToast('Автоцвет по кадру: кривые в «Цветокоре». Вернуть — Ctrl+Z'))
                        .catch((e: unknown) => showToast('Автоцвет не получился: ' + (e instanceof Error ? e.message : String(e))))
                    }
                  >
                    Автоцвет по кадру
                  </button>
                )}
                {selected.trackClip && selected.kind === 'video' && trackClips.length > 1 && (
                  <button
                    type="button"
                    className="btn sm auto-color"
                    title="Автоцвет каждому клипу монтажа по его среднему кадру — склейки не будут прыгать по яркости"
                    onClick={() =>
                      void autoColorAll()
                        .then((n) => showToast(`Автоцвет для клипов: ${n}. Вернуть — Ctrl+Z`))
                        .catch((e: unknown) => showToast('Автоцвет не получился: ' + (e instanceof Error ? e.message : String(e))))
                    }
                  >
                    Автоцвет всем клипам
                  </button>
                )}
                <div className="look-grid">
                  {PRESETS.map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      className="look-btn"
                      title={`Применить образ «${pr.name}»`}
                      onClick={() => bus.dispatch({ type: 'layer.preset', payload: { id: selected.id, preset: pr.id } })}
                    >
                      {pr.name}
                    </button>
                  ))}
                </div>
                </Section>
                <Section title="Эффекты">
                <AnimField label="Яркость" prop="brightness" value={sampled.brightness ?? 1} step={0.05} min={0} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Контраст" prop="contrast" value={sampled.contrast ?? 1} step={0.05} min={0} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Насыщ." prop="saturate" value={sampled.saturate ?? 1} step={0.05} min={0} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Ч/б" prop="grayscale" value={sampled.grayscale ?? 0} step={0.05} min={0} max={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Блюр px" prop="blur" value={sampled.blur ?? 0} step={0.5} min={0} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Цв. тон°" prop="hue" value={sampled.hue ?? 0} step={5} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Сепия" prop="sepia" value={sampled.sepia ?? 0} step={0.05} min={0} max={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                <AnimField label="Негатив" prop="invert" value={sampled.invert ?? 0} step={0.05} min={0} max={1} selected={selected} t={doc.time} onChange={setProp} onKey={toggleAnim} onScrub={(p, v) => liveProp(selected.id, p, v)} onScrubStart={() => bus.beginTransaction()} onScrubEnd={() => bus.endTransaction()} />
                </Section>
                <Section title="Маска">
                <label className="field">
                  <span className="field-wide">Маска</span>
                  <input
                    type="checkbox"
                    className="field-check"
                    checked={!!selected.mask}
                    onChange={(e) =>
                      bus.dispatch({
                        type: 'layer.mask',
                        payload: { id: selected.id, mask: e.target.checked ? { shape: 'ellipse', inset: 0.1 } : undefined }
                      })
                    }
                  />
                </label>
                <label className="field" title="Показывать слой только внутри слоя под ним: по его форме или по яркости (светлое — видно, тёмное — нет)">
                  <span className="field-wide">Видно сквозь нижний</span>
                  <select
                    className="field-select"
                    value={selected.clipBelow ? selected.matte ?? 'alpha' : 'off'}
                    onChange={(e) =>
                      bus.dispatch({
                        type: 'layer.matte',
                        payload: { id: selected.id, clipBelow: e.target.value !== 'off', matte: e.target.value === 'off' ? undefined : (e.target.value as MatteMode) }
                      })
                    }
                  >
                    <option value="off">нет</option>
                    <option value="alpha">по форме</option>
                    <option value="alpha-inv">вне формы</option>
                    <option value="luma">по яркости</option>
                    <option value="luma-inv">по темноте</option>
                  </select>
                </label>
                {selected.mask && (
                  <>
                    <label className="field">
                      <span className="field-wide">Форма</span>
                      <select
                        className="field-select"
                        value={selected.mask.shape}
                        onChange={(e) =>
                          bus.dispatch({
                            type: 'layer.mask',
                            payload: { id: selected.id, mask: { ...selected.mask!, shape: e.target.value as 'rect' | 'ellipse' } }
                          })
                        }
                      >
                        <option value="ellipse">эллипс</option>
                        <option value="rect">прямоугольник</option>
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-wide">Обрезка %</span>
                      <input
                        type="number"
                        min={0}
                        max={49}
                        step={2}
                        value={Math.round((selected.mask.inset ?? 0) * 100)}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value)
                          if (!Number.isNaN(v))
                            bus.dispatch({
                              type: 'layer.mask',
                              payload: { id: selected.id, mask: { ...selected.mask!, inset: Math.max(0, Math.min(0.49, v / 100)) } }
                            })
                        }}
                      />
                    </label>
                    <label className="field">
                      <span className="field-wide">Растушёвка px</span>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        step={2}
                        value={Math.round(selected.mask.feather ?? 0)}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value)
                          if (!Number.isNaN(v))
                            bus.dispatch({
                              type: 'layer.mask',
                              payload: { id: selected.id, mask: { ...selected.mask!, feather: Math.max(0, v) } }
                            })
                        }}
                      />
                    </label>
                  </>
                )}
                </Section>
                {(selected.kind === 'video' || selected.kind === 'image' || selected.kind === 'scene') && (
                  <Section title="Обрезка">
                    <CropPanel layer={selected} />
                  </Section>
                )}
                {(selected.kind === 'video' || selected.kind === 'image') && (
                  <Section title="Хромакей">
                    <ChromaPanel layer={selected} onError={showToast} />
                  </Section>
                )}
                <Section title="Цветокор">
                {(selected.kind === 'video' || selected.kind === 'image') && <LutPanel layer={selected} onDone={showToast} />}
                <label className="field" title="Тоновые кривые: мастер RGB + поканально R/G/B">
                  <span className="field-wide">
                    Кривые {curvesActive(selected.curves) && <span className="badge-on">активно</span>}
                  </span>
                  <button
                    type="button"
                    className={`mini-btn ${curvesOpen ? 'on' : ''}`}
                    onClick={() => setCurvesOpen((v) => !v)}
                  >
                    {curvesOpen ? 'Скрыть' : 'Открыть'}
                  </button>
                </label>
                {curvesOpen && (
                  <CurvesEditor
                    key={selected.id}
                    value={selected.curves}
                    onStart={() => bus.beginTransaction()}
                    onChange={(c) => bus.apply({ type: 'layer.curves', payload: { id: selected.id, curves: c } })}
                    onCommit={() => bus.endTransaction()}
                    onClear={() => bus.dispatch({ type: 'layer.curves', payload: { id: selected.id, curves: undefined } })}
                    onClose={() => setCurvesOpen(false)}
                  />
                )}
                </Section>
                <Section title="Тень">
                <label className="field">
                  <span className="field-wide">Радиус</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={selected.shadowBlur ?? 0}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, shadowBlur: v } })
                    }}
                  />
                </label>
                <label className="field">
                  <span className="field-wide">Цвет тени</span>
                  <input
                    type="color"
                    value={shadowHex(selected.shadowColor)}
                    onChange={(e) =>
                      bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, shadowColor: e.target.value } })
                    }
                  />
                </label>
                <label className="field">
                  <span className="field-wide">Смещ. X</span>
                  <input
                    type="number"
                    step={1}
                    value={selected.shadowX ?? 0}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, shadowX: v } })
                    }}
                  />
                </label>
                <label className="field">
                  <span className="field-wide">Смещ. Y</span>
                  <input
                    type="number"
                    step={1}
                    value={selected.shadowY ?? 0}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (!Number.isNaN(v)) bus.dispatch({ type: 'layer.effect', payload: { id: selected.id, shadowY: v } })
                    }}
                  />
                </label>
                </Section>
                <Section title="Переходы">
                {(
                  [
                    ['inPoint', 'Вход, с', 0],
                    ['outPoint', 'Выход, с', doc.duration],
                    ['fadeIn', 'Проявл., с', 0],
                    ['fadeOut', 'Угасан., с', 0]
                  ] as const
                ).map(([f, label, def]) => (
                  <label className="field" key={f}>
                    <span className="field-wide">{label}</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={selected[f] ?? def}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value)
                        if (!Number.isNaN(v))
                          bus.dispatch({ type: 'layer.timing', payload: { id: selected.id, [f]: v } })
                      }}
                    />
                  </label>
                ))}
                </Section>
              </>
            )}
          </div>
          </section>
        </aside>
        {chatOpen && <ChatPanel onClose={() => toggleChat(false)} onConnect={() => setAiOpen(true)} />}
      </main>


      <Timeline
        scenes={(() => {
        const list = doc.scenes && doc.scenes.length ? doc.scenes : null
        const activeId = doc.activeSceneId
        return (
          <div className="scenes-bar">
            {list ? (
              list.map((s) => (
                <div
                  key={s.id}
                  className={`scene-chip ${s.id === activeId ? 'active' : ''}`}
                  onClick={() => switchScene(s.id)}
                  onDoubleClick={() => setRenamingSceneId(s.id)}
                  title="Клик — открыть, двойной клик — переименовать"
                >
                  {renamingSceneId === s.id ? (
                    <input
                      className="scene-rename"
                      autoFocus
                      defaultValue={s.name}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        const v = e.target.value.trim()
                        if (v) bus.dispatch({ type: 'scene.rename', payload: { id: s.id, name: v } })
                        setRenamingSceneId(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                        else if (e.key === 'Escape') setRenamingSceneId(null)
                      }}
                    />
                  ) : (
                    <>
                      <span className="scene-name">{s.name}</span>
                      {s.id !== activeId && (
                        <button
                          className="scene-x scene-nest"
                          title={
                            canNestScene(doc, s.id)
                              ? 'Вставить сцену клипом в монтаж открытой сцены'
                              : 'Нельзя вставить: открытая сцена уже внутри этой'
                          }
                          aria-label={`Вставить сцену «${s.name}» в монтаж`}
                          disabled={!canNestScene(doc, s.id)}
                          onClick={(e) => {
                            e.stopPropagation()
                            nestScene(s.id)
                          }}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <Icon name="insert" size={12} />
                        </button>
                      )}
                      {list.length > 1 && (
                        <button
                          className="scene-x"
                          title="Удалить сцену"
                          onClick={(e) => {
                            e.stopPropagation()
                            removeScene(s.id)
                          }}
                        >
                          <Icon name="trash" size={11} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))
            ) : (
              <div className="scene-chip active">
                <span className="scene-name">Сцена 1</span>
              </div>
            )}
            <button className="scene-add" onClick={addScene} title="Новая сцена">
              <Icon name="plus" size={12} /> Сцена
            </button>
          </div>
        )
      })()}
        doc={doc}
        selectedId={selectedId}
        jointId={jointId}
        playing={playing}
        bezierProp={bezierProp}
        onPlaying={setPlaying}
        onSelect={selectLayer}
        onJoint={selectJoint}
        onOpenScene={switchScene}
        onSplit={splitAtPlayhead}
        onFreeze={() => void freezeAtPlayhead()}
        onAddClip={() => pickFiles(`${ACCEPT.video},${ACCEPT.image}`, 'track')}
        onAddAudio={() => pickFiles(ACCEPT.audio, 'over')}
        onBezier={setBezierProp}
        onLibraryDrop={dropFromLibrary}
        markEdit={markEdit}
        onMarkEdit={setMarkEdit}
      />

      {bezierProp && selected && (
        <BezierEditor
          key={`${selected.id}:${bezierProp}`}
          value={selected.keys?.[bezierProp]?.[0]?.bezier ?? [0.25, 0.1, 0.25, 1]}
          onStart={() => bus.beginTransaction()}
          onChange={(b) => bus.apply({ type: 'key.bezier', payload: { id: selected.id, prop: bezierProp, bezier: b } })}
          onCommit={() => bus.endTransaction()}
          onClear={() => {
            bus.dispatch({ type: 'key.bezier', payload: { id: selected.id, prop: bezierProp, bezier: undefined } })
            setBezierProp(null)
          }}
          onClose={() => setBezierProp(null)}
        />
      )}

      {exportOpen && (
        <ExportDialog
          doc={doc}
          progress={mp4Progress}
          onExport={(set, size, plan, span, gif) => void exportMp4File(set, size, plan, span, gif)}
          onExportAll={(set, size, plan) => void exportAllScenes(set, size, plan)}
          onCancel={() => exportAbort.current?.abort()}
          onWebm={() => {
            setExportOpen(false)
            exportVideo()
          }}
          onClose={() => setExportOpen(false)}
        />
      )}

      {textCut && (
        <TextCutDialog
          onDone={showToast}
          onClose={() => setTextCut(false)}
        />
      )}

      {captioning && (
        <CaptionsDialog
          replaceId={captioning.replaceId}
          onClose={() => setCaptioning(null)}
          onDone={(id, count) => {
            setCaptioning(null)
            selectLayer(id)
            showToast(`Готово, реплик: ${count}. Проверь текст в списке справа`)
          }}
        />
      )}

      {scene3d && <Scene3dDialog onClose={() => setScene3d(false)} selected={selectedId} />}
      {aiOpen && <AiConnectDialog onClose={() => setAiOpen(false)} />}
      {keysOpen && <HotkeysDialog onClose={() => setKeysOpen(false)} />}

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

// Редактор кривой плавности (cubic-bezier): единичный квадрат с двумя перетаскиваемыми ручками.
function BezierEditor(props: {
  value: [number, number, number, number]
  onStart: () => void
  onChange: (b: [number, number, number, number]) => void
  onCommit: () => void
  onClear: () => void
  onClose: () => void
}): JSX.Element {
  const [b, setB] = useState<[number, number, number, number]>(props.value)
  const S = 150
  const PAD = 22
  const toPx = (x: number, y: number): [number, number] => [PAD + x * S, PAD + (1 - y) * S]
  const [p0x, p0y] = toPx(0, 0)
  const [p3x, p3y] = toPx(1, 1)
  const [c1x, c1y] = toPx(b[0], b[1])
  const [c2x, c2y] = toPx(b[2], b[3])
  const drag = (idx: 0 | 1) => (e: React.PointerEvent): void => {
    e.preventDefault()
    const svg = (e.currentTarget as unknown as SVGElement).ownerSVGElement as SVGSVGElement
    props.onStart()
    const move = (ev: PointerEvent): void => {
      const r = svg.getBoundingClientRect()
      let x = (ev.clientX - r.left - PAD) / S
      let y = 1 - (ev.clientY - r.top - PAD) / S
      x = Math.max(0, Math.min(1, x))
      y = Math.max(-0.6, Math.min(1.6, y))
      const nb: [number, number, number, number] = [...b]
      if (idx === 0) {
        nb[0] = +x.toFixed(3)
        nb[1] = +y.toFixed(3)
      } else {
        nb[2] = +x.toFixed(3)
        nb[3] = +y.toFixed(3)
      }
      setB(nb)
      props.onChange(nb)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      props.onCommit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const presets: [string, [number, number, number, number]][] = [
    ['ease', [0.25, 0.1, 0.25, 1]],
    ['in', [0.42, 0, 1, 1]],
    ['out', [0, 0, 0.58, 1]],
    ['in-out', [0.42, 0, 0.58, 1]],
    ['back', [0.34, 1.56, 0.64, 1]]
  ]
  const applyPreset = (val: [number, number, number, number]): void => {
    setB(val)
    props.onStart()
    props.onChange(val)
    props.onCommit()
  }
  return (
    <div className="bez-editor">
      <div className="bez-head">
        <span>Кривая плавности</span>
        <button className="bez-close" onClick={props.onClose} title="Закрыть">
          <Icon name="close" size={12} />
        </button>
      </div>
      <svg width={S + PAD * 2} height={S + PAD * 2} className="bez-svg">
        <rect x={PAD} y={PAD} width={S} height={S} className="bez-grid" />
        <line x1={PAD} y1={PAD + S} x2={PAD + S} y2={PAD} className="bez-diag" />
        <line x1={p0x} y1={p0y} x2={c1x} y2={c1y} className="bez-hline" />
        <line x1={p3x} y1={p3y} x2={c2x} y2={c2y} className="bez-hline" />
        <path d={`M ${p0x} ${p0y} C ${c1x} ${c1y} ${c2x} ${c2y} ${p3x} ${p3y}`} className="bez-curve" />
        <circle cx={c1x} cy={c1y} r={6} className="bez-pt" onPointerDown={drag(0)} />
        <circle cx={c2x} cy={c2y} r={6} className="bez-pt" onPointerDown={drag(1)} />
      </svg>
      <div className="bez-presets">
        {presets.map(([name, val]) => (
          <button key={name} onClick={() => applyPreset(val)}>
            {name}
          </button>
        ))}
      </div>
      <div className="bez-foot">
        <code>
          [{b[0]}, {b[1]}, {b[2]}, {b[3]}]
        </code>
        <button className="bez-clear" onClick={props.onClear}>
          Снять
        </button>
      </div>
    </div>
  )
}

// Редактор тоновых кривых (цветокор): квадрат вход→выход, вкладки каналов, точки-ручки.
// Управляемый от props (источник правды — документ): undo/сброс/MCP отражаются сразу.
// Клик по полю — добавить точку, двойной клик по точке — убрать (кроме концов).
function CurvesEditor(props: {
  value?: ColorCurves
  onStart: () => void
  onChange: (c: ColorCurves) => void
  onCommit: () => void
  onClear: () => void
  onClose: () => void
}): JSX.Element {
  const S = 180
  const PAD = 14
  const CHANS: { k: keyof ColorCurves; label: string; color: string; hint: string }[] = [
    { k: 'rgb', label: 'RGB', color: '#e8eaed', hint: 'Мастер — по всем каналам' },
    { k: 'r', label: 'R', color: '#ff5d5d', hint: 'Красный канал' },
    { k: 'g', label: 'G', color: '#49d17a', hint: 'Зелёный канал' },
    { k: 'b', label: 'B', color: '#4c8dff', hint: 'Синий канал' }
  ]
  const [active, setActive] = useState<keyof ColorCurves>('rgb')
  const [readout, setReadout] = useState<[number, number] | null>(null)
  const curves = props.value ?? {} // источник правды — родитель
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
  const getPts = (ch: keyof ColorCurves): CurvePoints => {
    const p = curves[ch]
    return p && p.length >= 2 ? p : [[0, 0], [255, 255]]
  }
  const pts = getPts(active)
  const toPx = (inX: number, outY: number): [number, number] => [
    PAD + (inX / 255) * S,
    PAD + (1 - outY / 255) * S
  ]
  const commit = (next: CurvePoints): void => {
    props.onChange({ ...curves, [active]: next })
  }
  const svgRef = useRef<SVGSVGElement | null>(null)
  const fromEvt = (cx: number, cy: number): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect()
    const inX = clamp(Math.round(((cx - r.left - PAD) / S) * 255), 0, 255)
    const outY = clamp(Math.round((1 - (cy - r.top - PAD) / S) * 255), 0, 255)
    return [inX, outY]
  }
  const dragPt = (idx: number) => (e: React.PointerEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const pts0 = getPts(active).map((p) => [p[0], p[1]] as [number, number])
    const isEnd = idx === 0 || idx === pts0.length - 1
    props.onStart()
    const move = (ev: PointerEvent): void => {
      const [inX, outY] = fromEvt(ev.clientX, ev.clientY)
      const np = pts0.map((p) => [p[0], p[1]] as [number, number])
      if (isEnd) np[idx][1] = outY
      else {
        const lo = pts0[idx - 1][0] + 1
        const hi = pts0[idx + 1][0] - 1
        np[idx][0] = clamp(inX, lo, hi)
        np[idx][1] = outY
      }
      setReadout([np[idx][0], np[idx][1]])
      commit(np)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      props.onCommit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const addPt = (e: React.MouseEvent): void => {
    const [inX, outY] = fromEvt(e.clientX, e.clientY)
    const x = clamp(inX, 1, 254)
    const cur = getPts(active)
    if (cur.some((p) => Math.abs(p[0] - x) < 6)) return
    const np = cur.map((p) => [p[0], p[1]] as [number, number])
    np.push([x, outY])
    np.sort((a, b) => a[0] - b[0])
    props.onStart()
    commit(np)
    props.onCommit()
    setReadout([x, outY])
  }
  const removePt = (idx: number) => (e: React.MouseEvent): void => {
    e.stopPropagation()
    const cur = getPts(active)
    if (idx === 0 || idx === cur.length - 1) return // концы не убираем
    const np = cur.filter((_, i) => i !== idx)
    props.onStart()
    commit(np)
    props.onCommit()
  }
  const resetChannel = (): void => {
    props.onStart()
    commit([[0, 0], [255, 255]])
    props.onCommit()
    setReadout(null)
  }
  // пресеты применяются к активному каналу (на R/G/B — для баланса белого)
  const PRESETS: { name: string; pts: CurvePoints }[] = [
    { name: 'линейно', pts: [[0, 0], [255, 255]] },
    { name: 'S-контраст', pts: [[0, 0], [64, 48], [192, 208], [255, 255]] },
    { name: 'тени +', pts: [[0, 32], [128, 140], [255, 255]] },
    { name: 'выцвет', pts: [[0, 22], [255, 232]] }
  ]
  const applyPreset = (p: CurvePoints): void => {
    props.onStart()
    commit(p.map((q) => [q[0], q[1]] as [number, number]))
    props.onCommit()
    setReadout(null)
  }
  const color = CHANS.find((c) => c.k === active)!.color
  // гладкая кривая — тот же LUT, что и в рендере (превью не врёт)
  const curveArr = curveLUT(pts)
  let path = ''
  for (let x = 0; x <= 255; x += 3) {
    const [px, py] = toPx(x, curveArr[x])
    path += (x === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1) + ' '
  }
  return (
    <div className="curves-editor">
      <div className="curves-tabs">
        {CHANS.map((c) => (
          <button
            key={c.k}
            className={`curves-tab ${active === c.k ? 'on' : ''}`}
            style={{ '--ch': c.color } as React.CSSProperties}
            onClick={() => setActive(c.k)}
            title={c.hint}
          >
            {c.label}
          </button>
        ))}
      </div>
      <svg ref={svgRef} width={S + PAD * 2} height={S + PAD * 2} className="curves-svg">
        <rect x={PAD} y={PAD} width={S} height={S} className="bez-grid" onClick={addPt} />
        <line x1={PAD} y1={PAD + S} x2={PAD + S} y2={PAD} className="bez-diag" />
        <line x1={PAD + S / 3} y1={PAD} x2={PAD + S / 3} y2={PAD + S} className="curves-grid-l" />
        <line x1={PAD + (2 * S) / 3} y1={PAD} x2={PAD + (2 * S) / 3} y2={PAD + S} className="curves-grid-l" />
        <line x1={PAD} y1={PAD + S / 3} x2={PAD + S} y2={PAD + S / 3} className="curves-grid-l" />
        <line x1={PAD} y1={PAD + (2 * S) / 3} x2={PAD + S} y2={PAD + (2 * S) / 3} className="curves-grid-l" />
        <path d={path} className="curves-line" style={{ stroke: color }} />
        {pts.map((p, i) => {
          const [cx, cy] = toPx(p[0], p[1])
          const end = i === 0 || i === pts.length - 1
          return (
            <circle
              key={i}
              cx={cx}
              cy={cy}
              r={end ? 4.5 : 5}
              className={`curves-pt ${end ? 'end' : ''}`}
              style={end ? { stroke: color } : { fill: color }}
              onPointerDown={dragPt(i)}
              onDoubleClick={removePt(i)}
            />
          )
        })}
      </svg>
      <div className="curves-presets">
        {PRESETS.map((p) => (
          <button key={p.name} onClick={() => applyPreset(p.pts)} title={`Пресет: ${p.name}`}>
            {p.name}
          </button>
        ))}
      </div>
      <div className="curves-foot">
        <span className="curves-hint">
          {readout ? `вх ${readout[0]} → вых ${readout[1]}` : 'клик — точка · 2× — убрать'}
        </span>
        <button className="bez-clear" onClick={resetChannel} title="Сбросить активный канал в тождество">
          Канал
        </button>
        <button className="bez-clear" onClick={props.onClear} title="Снять весь цветокор">
          Всё
        </button>
      </div>
    </div>
  )
}

// Поле инспектора с «секундомером» анимации (◆) и скрабом значения по подписи
// Сворачиваемая секция инспектора: заголовок-кнопка с шевроном + тело.
// Состояние (открыта/свёрнута) запоминается в localStorage по названию.
function Section(props: { title: string; children: React.ReactNode }): JSX.Element {
  const key = 'nova.sec.' + props.title
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== '0'
    } catch {
      return true
    }
  })
  const toggle = (): void => {
    setOpen((v) => {
      try {
        localStorage.setItem(key, v ? '0' : '1')
      } catch {
        /* no-op */
      }
      return !v
    })
  }
  return (
    <div className="sec">
      <button type="button" className={`sec-head ${open ? 'open' : ''}`} onClick={toggle}>
        <span className="sec-caret">▸</span>
        {props.title}
      </button>
      {open && <div className="sec-body">{props.children}</div>}
    </div>
  )
}

// Диапазоны ползунков по свойствам: [min, max, step]. Свойства не из карты
// (позиция X/Y) остаются числовым полем — у них нет осмысленного предела.
const SLIDER_RANGE: Partial<Record<AnimProp, [number, number, number]>> = {
  scale: [0, 3, 0.01],
  rotation: [-180, 180, 1],
  opacity: [0, 1, 0.01],
  brightness: [0, 2, 0.01],
  contrast: [0, 2, 0.01],
  saturate: [0, 2, 0.01],
  grayscale: [0, 1, 0.01],
  blur: [0, 40, 0.5],
  hue: [-180, 180, 1],
  sepia: [0, 1, 0.01],
  invert: [0, 1, 0.01],
  rotX: [-90, 90, 1],
  rotY: [-90, 90, 1],
  trimStart: [0, 1, 0.01],
  trimEnd: [0, 1, 0.01]
}

function AnimField(props: {
  label: string
  prop: AnimProp
  value: number
  step?: number
  min?: number
  max?: number
  selected: Layer
  t: number
  onChange: (prop: AnimProp, v: number) => void
  onKey: (prop: AnimProp) => void
  onScrub?: (prop: AnimProp, v: number) => void
  onScrubStart?: () => void
  onScrubEnd?: () => void
}): JSX.Element {
  const animated = hasKeys(props.selected, props.prop)
  const onKeyframe = animated && (props.selected.keys?.[props.prop] ?? []).some((k) => Math.abs(k.t - props.t) <= 1e-3)
  const dragging = useRef(false)
  const clamp = (v: number): number => {
    if (props.min != null) v = Math.max(props.min, v)
    if (props.max != null) v = Math.min(props.max, v)
    return v
  }

  // Скраб: тянем по подписи — значение меняется на step за пиксель (через транзакцию)
  function startScrub(e: React.MouseEvent): void {
    if (!props.onScrub) return
    e.preventDefault()
    const step = props.step ?? 1
    const startX = e.clientX
    const startV = props.value
    props.onScrubStart?.()
    const move = (ev: MouseEvent): void => {
      const v = clamp(+(startV + (ev.clientX - startX) * step).toFixed(4))
      props.onScrub?.(props.prop, v)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      props.onScrubEnd?.()
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const kfBtn = (
    <button
      type="button"
      className={`kfbtn ${animated ? 'on' : ''} ${onKeyframe ? 'here' : ''}`}
      title={animated ? 'Убрать анимацию свойства' : 'Анимировать свойство (поставить ключ)'}
      onClick={() => props.onKey(props.prop)}
    >
      <Icon name="diamond" size={11} />
    </button>
  )

  const range = SLIDER_RANGE[props.prop]
  if (range) {
    const [smin, smax, sstep] = range
    const sval = Math.max(smin, Math.min(smax, Number.isFinite(props.value) ? props.value : 0))
    const pct = ((sval - smin) / (smax - smin)) * 100
    // Во время перетаскивания — живое применение (одна запись undo через транзакцию);
    // клавишами/вводом числа — обычный dispatch (каждый шаг — свой undo).
    const emit = (v: number): void => {
      if (dragging.current && props.onScrub) props.onScrub(props.prop, v)
      else props.onChange(props.prop, v)
    }
    return (
      <div className="field slider-field">
        {kfBtn}
        <span className="fname" title={props.label}>
          {props.label}
        </span>
        <input
          type="range"
          className="slider"
          style={{ ['--pct' as string]: `${pct}%` }}
          min={smin}
          max={smax}
          step={sstep}
          value={sval}
          onPointerDown={() => {
            if (dragging.current) return
            dragging.current = true
            props.onScrubStart?.()
            // Завершаем транзакцию даже если отпустили вне ползунка
            const end = (): void => {
              if (!dragging.current) return
              dragging.current = false
              props.onScrubEnd?.()
              window.removeEventListener('pointerup', end)
            }
            window.addEventListener('pointerup', end)
          }}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (!Number.isNaN(v)) emit(v)
          }}
        />
        <input
          className="snum"
          type="number"
          value={Number.isFinite(props.value) ? +props.value.toFixed(2) : 0}
          step={props.step ?? sstep}
          min={props.min}
          max={props.max}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (!Number.isNaN(v)) props.onChange(props.prop, v)
          }}
        />
      </div>
    )
  }

  // Числовое поле (позиция и прочее без предела) со скрабом по подписи
  return (
    <label className="field">
      {kfBtn}
      <span
        className={props.onScrub ? 'scrub' : undefined}
        title={props.onScrub ? 'Тяни влево/вправо, чтобы менять значение' : undefined}
        onMouseDown={startScrub}
      >
        {props.label}
      </span>
      <input
        type="number"
        value={Number.isFinite(props.value) ? +props.value.toFixed(3) : 0}
        step={props.step ?? 1}
        min={props.min}
        max={props.max}
        onChange={(e) => {
          const v = parseFloat(e.target.value)
          if (!Number.isNaN(v)) props.onChange(props.prop, v)
        }}
      />
    </label>
  )
}
