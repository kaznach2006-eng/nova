// Скорость видео, звука или вложенной сцены. Клип становится короче или длиннее, голос не меняет высоту.
import { useEffect, useState } from 'react'
import { bus } from '../core/appBus'
import { canReverse, setReversed } from '../core/reverse'
import { canRamp, setRamp } from '../core/ramp'
import { RAMP_PRESETS, RAMP_MAX, type RampPoints } from '../../../shared/ramp'
import { MAX_SPEED, MIN_SPEED, speedOf, type Layer } from '../core/document'

const CHIPS = [0.5, 1, 1.5, 2, 4]
const ru = (v: number): string => String(v).replace('.', ',')

// Картинка кривой: по горизонтали время клипа, по вертикали скорость (логарифмом, чтобы 0,2× и 5× были видны одинаково)
function RampGlyph(props: { points: RampPoints }): JSX.Element {
  const y = (s: number): number => 13 - (Math.log(s / 0.1) / Math.log(RAMP_MAX / 0.1)) * 11
  const d = props.points.map(([u, s], i) => `${i ? 'L' : 'M'}${(1 + u * 26).toFixed(1)} ${y(s).toFixed(1)}`).join(' ')
  return (
    <svg width="28" height="14" viewBox="0 0 28 14" aria-hidden="true">
      <path d={`M1 ${y(1).toFixed(1)} H27`} stroke="currentColor" strokeOpacity="0.25" strokeDasharray="2 2" fill="none" />
      <path d={d} stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export function SpeedPanel(props: { layer: Layer }): JSX.Element {
  const l = props.layer
  const speed = speedOf(l)
  const [text, setText] = useState(ru(speed))
  useEffect(() => setText(ru(speed)), [l.id, speed])
  const set = (v: number): void => {
    if (v !== speed) bus.dispatch({ type: 'clip.speed', payload: { id: l.id, speed: v } })
  }
  const [turning, setTurning] = useState<number | null>(null) // доля готового перевёрнутого файла
  const [error, setError] = useState('')
  useEffect(() => setError(''), [l.id])
  const turn = async (on: boolean): Promise<void> => {
    setError('')
    setTurning(0)
    try {
      await setReversed(l.id, on, setTurning)
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (!text.includes('отменено')) setError(text)
    }
    setTurning(null)
  }
  const [ramping, setRamping] = useState<number | null>(null) // доля пересчитанного файла
  const ramp = async (preset: string | null): Promise<void> => {
    setError('')
    setRamping(0)
    try {
      await setRamp(l.id, preset ? { preset } : null, setRamping)
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      if (!text.includes('отменено')) setError(text)
    }
    setRamping(null)
  }
  const commit = (): void => {
    const v = parseFloat(text.replace(',', '.'))
    if (v > 0) set(Math.max(MIN_SPEED, Math.min(MAX_SPEED, v)))
    else setText(ru(speed))
  }
  return (
    <>
      <div className="sep">Скорость</div>
      <div className="spd">
        {CHIPS.map((c) => (
          <button key={c} type="button" className="spd-chip" aria-pressed={c === speed} onClick={() => set(c)}>
            {ru(c)}×
          </button>
        ))}
        <input
          className="spd-in"
          inputMode="decimal"
          aria-label="Своя скорость"
          title={`Своя скорость, от ${ru(MIN_SPEED)} до ${MAX_SPEED}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
      </div>
      {canRamp(l) && (
        <>
          <div className="ramp-head">
            <span>Кривая</span>
            {l.ramp && ramping === null && (
              <button type="button" className="mini-btn" onClick={() => void ramp(null)} title="Вернуть обычную скорость и звук">
                Снять
              </button>
            )}
          </div>
          {ramping === null ? (
            <div className="ramp-grid" role="group" aria-label="Кривая скорости">
              {RAMP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ramp-chip"
                  aria-pressed={l.ramp?.preset === p.id}
                  title={`${p.name}: ${p.about}. Звук клипа уходит — ставь под музыку`}
                  onClick={() => void ramp(p.id)}
                >
                  <RampGlyph points={p.points} />
                  {p.name}
                </button>
              ))}
            </div>
          ) : (
            <div className="field">
              <span className="field-wide" role="status">
                Пересчитываю скорость… {Math.round(ramping * 100)}%
              </span>
              <button type="button" className="mini-btn" onClick={() => window.novaRamp?.cancel()}>
                Отменить
              </button>
            </div>
          )}
          {l.ramp && <div className="hint">С кривой у клипа нет своего звука: под ним музыка или звуки из библиотеки.</div>}
        </>
      )}
      {canReverse(l) &&
        (turning === null ? (
          <label className="field" title="Клип идёт с конца к началу, звук тоже. Первый раз Nova готовит перевёрнутый файл">
            <span className="field-wide">Задом наперёд</span>
            <input type="checkbox" className="field-check" checked={!!l.reversed} onChange={(e) => void turn(e.target.checked)} />
          </label>
        ) : (
          <div className="field">
            <span className="field-wide" role="status">
              Переворачиваю… {Math.round(turning * 100)}%
            </span>
            <button type="button" className="mini-btn" onClick={() => window.novaReverse?.cancel()}>
              Отменить
            </button>
          </div>
        ))}
      {error && (
        <div className="hint" role="alert">
          Не получилось: {error}
        </div>
      )}
    </>
  )
}
