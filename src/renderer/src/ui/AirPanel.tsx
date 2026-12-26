// Инспектор слоя с частицами: снег, дождь, пыль, искры.
import { bus } from '../core/appBus'
import { AIR_DEFAULT, AIR_LOOK, AIR_RANGE, type Air, type AirKind } from '../core/air'
import type { Layer } from '../core/document'

const KINDS = Object.keys(AIR_LOOK) as AirKind[]
const ROWS = [
  { key: 'amount', name: 'Сколько', title: 'Сколько частиц в кадре' },
  { key: 'size', name: 'Размер', title: 'Во сколько раз крупнее обычного' },
  { key: 'speed', name: 'Скорость', title: 'Быстрее или медленнее обычного' },
  { key: 'wind', name: 'Ветер', title: 'Куда сносит: влево или вправо' }
] as const

function valueText(key: (typeof ROWS)[number]['key'], v: number): string {
  if (key === 'amount') return `${Math.round(v * 100)}%`
  if (key === 'wind') return Math.abs(v) < 0.02 ? 'нет' : `${v < 0 ? '←' : '→'} ${Math.round(Math.abs(v) * 100)}%`
  return `${v.toFixed(1).replace('.', ',')}×`
}

export function AirPanel(props: { layer: Layer & { air: Air } }): JSX.Element {
  const { id, air, color } = props.layer
  const edit = {
    onPointerDown: () => bus.beginTransaction(),
    onPointerUp: () => bus.endTransaction(),
    onPointerCancel: () => bus.endTransaction(),
    onKeyDown: () => bus.beginTransaction(),
    onKeyUp: () => bus.endTransaction(),
    onBlur: () => bus.endTransaction()
  }
  return (
    <>
      <div className="fit-row fit-modes" role="group" aria-label="Что летит в кадре">
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="spd-chip"
            aria-pressed={air.kind === k}
            onClick={() => bus.dispatch({ type: 'layer.air', payload: { id, air: { kind: k } } })}
          >
            {AIR_LOOK[k].name}
          </button>
        ))}
      </div>
      {ROWS.map(({ key, name, title }) => {
        const v = air[key] ?? AIR_DEFAULT[key]
        const [min, max] = AIR_RANGE[key]
        return (
          <div className="snd-row look-row" key={key} title={title}>
            <span className="snd-name">{name}</span>
            <input
              className="slider"
              type="range"
              min={min}
              max={max}
              step={0.01}
              value={v}
              aria-label={name}
              aria-valuetext={valueText(key, v)}
              style={{ ['--pct' as string]: `${((v - min) / (max - min)) * 100}%` }}
              {...edit}
              onChange={(e) => bus.apply({ type: 'layer.air', payload: { id, air: { [key]: parseFloat(e.target.value) } } })}
              onDoubleClick={() => bus.dispatch({ type: 'layer.air', payload: { id, air: { [key]: AIR_DEFAULT[key] } } })}
            />
            <span className="snd-val">{valueText(key, v)}</span>
          </div>
        )
      })}
      <label className="field">
        <span className="field-wide">Цвет</span>
        <input
          type="color"
          value={color ?? AIR_LOOK[air.kind].color}
          onChange={(e) => bus.dispatch({ type: 'layer.text', payload: { id, color: e.target.value } })}
        />
      </label>
    </>
  )
}
