// Инспектор пометки от руки: вид, мел или маркер, толщина, скорость руки, цвет.
import { bus } from '../core/appBus'
import { doodleColor, DOODLE_DEFAULT, DOODLE_LOOK, DOODLE_RANGE, type Doodle, type DoodleInk, type DoodleKind } from '../core/doodle'
import type { Layer } from '../core/document'
import { Icon } from './Icon'

const KINDS = Object.keys(DOODLE_LOOK) as DoodleKind[]
const INKS: { id: DoodleInk; name: string; title: string }[] = [
  { id: 'chalk', name: 'Мел', title: 'Крошится и чуть дрожит, как нарисовано от руки по кадрам' },
  { id: 'marker', name: 'Маркер', title: 'Ровная плотная линия' }
]
const ROWS = [
  { key: 'size', name: 'Толщина', title: 'Толще или тоньше обычного' },
  { key: 'draw', name: 'Рисуется', title: 'За сколько секунд рука рисует пометку' }
] as const

const valueText = (key: (typeof ROWS)[number]['key'], v: number): string =>
  key === 'draw' ? `${v.toFixed(1).replace('.', ',')} с` : `${v.toFixed(1).replace('.', ',')}×`

export function DoodlePanel(props: { layer: Layer & { doodle: Doodle }; onPreview: () => void }): JSX.Element {
  const { id, doodle, color } = props.layer
  const set = (d: Partial<Doodle>): void => bus.dispatch({ type: 'layer.doodle', payload: { id, doodle: d } })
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
      <div className="fit-row fit-modes" role="group" aria-label="Какая пометка">
        {KINDS.map((k) => (
          <button key={k} type="button" className="spd-chip" title={DOODLE_LOOK[k].hint} aria-pressed={doodle.kind === k} onClick={() => set({ kind: k })}>
            {k === 'light' ? 'Световая' : DOODLE_LOOK[k].name}
          </button>
        ))}
      </div>
      {doodle.kind !== 'light' && (
        <div className="fit-row fit-modes" role="group" aria-label="Чем нарисовано">
          {INKS.map((k) => (
            <button key={k.id} type="button" className="spd-chip" title={k.title} aria-pressed={(doodle.ink ?? DOODLE_DEFAULT.ink) === k.id} onClick={() => set({ ink: k.id })}>
              {k.name}
            </button>
          ))}
        </div>
      )}
      {ROWS.map(({ key, name, title }) => {
        const v = doodle[key] ?? DOODLE_DEFAULT[key]
        const [min, max] = DOODLE_RANGE[key]
        return (
          <div className="snd-row look-row" key={key} title={title}>
            <span className="snd-name">{name}</span>
            <input
              className="slider"
              type="range"
              min={min}
              max={max}
              step={0.05}
              value={v}
              aria-label={name}
              aria-valuetext={valueText(key, v)}
              style={{ ['--pct' as string]: `${((v - min) / (max - min)) * 100}%` }}
              {...edit}
              onChange={(e) => bus.apply({ type: 'layer.doodle', payload: { id, doodle: { [key]: parseFloat(e.target.value) } } })}
              onDoubleClick={() => set({ [key]: DOODLE_DEFAULT[key] })}
            />
            <span className="snd-val">{valueText(key, v)}</span>
          </div>
        )
      })}
      <label className="field">
        <span className="field-wide">Цвет</span>
        <input type="color" value={color ?? doodleColor(doodle.kind)} onChange={(e) => bus.dispatch({ type: 'layer.text', payload: { id, color: e.target.value } })} />
      </label>
      <div className="fit-row fit-modes doodle-acts">
        {doodle.kind !== 'light' && (
          <button type="button" className="spd-chip" title="Другой почерк той же пометки" onClick={() => set({ seed: (doodle.seed ?? DOODLE_DEFAULT.seed) + 1 })}>
            Другой почерк
          </button>
        )}
        <button type="button" className="spd-chip" title="Проиграть, как рисуется пометка" onClick={props.onPreview}>
          <Icon name="play" size={11} />
          Показать
        </button>
      </div>
      <div className="hint">Пометку можно двигать и растягивать на холсте. Чтобы она ехала за предметом в записи — «Следовать» ниже</div>
    </>
  )
}
