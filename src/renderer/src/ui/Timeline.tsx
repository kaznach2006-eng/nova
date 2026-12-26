// Таймлайн: линейка, слои поверх монтажа, сам монтаж, звук и ключи выбранного слоя.
// Документ меняет только командами шины; свои у него лишь масштаб, прокрутка и высота.
import { duckCurve, loadDuck } from '../core/duck'
import { cueText } from '../core/captions'
import { allBeats, beatTimes, loadRhythms, markGap } from '../core/beats'
import { LIBRARY_DRAG } from '../core/library'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { bus } from '../core/appBus'
import { ANIM_PROPS, MARK_COLORS, type AnimProp, type Mark, type MarkColor, type Ease, type Keyframe, type Layer, type NovaDocument, speedOf } from '../core/document'
import { hasKeys, sampleProp } from '../core/anim'
import { packLanes } from '../core/lanes'
import { posterOf, stripOf } from '../core/media'
import { getScene, layerOut } from '../core/scenes'
import { clipLength, getTrackClips } from '../core/track'
import { transitionInfo } from '../core/transitions'
import { Icon, type IconName } from './Icon'
import { SOFT, Waveform } from './Waveform'
import { VolumeLine, VOLUME_SPAN } from './VolumeLine'

const LABEL = 92 // ширина колонки подписей, px (как --tl-label в index.css)
const TAIL = 14 // поле справа от конца ролика
const MAX_PPS = 400 // предел приближения: кадр 30 к/с занимает 13 px
const SNAP_PX = 8
const HEIGHT_KEY = 'nova.timeline.height'

const KIND_ICON: Record<Layer['kind'], IconName> = {
  image: 'image',
  video: 'video',
  text: 'text',
  solid: 'solid',
  scene: 'scene',
  audio: 'music',
  captions: 'captions',
  camera: 'camera',
  null: 'link'
}
// Имя слоя для людей: у титра — его слова, у файла — без расширения. Переименованный слой показывается как есть
export const shownName = (l: Layer): string => {
  if (l.kind === 'text' && /^(Текст|Титр)( \d+)?$/.test(l.name)) return l.text?.split('\n').join(' ').trim() || l.name
  return l.name.replace(/\.(mp4|mov|mkv|webm|avi|png|jpe?g|webp|gif|mp3|wav|ogg|m4a|flac)$/i, '')
}

// в таймлайне цвет полосы — вид материала
const kindClass = (l: Layer): string => `k-${l.air ? 'air' : l.kind}`

export const layerIcon = (l: Layer): IconName => (l.air ? 'air' : KIND_ICON[l.kind])

const PROP_NAME: Record<AnimProp, string> = {
  x: 'X',
  y: 'Y',
  scale: 'Масштаб',
  rotation: 'Поворот',
  opacity: 'Прозр.',
  brightness: 'Яркость',
  contrast: 'Контраст',
  saturate: 'Насыщ.',
  grayscale: 'Ч/б',
  blur: 'Блюр',
  hue: 'Цв. тон',
  sepia: 'Сепия',
  invert: 'Негатив',
  volume: 'Громкость',
  z: 'Глубина',
  rotX: 'Наклон X',
  rotY: 'Наклон Y',
  trimStart: 'Линия от',
  trimEnd: 'Линия до',
  tracking: 'Разрядка'
}

// Цикл режимов плавности по клику на свойстве: линейно → ускорение → замедление → плавно
const EASE_CYCLE: (Ease | undefined)[] = [undefined, 'in', 'out', 'inout']
const EASE_ICON: Record<Ease, IconName> = { in: 'ease-in', out: 'ease-out', inout: 'ease-inout' }
const EASE_LABEL: Record<Ease, string> = { in: 'ускорение', out: 'замедление', inout: 'плавно' }

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]

const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

// preventDefault на нажатии не снимает фокус с поля ввода, а горячие клавиши его слушаются
const dropFocus = (): void => (document.activeElement as HTMLElement | null)?.blur()

type Mode = 'move' | 'in' | 'out'

export interface TimelineProps {
  scenes: ReactNode // вкладки сцен, стоят в начале полосы
  doc: NovaDocument
  selectedId: string | null
  jointId: string | null
  playing: boolean
  bezierProp: AnimProp | null
  onPlaying: (v: boolean) => void
  onSelect: (id: string | null) => void
  onJoint: (id: string) => void
  onOpenScene: (id: string) => void
  onSplit: () => void
  onFreeze: () => void
  onAddClip: () => void
  onAddAudio: () => void
  onBezier: (p: AnimProp | null) => void
  onLibraryDrop: (src: string, t: number) => void
  markEdit: string | null // id метки, у которой открыта карточка
  onMarkEdit: (id: string | null) => void
}

export function Timeline(props: TimelineProps): JSX.Element {
  const { doc, selectedId, playing } = props
  const live = useRef(props) // полосы запоминаются между кадрами, а обработчики окна меняются
  live.current = props
  const duration = doc.duration
  const scroller = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(() => Number(localStorage.getItem(HEIGHT_KEY)) || 292)
  const [avail, setAvail] = useState(800)
  const [scroll, setScroll] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null) // пикселей в секунде; null — весь ролик в окне
  const [frozen, setFrozen] = useState<number | null>(null) // масштаб на время перетаскивания
  const [snapAt, setSnapAt] = useState<number | null>(null)
  const anchor = useRef<{ t: number; off: number } | null>(null)
  const loose = useRef(false) // зажат Alt: ничего не прилипает

  const fit = avail / duration
  const pps = frozen ?? (zoom === null ? fit : Math.max(fit, zoom))
  const width = duration * pps
  const x = (t: number): number => t * pps
  const ppsRef = useRef(pps)
  ppsRef.current = pps
  const fitRef = useRef(fit)
  fitRef.current = fit

  const lanes = useMemo(() => packLanes(doc), [doc.layers, doc.duration])
  const clips = getTrackClips(doc)
  const selected = doc.layers.find((l) => l.id === selectedId) ?? null
  const keyed = selected ? ANIM_PROPS.filter((p) => hasKeys(selected, p)) : []
  // видимый кусок, с запасом и шагом 200 px — чтобы не перерисовывать волну на каждый пиксель прокрутки
  const viewL = Math.max(0, Math.floor(scroll / 200) * 200 - 200)
  const viewR = viewL + avail + 600

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = (): void => setAvail(Math.max(200, el.clientWidth - LABEL - TAIL))
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [])

  // ---- масштаб ----
  function zoomTo(next: number, clientX?: number): void {
    const el = scroller.current
    if (!el) return
    const p = ppsRef.current
    // точка, которая останется на месте: курсор, иначе плейхед (если он виден), иначе середина
    const head = LABEL + bus.getDocument().time * p - el.scrollLeft
    const seen = head >= LABEL && head <= el.clientWidth
    const off = clientX !== undefined ? clientX - el.getBoundingClientRect().left : seen ? head : el.clientWidth / 2
    anchor.current = { t: Math.max(0, (el.scrollLeft + off - LABEL) / p), off }
    setZoom(next <= fitRef.current * 1.001 ? null : Math.min(MAX_PPS, next))
  }
  useLayoutEffect(() => {
    const a = anchor.current
    if (!a || !scroller.current) return
    anchor.current = null
    scroller.current.scrollLeft = LABEL + a.t * pps - a.off
  }, [pps])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey) {
        e.preventDefault()
        zoomTo(ppsRef.current * Math.exp(-e.deltaY * 0.0022), e.clientX)
      } else if (!e.shiftKey && !e.deltaX && el.scrollHeight <= el.clientHeight && el.scrollWidth > el.clientWidth) {
        e.preventDefault() // вниз крутить нечего — колесо листает время
        el.scrollLeft += e.deltaY
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName)) return
      if (e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return
      if (e.code === 'Equal' || e.code === 'NumpadAdd') zoomTo(ppsRef.current * 1.5)
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoomTo(ppsRef.current / 1.5)
      else if (e.code === 'KeyZ' && e.shiftKey) setZoom(null)
      else return
      e.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // плейхед не теряется за краем: при плейбеке лента перелистывается, при скрабе едет следом
  useEffect(() => {
    const el = scroller.current
    if (!el || frozen !== null) return
    const at = x(doc.time)
    const view = el.clientWidth - LABEL - TAIL
    if (at > el.scrollLeft + view) el.scrollLeft = playing ? at - 40 : at - view
    else if (at < el.scrollLeft) el.scrollLeft = playing ? at - 40 : at
  }, [doc.time, playing])

  // ---- перетаскивания ----
  // Общая обвязка: правка начинается после сдвига на 3 px (клик — не правка), масштаб на это время
  // замирает, прокрутка у края ленты учитывается в сдвиге. onMove получает сдвиг в секундах.
  function drag(e: React.MouseEvent, onMove: (dt: number, ev: MouseEvent) => void): void {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    dropFocus()
    props.onPlaying(false)
    const el = scroller.current as HTMLDivElement
    const p = ppsRef.current
    const from = e.clientX + el.scrollLeft
    let moved = false
    const move = (ev: MouseEvent): void => {
      if (!moved) {
        if (Math.abs(ev.clientX - e.clientX) < 3 && Math.abs(ev.clientY - e.clientY) < 3) return
        moved = true
        bus.beginTransaction()
        setFrozen(p)
      }
      const rect = el.getBoundingClientRect()
      if (ev.clientX > rect.right - 24) el.scrollLeft += 14
      else if (ev.clientX < rect.left + LABEL + 10) el.scrollLeft -= 14
      loose.current = ev.altKey
      onMove((ev.clientX + el.scrollLeft - from) / p, ev)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      if (!moved) return
      bus.endTransaction()
      setFrozen(null)
      setSnapAt(null)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // Примагнитить время к краям других клипов, плейхеду и краям ролика. ripple — подрезаем клип
  // монтажа: соседи и конец ролика едут вместе с ним, на них не ориентируемся.
  // К долям музыки магнит слабее, когда они стоят тесно: иначе между ними ничего не поставить.
  function beatSnapper(exceptId = ''): (t: number) => number | null {
    const d = bus.getDocument()
    const at = allBeats({ ...d, layers: d.layers.filter((l) => l.id !== exceptId) })
    const gap = markGap(at)
    return (t) => {
      const reach = Math.min(SNAP_PX / ppsRef.current, gap ? gap * 0.3 : Infinity)
      let best: number | null = null
      for (const v of at) if (Math.abs(v - t) < reach && (best === null || Math.abs(v - t) < Math.abs(best - t))) best = v
      return best
    }
  }

  function snapper(exceptId: string, ripple = false): (t: number) => number | null {
    const d = bus.getDocument()
    const beat = beatSnapper(exceptId)
    const at = ripple ? [0, d.time] : [0, d.time, d.duration]
    for (const m of d.marks ?? []) at.push(m.t)
    for (const l of d.layers) {
      if (l.id === exceptId || (ripple && l.trackClip)) continue
      at.push(l.inPoint ?? 0)
      if (!ripple || l.outPoint !== undefined) at.push(layerOut(l, d.duration))
    }
    return (t) => {
      if (loose.current) return null
      let best: number | null = beat(t)
      let gap = best === null ? SNAP_PX / ppsRef.current : Math.abs(best - t) + 1e-6
      for (const v of at) {
        if (Math.abs(v - t) >= gap) continue
        gap = Math.abs(v - t)
        best = v
      }
      return best
    }
  }

  // Метка: щелчок — плейхед на неё, тащить — переставить, двойной щелчок — карточка с подписью и цветом
  const [markDrag, setMarkDrag] = useState<{ id: string; t: number } | null>(null)
  function dragMark(e: React.MouseEvent, m: Mark): void {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    dropFocus()
    props.onPlaying(false)
    const x0 = e.clientX
    const snap = snapper('')
    let moved = false
    let to = m.t
    const move = (ev: MouseEvent): void => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return
      moved = true
      loose.current = ev.altKey
      const raw = Math.max(0, Math.min(bus.getDocument().duration, m.t + (ev.clientX - x0) / ppsRef.current))
      const s = snap(raw)
      to = s ?? raw
      setSnapAt(s)
      setMarkDrag({ id: m.id, t: to })
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setSnapAt(null)
      setMarkDrag(null)
      if (moved) bus.dispatch({ type: 'mark.edit', payload: { id: m.id, t: to } })
      else bus.apply({ type: 'time.set', payload: { t: m.t } })
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  const markAt = (m: Mark): number => (markDrag?.id === m.id ? markDrag.t : m.t)

  const timeAt = (clientX: number): number =>
    Math.max(0, (clientX - (ruler.current as HTMLDivElement).getBoundingClientRect().left) / ppsRef.current)

  // из библиотеки тащат звук или накладку: линия показывает, куда придётся удар
  function dropTime(e: React.DragEvent): number {
    loose.current = e.altKey
    const t = timeAt(e.clientX)
    return Math.min(bus.getDocument().duration, snapper('')(t) ?? t)
  }

  function scrub(e: React.MouseEvent): void {
    if (e.button !== 0) return
    dropFocus()
    props.onPlaying(false)
    const beat = beatSnapper()
    const marks = (bus.getDocument().marks ?? []).map((m) => m.t)
    // плейхед прилипает к меткам сильнее, чем к долям: метку ставили нарочно
    const set = (ev: { clientX: number; altKey: boolean }): void => {
      const t = timeAt(ev.clientX)
      const near = marks.find((v) => Math.abs(v - t) < SNAP_PX / ppsRef.current)
      bus.apply({ type: 'time.set', payload: { t: ev.altKey ? t : near ?? beat(t) ?? t } })
    }
    set(e)
    const move = (ev: MouseEvent): void => set(ev)
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // пустое место дорожки: снять выделение и поставить плейхед
  function onEmpty(e: React.MouseEvent): void {
    if (e.target !== e.currentTarget || e.button !== 0) return
    props.onSelect(null)
    scrub(e)
  }

  function dragBar(e: React.MouseEvent, l: Layer, mode: Mode): void {
    if (e.button !== 0) return
    props.onSelect(l.id)
    const in0 = l.inPoint ?? 0
    const out0 = layerOut(l, duration)
    const snap = snapper(l.id)
    const laneOf = (): number => packLanes(bus.getDocument()).over.findIndex((r) => r.some((o) => o.id === l.id))
    let y0 = e.clientY
    drag(e, (dt, ev) => {
      if (mode !== 'move') {
        const want = (mode === 'in' ? in0 : out0) + dt
        const s = snap(want)
        setSnapAt(s)
        bus.apply({ type: 'layer.cut', payload: { id: l.id, [mode === 'in' ? 'inPoint' : 'outPoint']: s ?? want } })
        return
      }
      const a = snap(in0 + dt)
      const b = a === null ? snap(out0 + dt) : null
      setSnapAt(a ?? b)
      bus.apply({ type: 'layer.move', payload: { id: l.id, inPoint: a ?? (b !== null ? b - (out0 - in0) : in0 + dt) } })
      // потащили на дорожку выше или ниже — меняем порядок наложения
      const dy = ev.clientY - y0
      if (l.kind === 'audio' || Math.abs(dy) < 22) return
      y0 = ev.clientY
      const was = laneOf()
      let before: NovaDocument
      do {
        before = bus.getDocument()
        bus.apply({ type: 'layer.reorder', payload: { id: l.id, dir: dy < 0 ? 'up' : 'down' } })
      } while (laneOf() === was && bus.getDocument() !== before)
    })
  }

  function dragFade(e: React.MouseEvent, l: Layer, side: 'in' | 'out'): void {
    const len = layerOut(l, duration) - (l.inPoint ?? 0)
    const f0 = (side === 'in' ? l.fadeIn : l.fadeOut) ?? 0
    const other = (side === 'in' ? l.fadeOut : l.fadeIn) ?? 0
    drag(e, (dt) => {
      const v = +Math.max(0, Math.min(len - other, f0 + (side === 'in' ? dt : -dt))).toFixed(2)
      bus.apply({ type: 'layer.timing', payload: { id: l.id, [side === 'in' ? 'fadeIn' : 'fadeOut']: v } })
    })
  }

  // Клип монтажа: move — переставить, in/out — подрезать; соседи смыкаются сами
  function dragClip(e: React.MouseEvent, c: Layer, mode: Mode): void {
    if (e.button !== 0) return
    props.onSelect(c.id)
    const out0 = c.outPoint ?? 0
    const trim0 = c.trim ?? 0
    const snap = snapper(c.id, true)
    drag(e, (dt, ev) => {
      const d = bus.getDocument()
      const now = d.layers.find((l) => l.id === c.id)
      if (!now) return
      if (mode === 'in') {
        const step = dt - ((now.trim ?? 0) - trim0) / speedOf(now)
        if (Math.abs(step) > 1e-3) bus.apply({ type: 'track.trim', payload: { id: c.id, startDelta: step } })
        return
      }
      if (mode === 'out') {
        const s = snap(out0 + dt)
        setSnapAt(s)
        const step = (s ?? out0 + dt) - (now.inPoint ?? 0) - clipLength(now)
        if (Math.abs(step) > 1e-3) bus.apply({ type: 'track.trim', payload: { id: c.id, endDelta: step } })
        return
      }
      // переставляем, когда курсор прошёл середину соседа
      const list = getTrackClips(d)
      const i = list.findIndex((o) => o.id === c.id)
      const at = (ev.clientX - (ruler.current as HTMLDivElement).getBoundingClientRect().left) / ppsRef.current
      const mid = (o: Layer): number => ((o.inPoint ?? 0) + (o.outPoint ?? 0)) / 2
      if (list[i + 1] && at > mid(list[i + 1])) bus.apply({ type: 'track.reorder', payload: { id: c.id, dir: 'right' } })
      else if (list[i - 1] && at < mid(list[i - 1])) bus.apply({ type: 'track.reorder', payload: { id: c.id, dir: 'left' } })
    })
  }

  function dragKey(e: React.MouseEvent, id: string, prop: AnimProp, t0: number): void {
    if (e.button !== 0) return
    const snap = snapper('')
    bus.apply({ type: 'time.set', payload: { t: t0 } })
    let cur = t0
    drag(e, (dt) => {
      const to = Math.max(0, Math.min(bus.getDocument().duration, snap(t0 + dt) ?? t0 + dt))
      if (Math.abs(to - cur) < 1e-4) return
      bus.apply({ type: 'key.move', payload: { id, prop, t: cur, to } })
      bus.apply({ type: 'time.set', payload: { t: to } })
      cur = to
    })
  }

  // Громкость: половина высоты полосы = 100 %, у самых 100 % линия прилипает
  const volumeBy = (from: number, e: MouseEvent, y0: number, height: number): number => {
    const v = Math.max(0, Math.min(2, from + (y0 - e.clientY) / ((height * VOLUME_SPAN) / 2)))
    return Math.abs(v - 1) < 0.04 ? 1 : +v.toFixed(2)
  }
  const barHeight = (e: React.MouseEvent): number =>
    (e.currentTarget.closest('.lclip, .mclip') as HTMLElement | null)?.clientHeight ?? 30

  // Линия идёт через всю полосу, поэтому полоса за неё тоже двигается: решает первое движение мыши
  function grabVolume(e: React.MouseEvent, l: Layer): void {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const h = barHeight(e)
    const was = l.keys?.volume ?? []
    const v0 = l.volume ?? 1
    const choose = (ev: MouseEvent): void => {
      const [dx, dy] = [Math.abs(ev.clientX - e.clientX), Math.abs(ev.clientY - e.clientY)]
      if (dx < 3 && dy < 3) return
      stop()
      if (dx > dy) return l.trackClip ? dragClip(e, l, 'move') : dragBar(e, l, 'move')
      drag(e, (_dt, now) => {
        if (!was.length) return bus.apply({ type: 'layer.audio', payload: { id: l.id, volume: volumeBy(v0, now, e.clientY, h), muted: false } })
        for (const k of was)
          bus.apply({ type: 'key.set', payload: { id: l.id, prop: 'volume', t: k.t, v: volumeBy(k.v, now, e.clientY, h) } })
      })
    }
    const stop = (): void => {
      window.removeEventListener('mousemove', choose)
      window.removeEventListener('mouseup', stop)
    }
    window.addEventListener('mousemove', choose)
    window.addEventListener('mouseup', stop)
  }

  function dragVolume(e: React.MouseEvent, l: Layer, k: Keyframe): void {
    const h = barHeight(e)
    const snap = snapper(l.id)
    const keys = l.keys?.volume ?? []
    const i = keys.findIndex((o) => o.t === k.t)
    // точка не перескакивает соседей и не уходит с полосы
    const lo = Math.max(l.inPoint ?? 0, i > 0 ? keys[i - 1].t + 0.02 : 0)
    const hi = Math.min(layerOut(l, duration), keys[i + 1] ? keys[i + 1].t - 0.02 : Infinity)
    let cur = k.t
    drag(e, (dt, ev) => {
      const s = snap(k.t + dt)
      const to = +Math.max(lo, Math.min(hi, s ?? k.t + dt)).toFixed(3)
      setSnapAt(s !== null && Math.abs(s - to) < 1e-3 ? s : null)
      if (Math.abs(to - cur) > 1e-4) bus.apply({ type: 'key.move', payload: { id: l.id, prop: 'volume', t: cur, to } })
      cur = to
      bus.apply({ type: 'key.set', payload: { id: l.id, prop: 'volume', t: cur, v: volumeBy(k.v, ev, e.clientY, h) } })
    })
  }

  function addVolume(e: React.MouseEvent, l: Layer): void {
    e.stopPropagation()
    const at = (e.clientX - (ruler.current as HTMLDivElement).getBoundingClientRect().left) / ppsRef.current
    const t = +Math.max(l.inPoint ?? 0, Math.min(layerOut(l, duration), at)).toFixed(3)
    bus.dispatch({ type: 'key.set', payload: { id: l.id, prop: 'volume', t, v: +sampleProp(l, 'volume', t).toFixed(2) } })
  }

  const volumeLine = (l: Layer, from: number, len: number): JSX.Element | null =>
    l.id !== selectedId || l.muted || !l.src || x(len) < 24 ? null : (
      <VolumeLine
        layer={l}
        from={from}
        length={len}
        pps={pps}
        onLine={(e) => grabVolume(e, l)}
        onPoint={(e, k) => dragVolume(e, l, k)}
        onAdd={(e) => addVolume(e, l)}
        onRemove={(k) => bus.dispatch({ type: 'key.remove', payload: { id: l.id, prop: 'volume', t: k.t } })}
      />
    )

  function dragHeight(e: React.MouseEvent): void {
    e.preventDefault()
    const y0 = e.clientY
    const h0 = height
    let h = h0
    const move = (ev: MouseEvent): void => {
      h = Math.round(Math.max(150, Math.min(window.innerHeight * 0.6, h0 + y0 - ev.clientY)))
      setHeight(h)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      localStorage.setItem(HEIGHT_KEY, String(h))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  // ---- деления линейки (только видимые) ----
  const step = STEPS.find((s) => s * pps >= 56) ?? 3600
  const ticks: number[] = []
  const lastTick = Math.min(duration, viewR / pps) + 1e-6
  for (let i = Math.floor(viewL / pps / step); i * step <= lastTick; i++) ticks.push(+(i * step).toFixed(3))
  const tickName = (t: number): string => (step < 1 ? t.toFixed(1).replace('.', ',') : duration >= 60 ? clock(t) : String(t))

  // приглушение видно на самой волне; громкость соседних дорожек дочитывается в фоне
  const [, setDuckReady] = useState(0)
  const ducking = doc.layers.some((l) => l.duck)
  useEffect(() => {
    let alive = true
    if (ducking) void loadDuck(bus.getDocument()).then(() => alive && setDuckReady((n) => n + 1))
    return () => {
      alive = false
    }
  }, [ducking, doc.layers])
  const duck = ducking ? duckCurve(doc) : null

  // лента кадров рисуется только в видимой части клипа, как и волна
  const strip = (l: Layer, from: number, len: number): JSX.Element | null => {
    const left = Math.max(0, viewL - x(from))
    const right = Math.min(x(len), viewR - x(from))
    if (!l.src || right <= left) return null
    return <ClipStrip src={l.src} from={(from - (l.clipStart ?? 0)) * speedOf(l) + (l.trim ?? 0)} pps={pps / speedOf(l)} left={left} right={right} />
  }

  const wave = (l: Layer, from: number, len: number): JSX.Element | null => {
    const left = Math.max(0, viewL - x(from))
    const right = Math.min(x(len), viewR - x(from))
    if (!l.src || right <= left) return null
    return (
      <Waveform
        src={l.src}
        track={l.audioTrack}
        from={(from - (l.clipStart ?? 0)) * speedOf(l) + (l.trim ?? 0)}
        pps={pps / speedOf(l)}
        left={left}
        right={right}
        gain={l.muted ? 0 : hasKeys(l, 'volume') ? 1 : l.volume ?? 1}
        keyed={hasKeys(l, 'volume') ? { layer: l, t: from, pps } : undefined}
        duck={l.duck ? { curve: duck, depth: l.duck, t: from, pps } : undefined}
      />
    )
  }

  // метки ритма: доли музыки считаются в фоне, полоса дорисовывается, когда они готовы
  const [rhythms, setRhythms] = useState(0)
  const marked = doc.layers.filter((l) => l.beats).map((l) => `${l.src}:${l.audioTrack ?? 0}`).join('|')
  useEffect(() => {
    let alive = true
    if (marked) void loadRhythms(bus.getDocument()).then(() => alive && setRhythms((n) => n + 1))
    return () => {
      alive = false
    }
  }, [marked])

  const rateTag = (l: Layer): JSX.Element | null =>
    speedOf(l) === 1 && !l.reversed ? null : (
      <b className="rate" title={l.reversed ? 'Идёт задом наперёд' : undefined}>
        {l.reversed ? '−' : ''}
        {String(speedOf(l)).replace('.', ',')}×
      </b>
    )

  const titleOf = (l: Layer): string => (l.kind === 'scene' ? getScene(doc, l.sceneId)?.name ?? l.name : shownName(l))

  // полоса за краем окна не рисуется: в длинном ролике их сотни
  const offView = (from: number, len: number): boolean => x(from + len) < viewL || x(from) > viewR

  const bar = (l: Layer): JSX.Element | null => {
    const a = l.inPoint ?? 0
    const len = Math.max(0.02, layerOut(l, duration) - a)
    if (l.id !== selectedId && offView(a, len)) return null
    const name = titleOf(l)
    const sel = l.id === selectedId
    return (
      <div
        key={l.id}
        className={`lclip ${kindClass(l)} ${l.kind} ${sel ? 'sel' : ''} ${l.visible === false || l.muted ? 'dim' : ''}`}
        style={{ left: x(a), width: x(len) }}
        title={`${name}, ${len.toFixed(1)} с\nТащи, чтобы сдвинуть; за края — подрезать`}
        onMouseDown={(e) => dragBar(e, l, 'move')}
        onDoubleClick={() => l.kind === 'scene' && l.sceneId && live.current.onOpenScene(l.sceneId)}
      >
        {l.kind === 'audio' && wave(l, a, len)}
        {l.beats && <Beats layer={l} duration={duration} pps={pps} left={viewL} right={viewR} ready={rhythms} />}
        {l.cues?.map((c) => {
          const at = (l.clipStart ?? 0) + c.from
          const w = x(c.to - c.from)
          if (w < 6 || x(at) + w < viewL || x(at) > viewR) return null
          return (
            <span key={c.from} className="cue" style={{ left: x(at - a), width: w }}>
              {cueText(c)}
            </span>
          )
        })}
        {!!l.fadeIn && <span className="fade l" style={{ width: x(l.fadeIn) }} />}
        {!!l.fadeOut && <span className="fade r" style={{ width: x(l.fadeOut) }} />}
        {l.kind === 'audio' && volumeLine(l, a, len)}
        {l.kind !== 'captions' && (
          <span className="lclip-name">
            <Icon name={layerIcon(l)} size={11} />
            {name}
            {rateTag(l)}
          </span>
        )}
        <span className="edge l" onMouseDown={(e) => dragBar(e, l, 'in')} />
        <span className="edge r" onMouseDown={(e) => dragBar(e, l, 'out')} />
        {sel && x(len) > 48 && (
          <>
            <span
              className="fade-dot"
              style={{ left: Math.max(13, x(l.fadeIn ?? 0)) }}
              title={`Проявление: ${(l.fadeIn ?? 0).toFixed(2)} с. Тащи вправо`}
              onMouseDown={(e) => dragFade(e, l, 'in')}
            />
            <span
              className="fade-dot"
              style={{ left: x(len) - Math.max(13, x(l.fadeOut ?? 0)) }}
              title={`Затухание: ${(l.fadeOut ?? 0).toFixed(2)} с. Тащи влево`}
              onMouseDown={(e) => dragFade(e, l, 'out')}
            />
          </>
        )}
      </div>
    )
  }

  const laneRow = (key: string, label: string, items: Layer[]): JSX.Element => (
    <div className="tl-row" key={key}>
      <div className="tl-label">{label}</div>
      <div className="tl-track" style={{ width }} onMouseDown={onEmpty}>
        {items.map(bar)}
      </div>
    </div>
  )

  // Дорожки не зависят от плейхеда: во время просмотра их не пересобираем на каждом кадре
  const rows = useMemo(
    () => (
      <>
          {[...lanes.over].reverse().map((r, i) => laneRow(`o${i}`, i === 0 ? 'Поверх' : '', r))}

          <div className="tl-row montage-row">
            <div className="tl-label">
              <button className="tl-add" onClick={() => live.current.onAddClip()} title="Добавить видео и фото в монтаж (можно сразу несколько)">
                <Icon name="film" size={13} /> Клип
              </button>
            </div>
            <div className="tl-track montage-track" style={{ width }} onMouseDown={onEmpty}>
              {clips.length === 0 && <span className="tl-empty">Нажми «Клип» или перетащи сюда видео и фото</span>}
              {clips.map((c) => {
                const a = c.inPoint ?? 0
                const len = clipLength(c)
                const nested = c.kind === 'scene'
                if (c.id !== selectedId && offView(a, len)) return null
                return (
                  <div
                    key={c.id}
                    className={`mclip ${kindClass(c)} ${c.id === selectedId ? 'sel' : ''} ${c.visible === false ? 'dim' : ''} ${c.kind}`}
                    style={{ left: x(a), width: Math.max(3, x(len)) }}
                    title={`${titleOf(c)}, ${len.toFixed(1)} с\nТащи, чтобы переставить; за края — подрезать${nested ? '\nДвойной клик — открыть сцену' : ''}`}
                    onDoubleClick={() => nested && c.sceneId && live.current.onOpenScene(c.sceneId)}
                    onMouseDown={(e) => dragClip(e, c, 'move')}
                  >
                    {c.kind === 'image' && c.src && <ClipPoster src={c.src} kind="image" />}
                    {c.kind === 'video' && strip(c, a, len)}
                    {c.kind === 'video' && wave(c, a, len)}
                    {c.kind === 'video' && volumeLine(c, a, len)}
                    {x(len - (c.fadeIn ?? 0)) > 34 && (
                      <span className="mclip-name" style={{ marginLeft: x(c.fadeIn ?? 0) + 3, marginRight: x(c.fadeOut ?? 0) }}>
                        {nested && <Icon name="scene" size={11} />}
                        {titleOf(c)}
                        {rateTag(c)}
                      </span>
                    )}
                    <span className="edge l" onMouseDown={(e) => dragClip(e, c, 'in')} />
                    <span className="edge r" onMouseDown={(e) => dragClip(e, c, 'out')} />
                  </div>
                )
              })}
              {clips.slice(1).map((c) => {
                const fi = c.fadeIn ?? 0
                const name = transitionInfo(c.transition?.type).name
                if (offView(c.inPoint ?? 0, fi)) return null
                return (
                  <button
                    key={c.id}
                    className={`mjoint ${fi > 0 ? 'on' : ''} ${c.id === props.jointId ? 'sel' : ''}`}
                    style={{ left: x((c.inPoint ?? 0) + fi / 2), width: fi > 0 ? Math.max(16, x(fi)) : undefined }}
                    title={fi > 0 ? `${name}, ${fi.toFixed(2)} с` : 'Прямая склейка. Клик — выбрать переход'}
                    aria-label={fi > 0 ? `Переход: ${name}` : 'Добавить переход'}
                    onClick={() => live.current.onJoint(c.id)}
                  >
                    <Icon name="transition" size={11} />
                  </button>
                )
              })}
            </div>
          </div>

          {[...lanes.under].reverse().map((r, i) => laneRow(`u${i}`, i === 0 ? 'Фон' : '', r))}

          {(lanes.audio.length ? lanes.audio : [[]]).map((r, i) => (
            <div className="tl-row audio-row" key={`a${i}`}>
              <div className="tl-label">
                {i === 0 && (
                  <button className="tl-add" onClick={() => live.current.onAddAudio()} title="Добавить музыку или голос">
                    <Icon name="music" size={13} /> Звук
                  </button>
                )}
              </div>
              <div className="tl-track" style={{ width }} onMouseDown={onEmpty}>
                {!lanes.audio.length && <span className="tl-empty">Музыка и голос</span>}
                {r.map(bar)}
              </div>
            </div>
          ))}
      </>
    ),
    [doc.layers, doc.duration, doc.scenes, doc.marks, pps, viewL, viewR, avail, selectedId, props.jointId, rhythms, duck]
  )

  // ползунок масштаба логарифмический: одинаковый ход приближает в одинаковое число раз
  const span = Math.log(Math.max(1.01, MAX_PPS / fit))
  const zoomPos = Math.max(0, Math.min(1, Math.log(pps / fit) / span))

  return (
    <section className="timeline" style={{ height }} aria-label="Таймлайн">
      <div className="tl-resize" onMouseDown={dragHeight} title="Тащи, чтобы изменить высоту таймлайна" />
      <div className="tl-bar">
        {props.scenes}
        <span className="grow" />
        <button
          className="pbtn"
          onClick={props.onSplit}
          disabled={clips.length === 0 && !selected}
          title="Разрезать под плейхедом выбранный слой или клип монтажа (S)"
        >
          <Icon name="razor" size={15} /> Разрезать
        </button>
        <button
          className="pbtn"
          onClick={props.onFreeze}
          disabled={!clips.some((c) => c.kind === 'video' && doc.time >= (c.inPoint ?? 0) && doc.time < (c.outPoint ?? 0))}
          title="Стоп-кадр: кадр клипа под плейхедом застынет на 2 секунды, остальное сдвинется"
        >
          <Icon name="freeze" size={15} /> Стоп-кадр
        </button>
        <span className="tbsep" />
        <div className="tl-zoom">
          <button
            className="pbtn"
            onClick={() => zoomTo(pps / 1.5)}
            disabled={zoomPos === 0}
            title="Отдалить (− или Ctrl+колесо)"
            aria-label="Отдалить таймлайн"
          >
            <Icon name="minus" size={13} />
          </button>
          <input
            type="range"
            className="slider"
            min={0}
            max={1}
            step={0.01}
            value={zoomPos}
            style={{ ['--pct' as string]: `${zoomPos * 100}%` }}
            onChange={(e) => zoomTo(fit * Math.exp(span * parseFloat(e.target.value)))}
            aria-label="Масштаб таймлайна"
          />
          <button
            className="pbtn"
            onClick={() => zoomTo(pps * 1.5)}
            disabled={zoomPos === 1}
            title="Приблизить (+ или Ctrl+колесо)"
            aria-label="Приблизить таймлайн"
          >
            <Icon name="plus" size={13} />
          </button>
          <button
            className="pbtn"
            onClick={() => setZoom(null)}
            disabled={zoomPos === 0}
            title="Весь ролик (Shift+Z)"
            aria-label="Показать весь ролик"
          >
            <Icon name="fit" size={13} />
          </button>
        </div>
      </div>

      <div
        className="tl-scroll"
        ref={scroller}
        onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(LIBRARY_DRAG)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setSnapAt(dropTime(e))
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setSnapAt(null)}
        onDrop={(e) => {
          const src = e.dataTransfer.getData(LIBRARY_DRAG)
          if (!src) return
          e.preventDefault()
          e.stopPropagation()
          setSnapAt(null)
          props.onLibraryDrop(src, dropTime(e))
        }}
      >
        <div className="tl-inner" style={{ width: LABEL + Math.max(width, avail) + TAIL }}>
          <div className="tl-row ruler-row">
            <div className="tl-label" />
            <div className="ruler" ref={ruler} style={{ width }} onMouseDown={scrub}>
              {ticks.map((t) => (
                <span key={t} className="tick" style={{ left: x(t) }}>
                  {tickName(t)}
                </span>
              ))}
              {(doc.marks ?? []).map((m) => (
                <span
                  key={m.id}
                  data-mark={m.id}
                  className={`tl-mark ${m.color ?? 'yellow'} ${props.markEdit === m.id ? 'open' : ''}`}
                  style={{ left: x(markAt(m)) }}
                  title={`${m.label ? `${m.label}\n` : ''}Метка на ${markAt(m).toFixed(2)} с\nЩелчок — встать сюда, тащи — переставить, двойной щелчок — подпись и цвет`}
                  onMouseDown={(e) => dragMark(e, m)}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    props.onMarkEdit(m.id)
                  }}
                >
                  {m.label && <span className="tl-mark-label">{m.label}</span>}
                </span>
              ))}
            </div>
          </div>

          {rows}

          {selected &&
            keyed.map((prop) => {
              const keys = selected.keys?.[prop] ?? []
              const ease = keys[0]?.ease
              const curve = !!keys[0]?.bezier
              return (
                <div className="tl-row key-row" key={prop}>
                  <div className="tl-label">
                    <button
                      className={`ease-toggle ${ease || curve ? 'smooth' : ''}`}
                      title={`Плавность: ${curve ? 'своя кривая' : ease ? EASE_LABEL[ease] : 'линейно'}. Клик — следующий вид`}
                      onClick={() =>
                        bus.dispatch({
                          type: 'key.ease',
                          payload: { id: selected.id, prop, ease: EASE_CYCLE[(EASE_CYCLE.indexOf(ease) + 1) % EASE_CYCLE.length] }
                        })
                      }
                    >
                      {(curve || ease) && (
                        <Icon name={curve ? 'ease-inout' : EASE_ICON[ease as Ease]} size={12} className="ease-ic" />
                      )}
                      {PROP_NAME[prop]}
                    </button>
                    <button
                      className={`bez-btn ${curve ? 'on' : ''} ${props.bezierProp === prop ? 'open' : ''}`}
                      title="Своя кривая плавности"
                      onClick={() => props.onBezier(props.bezierProp === prop ? null : prop)}
                    >
                      ƒ
                    </button>
                  </div>
                  <div className="tl-track" style={{ width }} onMouseDown={(e) => e.target === e.currentTarget && scrub(e)}>
                    {keys.map((k, i) => (
                      <button
                        key={i}
                        className={`kf ${k.ease || k.bezier ? 'smooth' : ''} ${Math.abs(k.t - doc.time) <= 1e-3 ? 'here' : ''}`}
                        style={{ left: x(k.t) }}
                        title={`${PROP_NAME[prop]} = ${+k.v.toFixed(3)} на ${k.t.toFixed(2)} с\nТащи, чтобы сдвинуть; двойной клик — удалить`}
                        onMouseDown={(e) => dragKey(e, selected.id, prop, k.t)}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          bus.dispatch({ type: 'key.remove', payload: { id: selected.id, prop, t: k.t } })
                        }}
                      />
                    ))}
                  </div>
                </div>
              )
            })}

          {(doc.marks ?? []).map((m) => (
            <div key={m.id} className={`tl-markline ${m.color ?? 'yellow'}`} style={{ left: LABEL + x(markAt(m)) }} />
          ))}
          {snapAt !== null && <div className="tl-snap" style={{ left: LABEL + x(snapAt) }} />}
          <div className="playhead" style={{ transform: `translateX(${LABEL + x(doc.time)}px)` }} />
        </div>
      </div>
      {props.markEdit && (
        <MarkCard
          key={props.markEdit}
          mark={(doc.marks ?? []).find((m) => m.id === props.markEdit) ?? null}
          anchor={scroller.current?.querySelector<HTMLElement>(`[data-mark="${props.markEdit}"]`) ?? null}
          onClose={() => props.onMarkEdit(null)}
        />
      )}
    </section>
  )
}

const MARK_NAME: Record<MarkColor, string> = { yellow: 'Жёлтая', red: 'Красная', green: 'Зелёная', blue: 'Синяя', violet: 'Фиолетовая' }

// Карточка метки: подпись, цвет, удалить. Подпись пишется в документ по Enter или при закрытии.
function MarkCard(props: { mark: Mark | null; anchor: HTMLElement | null; onClose: () => void }): JSX.Element | null {
  const { mark, anchor, onClose } = props
  const [label, setLabel] = useState(mark?.label ?? '')
  const card = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const commit = (): void => {
    if (mark && (label.trim() || undefined) !== mark.label) bus.dispatch({ type: 'mark.edit', payload: { id: mark.id, label } })
  }
  const close = useRef(() => {})
  close.current = () => {
    commit()
    onClose()
  }
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
    const down = (e: MouseEvent): void => {
      if (!card.current?.contains(e.target as Node)) close.current()
    }
    window.addEventListener('mousedown', down, true)
    return () => window.removeEventListener('mousedown', down, true)
  }, [])
  useEffect(() => {
    if (!mark) onClose()
  }, [mark, onClose])
  if (!mark) return null
  const r = anchor?.getBoundingClientRect()
  const left = Math.max(8, Math.min(window.innerWidth - 248, (r?.left ?? 200) - 12))
  const below = (r?.bottom ?? 200) + 6
  const style = below + 150 > window.innerHeight ? { left, bottom: window.innerHeight - (r?.top ?? 200) + 6 } : { left, top: below }
  return (
    <div className="mark-card" ref={card} style={style} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="mark-card-head">
        <span>Метка · {mark.t.toFixed(2).replace('.', ',')} с</span>
        <button
          className="mark-card-del"
          title="Удалить метку"
          onClick={() => {
            bus.dispatch({ type: 'mark.remove', payload: { id: mark.id } })
            onClose()
          }}
        >
          Удалить
        </button>
      </div>
      <input
        ref={input}
        className="mark-card-input"
        value={label}
        maxLength={60}
        placeholder="Подпись: удар, реплика, титр…"
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            if (e.key === 'Escape') setLabel(mark.label ?? '')
            if (e.key === 'Enter') close.current()
            else onClose()
          }
        }}
      />
      <div className="mark-card-colors">
        {MARK_COLORS.map((c) => (
          <button
            key={c}
            className={`mark-swatch ${c} ${(mark.color ?? 'yellow') === c ? 'on' : ''}`}
            title={MARK_NAME[c]}
            aria-label={MARK_NAME[c]}
            onClick={() => bus.dispatch({ type: 'mark.edit', payload: { id: mark.id, color: c } })}
          />
        ))}
      </div>
      <p className="mark-card-note">Метки с подписью станут главами для YouTube: список копируется в окне экспорта</p>
    </div>
  )
}

// Метки долей на полосе музыки. Тесно стоящие прячем: сначала слабые, потом все.
const Beats = memo(function Beats(props: {
  layer: Layer
  duration: number
  pps: number
  left: number // видимый кусок ленты, px
  right: number
  ready: number // меняется, когда досчитан ритм
}): JSX.Element {
  const { layer, duration, pps, left, right } = props
  const from = layer.inPoint ?? 0
  const all = beatTimes(layer, duration)
  const tight = (list: typeof all): boolean => markGap(list.map((b) => b.t)) * pps < 7
  let show = all
  if (tight(show)) show = all.filter((b) => b.strong)
  if (tight(show)) show = []
  return (
    <>
      {show.map(
        (b) =>
          b.t * pps >= left &&
          b.t * pps <= right && <i key={b.t} className={`beat ${b.strong ? 'strong' : ''}`} style={{ left: (b.t - from) * pps }} />
      )}
    </>
  )
})

// Лента кадров на клипе: каждая плитка показывает тот момент записи, что стоит под ней на шкале.
// from — секунда записи у левого края клипа, pps — пикселей на секунду записи, left/right — видимая часть клипа.
function ClipStrip(props: { src: string; from: number; pps: number; left: number; right: number }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const [tick, setTick] = useState(0)
  const [h, setH] = useState(0)
  useEffect(() => stripOf(props.src).listen(() => setTick((t) => t + 1)), [props.src])
  useEffect(() => {
    const el = ref.current?.parentElement
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.clientHeight))
    ro.observe(el)
    setH(el.clientHeight)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const cv = ref.current
    const s = stripOf(props.src)
    if (!cv || !h) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(props.right - props.left))
    cv.width = Math.round(w * dpr)
    cv.height = Math.round(h * dpr)
    const ctx = cv.getContext('2d', SOFT)
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const n = s.frames.length
    const any = s.frames.find(Boolean)
    if (!n || !any || !s.duration) return
    const tw = Math.max(24, (h * any.width) / any.height) // ширина плитки — по пропорциям кадра
    for (let k = Math.floor(props.left / tw); k * tw < props.right; k++) {
      const t = props.from + (k * tw + tw / 2) / props.pps
      const want = Math.max(0, Math.min(n - 1, Math.floor((t / s.duration) * n)))
      // кадр ещё не готов — берём ближайший готовый
      let img: HTMLCanvasElement | null = null
      for (let d = 0; d < n && !img; d++) img = s.frames[want - d] ?? s.frames[want + d] ?? null
      if (img) ctx.drawImage(img, k * tw - props.left, 0, tw, h)
    }
  }, [tick, h, props.src, props.from, props.pps, props.left, props.right])
  return <canvas ref={ref} className="mclip-strip" style={{ left: props.left, width: Math.max(1, props.right - props.left) }} />
}

// Повторяющийся кадр исходника на блоке клипа
function ClipPoster(props: { src: string; kind: 'video' | 'image' }): JSX.Element | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void posterOf(props.src, props.kind).then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [props.src, props.kind])
  return url ? <div className="mclip-poster" style={{ backgroundImage: `url(${url})` }} /> : null
}
