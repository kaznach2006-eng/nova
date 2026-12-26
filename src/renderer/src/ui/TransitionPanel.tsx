// Инспектор стыка монтажной дорожки: галерея переходов с живыми миниатюрами, длительность, направление.
// Миниатюры рисует та же функция drawTransition, что и сам ролик, — превью не расходится с результатом.
import { useEffect, useRef, type JSX } from 'react'
import type { Layer } from '../core/document'
import {
  TRANSITIONS,
  TRANSITION_DIRS,
  drawTransition,
  transitionInfo,
  type TransitionDef,
  type TransitionDir,
  type TransitionType
} from '../core/transitions'
import { Icon, type IconName } from './Icon'

const TW = 144
const TH = 81

// Две условные сцены для миниатюр (одни на все карточки)
let samples: [HTMLCanvasElement, HTMLCanvasElement] | null = null
function sampleFrames(): [HTMLCanvasElement, HTMLCanvasElement] {
  if (samples) return samples
  const make = (sky: string, hill: string, sun: string, sunX: number, flip: boolean): HTMLCanvasElement => {
    const c = document.createElement('canvas')
    c.width = TW
    c.height = TH
    const x = c.getContext('2d') as CanvasRenderingContext2D
    x.fillStyle = sky
    x.fillRect(0, 0, TW, TH)
    x.fillStyle = sun
    x.beginPath()
    x.arc(sunX, 30, 12, 0, Math.PI * 2)
    x.fill()
    x.fillStyle = hill
    x.beginPath()
    x.moveTo(0, TH)
    x.lineTo(0, flip ? 46 : 64)
    x.lineTo(50, flip ? 62 : 40)
    x.lineTo(96, flip ? 44 : 60)
    x.lineTo(TW, flip ? 60 : 48)
    x.lineTo(TW, TH)
    x.fill()
    return c
  }
  samples = [make('#39465c', '#1f2836', '#c9d4e6', 38, false), make('#b98a5e', '#5b3d2c', '#f6e3c4', 104, true)]
  return samples
}

// На каком моменте застыть, чтобы по картинке было понятно, что это за переход
const STILL: Partial<Record<TransitionType, number>> = { dip: 0.3, flash: 0.36, 'zoom-in': 0.34, 'zoom-out': 0.34, whip: 0.36, spin: 0.34, split: 0.4, burn: 0.3, roll: 0.33 }

function Thumb(props: { def: TransitionDef }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const raf = useRef(0)
  const { type, dir } = props.def
  const draw = (p: number): void => {
    const c = ref.current?.getContext('2d')
    if (!c) return
    const [a, b] = sampleFrames()
    c.clearRect(0, 0, TW, TH)
    drawTransition(c, a, b, TW, TH, p, { type, dir })
  }
  const still = (): void => {
    cancelAnimationFrame(raf.current)
    draw(STILL[type] ?? 0.5)
  }
  useEffect(() => {
    still()
    return () => cancelAnimationFrame(raf.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, dir])
  const play = (): void => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    cancelAnimationFrame(raf.current)
    const t0 = performance.now()
    const tick = (now: number): void => {
      const t = ((now - t0) / 1000) % 1.5 // 0.9 с переход + пауза на втором кадре
      draw(Math.min(1, t / 0.9))
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
  }
  return <canvas ref={ref} width={TW} height={TH} onPointerEnter={play} onPointerLeave={still} />
}

const DIR_ICON: Record<TransitionDir, IconName> = { left: 'arrow-left', right: 'arrow-right', up: 'up', down: 'down' }
const DIR_NAME: Record<TransitionDir, string> = { left: 'Влево', right: 'Вправо', up: 'Вверх', down: 'Вниз' }

export function TransitionPanel(props: {
  clip: Layer
  prev: Layer
  max: number // самая большая длина перехода, которую вмещают оба клипа
  joints: number // сколько всего стыков на дорожке
  onPick: (type: TransitionType, dir?: TransitionDir) => void
  onDurationStart: () => void
  onDuration: (sec: number) => void
  onDurationEnd: () => void
  onAll: () => void
  onRemove: () => void
  onPlay: () => void
}): JSX.Element {
  const { clip, prev, max } = props
  const dur = clip.fadeIn ?? 0
  const on = dur > 0
  const type = clip.transition?.type ?? 'dissolve'
  const dir = clip.transition?.dir ?? 'left'
  const info = transitionInfo(type)
  const top = Math.max(0.1, Math.min(3, max))
  const dragging = useRef(false)
  const endDrag = (): void => {
    if (!dragging.current) return
    dragging.current = false
    props.onDurationEnd()
  }
  return (
    <div className="trans-panel">
      <div className="trans-between" title={`${prev.name} → ${clip.name}`}>
        <span>{prev.name}</span>
        <Icon name="arrow-right" size={12} />
        <span>{clip.name}</span>
      </div>

      {on ? (
        <>
          <div className="field">
            <span className="field-wide">Длительность</span>
            <input
              type="range"
              className="slider"
              aria-label="Длительность перехода, секунды"
              min={0.1}
              max={top}
              step={0.05}
              value={Math.min(top, dur)}
              style={{ ['--pct' as string]: `${((Math.min(top, dur) - 0.1) / Math.max(0.01, top - 0.1)) * 100}%` }}
              onPointerDown={() => {
                dragging.current = true
                props.onDurationStart()
                window.addEventListener('pointerup', endDrag, { once: true })
              }}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                // с клавиатуры: каждый шаг — отдельная запись undo
                const single = !dragging.current
                if (single) props.onDurationStart()
                props.onDuration(v)
                if (single) props.onDurationEnd()
              }}
            />
            <span className="trans-sec">{dur.toFixed(2)} с</span>
          </div>
          {info.directional && (
            <div className="field">
              <span className="field-wide">Направление</span>
              <div className="trans-dirs">
                {TRANSITION_DIRS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`align-btn ${d === dir ? 'active' : ''}`}
                    title={DIR_NAME[d]}
                    aria-label={DIR_NAME[d]}
                    aria-pressed={d === dir}
                    onClick={() => props.onPick(type, d)}
                  >
                    <Icon name={DIR_ICON[d]} size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="trans-actions">
            <button className="btn with-icon" onClick={props.onPlay}>
              <Icon name="play" size={13} /> Проиграть
            </button>
            {props.joints > 1 && (
              <button className="btn" onClick={props.onAll} title="Такой же переход на каждом стыке дорожки">
                На все стыки
              </button>
            )}
            <button className="btn danger" onClick={props.onRemove} title="Вернуть прямую склейку">
              Убрать
            </button>
          </div>
        </>
      ) : (
        <div className="hint">Сейчас здесь прямая склейка. Наведи на переход, чтобы увидеть его, и кликни, чтобы поставить.</div>
      )}

      <div className="trans-grid">
        {TRANSITIONS.map((t) => (
          <button
            key={t.id}
            type="button"
            title={t.name}
            className={`trans-card ${on && t.id === type ? 'on' : ''}`}
            aria-pressed={on && t.id === type}
            onClick={() => props.onPick(t.id, t.directional ? dir : undefined)}
          >
            <Thumb def={{ type: t.id, dir }} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      {max < 0.2 && <div className="hint">Клипы слишком короткие: для перехода нужен запас длины с обеих сторон.</div>}
    </div>
  )
}
