// «Скрыть»: размытие или пиксели внутри фигуры. Двигать и растягивать — как обычную фигуру, ехать за объектом — «Следовать»
import type { JSX } from 'react'
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'

const MODES: { id: 'pixel' | 'blur'; name: string }[] = [
  { id: 'pixel', name: 'Пиксели' },
  { id: 'blur', name: 'Размытие' }
]

export function CensorPanel(props: { layer: Layer }): JSX.Element | null {
  const { layer } = props
  const c = layer.censor
  if (!c) return null
  const set = (next: NonNullable<Layer['censor']>): void => bus.dispatch({ type: 'layer.censor', payload: { id: layer.id, censor: next } })
  return (
    <>
      <div className="fit-row" role="group" aria-label="Как скрыть">
        {MODES.map((m) => (
          <button key={m.id} type="button" className="spd-chip" aria-pressed={c.mode === m.id} onClick={() => set({ ...c, mode: m.id })}>
            {m.name}
          </button>
        ))}
      </div>
      <label className="field" title={c.mode === 'pixel' ? 'Размер квадратика, px кадра' : 'Сила размытия, px кадра'}>
        <span>Сила</span>
        <input
          type="range"
          min={4}
          max={80}
          step={1}
          value={c.amount}
          onPointerDown={() => bus.beginTransaction()}
          onPointerUp={() => bus.endTransaction()}
          onChange={(e) => bus.apply({ type: 'layer.censor', payload: { id: layer.id, censor: { ...c, amount: Number(e.target.value) } } })}
        />
        <span className="field-num">{c.amount}</span>
      </label>
      <div className="hint">Ник или номер движется — нажми «Следовать» ниже, и прямоугольник поедет за ним.</div>
    </>
  )
}
