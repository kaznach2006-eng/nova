// Выбор места для наезда прямо на кадре: щелчок — подъехать, обвести — подъехать и зажечь рамку.
// Видоискатель показывает, что останется в кадре.
import { useEffect, useRef, useState, type JSX } from 'react'
import { boxZoom, SPOT } from '../core/zoom'

export interface SpotPick {
  x: number
  y: number
  box?: { w: number; h: number }
}
interface Box {
  x: number
  y: number
  w: number
  h: number
}

export function SpotPicker(props: { canvas: HTMLCanvasElement; width: number; height: number; onPick: (p: SpotPick) => void; onClose: () => void }): JSX.Element {
  const { canvas, width, height } = props
  const [rect, setRect] = useState(() => canvas.getBoundingClientRect())
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null)
  const close = useRef(props.onClose)
  close.current = props.onClose
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      close.current()
    }
    const place = (): void => setRect(canvas.getBoundingClientRect())
    const seen = new ResizeObserver(place)
    seen.observe(canvas)
    window.addEventListener('keydown', key, true)
    window.addEventListener('scroll', place, true)
    return () => {
      seen.disconnect()
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('scroll', place, true)
    }
  }, [canvas])

  const toDoc = (e: { clientX: number; clientY: number }): { x: number; y: number } => ({
    x: Math.max(0, Math.min(width, ((e.clientX - rect.left) / rect.width) * width)),
    y: Math.max(0, Math.min(height, ((e.clientY - rect.top) / rect.height) * height))
  })
  const drawn: Box | null = from && at ? { x: Math.min(from.x, at.x), y: Math.min(from.y, at.y), w: Math.abs(at.x - from.x), h: Math.abs(at.y - from.y) } : null
  // случайное дрожание руки при щелчке за рамку не считаем
  const least = Math.min(width, height) * 0.03
  const box = drawn && drawn.w > least && drawn.h > least ? drawn : null
  const centre = box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : at
  const zoom = box ? boxZoom({ width, height }, box) : SPOT.k
  const [vw, vh] = [width / zoom, height / zoom]
  const view: Box | null = centre && {
    x: Math.max(0, Math.min(width - vw, centre.x - vw / 2)),
    y: Math.max(0, Math.min(height - vh, centre.y - vh / 2)),
    w: vw,
    h: vh
  }
  const css = (b: Box): React.CSSProperties => ({ left: `${(b.x / width) * 100}%`, top: `${(b.y / height) * 100}%`, width: `${(b.w / width) * 100}%`, height: `${(b.h / height) * 100}%` })

  return (
    <div
      className="spot"
      role="application"
      aria-label="Место для наезда камеры"
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
      onPointerMove={(e) => setAt(toDoc(e))}
      onPointerLeave={() => !from && setAt(null)}
      onPointerDown={(e) => {
        if (e.button !== 0) return props.onClose()
        e.currentTarget.setPointerCapture(e.pointerId)
        setFrom(toDoc(e))
        setAt(toDoc(e))
      }}
      onPointerUp={() => {
        if (from && centre) props.onPick({ ...centre, box: box ? { w: box.w, h: box.h } : undefined })
      }}
      onPointerCancel={() => setFrom(null)}
    >
      {view && <div className="spot-view" style={css(view)} />}
      {box && <div className="spot-box" style={css(box)} />}
      <div className="spot-hint">
        <b>Щёлкни место</b> — камера подъедет к нему. <b>Обведи</b> — ещё и загорится рамка. Esc — отмена
      </div>
    </div>
  )
}
