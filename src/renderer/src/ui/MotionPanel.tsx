// Объём и связи слоя: глубина, наклон, за кем он едет, смаз движения, дрожание. Для камеры — её оптика.
import { bus } from '../core/appBus'
import { parentLoops } from '../core/place'
import type { AnimProp, Layer } from '../core/document'

const DEPTH: [AnimProp, string, number][] = [
  ['z', 'Глубина', 10],
  ['rotX', 'Наклон X°', 1],
  ['rotY', 'Наклон Y°', 1]
]

export function MotionPanel(props: {
  layer: Layer
  layers: Layer[]
  field: (prop: AnimProp, label: string, step: number) => JSX.Element | null
}): JSX.Element {
  const { layer: l, layers, field } = props
  const camera = l.kind === 'camera'
  const hosts = layers.filter((o) => o.kind !== 'audio' && !o.trackClip && !parentLoops(layers, l.id, o.id))
  const set = (payload: Partial<Layer>): void => bus.dispatch({ type: 'layer.motion', payload: { id: l.id, ...payload } })
  const live = {
    onPointerDown: () => bus.beginTransaction(),
    onPointerUp: () => bus.endTransaction(),
    onPointerCancel: () => bus.endTransaction(),
    onKeyDown: () => bus.beginTransaction(),
    onKeyUp: () => bus.endTransaction(),
    onBlur: () => bus.endTransaction()
  }
  const dial = (name: string, title: string, value: number, max: number, text: string, change: (v: number) => Partial<Layer>): JSX.Element => (
    <div className="snd-row look-row" title={title}>
      <span className="snd-name">{name}</span>
      <input
        className="slider"
        type="range"
        min={0}
        max={max}
        step={max / 100}
        value={value}
        aria-label={name}
        style={{ ['--pct' as string]: `${(value / max) * 100}%` }}
        {...live}
        onChange={(e) => bus.apply({ type: 'layer.motion', payload: { id: l.id, ...change(parseFloat(e.target.value)) } })}
        onDoubleClick={() => set(change(0))}
      />
      <span className="snd-val">{text}</span>
    </div>
  )
  const shake = l.wiggle?.move ?? 0
  return (
    <>
      {!l.trackClip && DEPTH.map(([prop, label, step]) => <div key={prop}>{field(prop, label, step)}</div>)}
      {camera &&
        dial('Резкость', 'Размывает всё, что ближе или дальше плоскости, на которую смотрит камера', l.dof ?? 0, 1, `${Math.round((l.dof ?? 0) * 100)}%`, (v) => ({
          dof: v || undefined
        }))}
      {!l.trackClip &&
        dial('Дрожание', 'Лёгкое живое движение, как у камеры в руках', shake, 60, shake ? `${Math.round(shake)} px` : 'нет', (v) => ({
          wiggle: v ? { speed: 1, ...l.wiggle, move: v, turn: +(v / 30).toFixed(2) } : undefined
        }))}
      {!l.trackClip && (
        <label className="field" title="Слой едет, крутится и растёт вместе с выбранным. На месте он при этом не сдвинется">
          <span className="field-wide">Ехать за</span>
          <select
            className="field-select"
            value={l.parent ?? ''}
            onChange={(e) => bus.dispatch({ type: 'layer.parent', payload: { id: l.id, parent: e.target.value || null } })}
          >
            <option value="">сам по себе</option>
            {hosts.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!camera && l.kind !== 'null' && (
        <label className="field" title="Быстро летящий слой смазывается, как на настоящей съёмке">
          <span className="field-wide">Смаз движения</span>
          <input type="checkbox" className="field-check" checked={!!l.motionBlur} onChange={(e) => set({ motionBlur: e.target.checked || undefined })} />
        </label>
      )}
      {!camera && !l.trackClip && layers.some((o) => o.kind === 'camera') && (
        <label className="field" title="Слой стоит на месте, куда бы ни поехала камера: фон, логотип в углу">
          <span className="field-wide">Камера не двигает</span>
          <input type="checkbox" className="field-check" checked={!!l.pinned} onChange={(e) => set({ pinned: e.target.checked || undefined })} />
        </label>
      )}
    </>
  )
}

// Контур фигуры: толщина, цвет, без заливки, сколько его нарисовано
export function StrokePanel(props: { layer: Layer; field: (prop: AnimProp, label: string, step: number) => JSX.Element | null }): JSX.Element {
  const l = props.layer
  const width = l.strokeWidth ?? 0
  const set = (payload: Partial<Layer>): void => bus.dispatch({ type: 'layer.shape', payload: { id: l.id, ...payload } })
  return (
    <>
      <label className="field">
        <span className="field-wide">Контур, px</span>
        <input
          type="number"
          min={0}
          step={1}
          value={width}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (v >= 0) set({ strokeWidth: v, strokeColor: l.strokeColor ?? '#ffffff', ...(v ? {} : { hollow: undefined }) })
          }}
        />
      </label>
      {width > 0 && (
        <>
          <label className="field">
            <span className="field-wide">Цвет контура</span>
            <input type="color" value={l.strokeColor ?? '#ffffff'} onChange={(e) => set({ strokeColor: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-wide">Без заливки</span>
            <input type="checkbox" className="field-check" checked={!!l.hollow} onChange={(e) => set({ hollow: e.target.checked || undefined })} />
          </label>
          {props.field('trimStart', 'Начало', 0.01)}
          {props.field('trimEnd', 'Конец', 0.01)}
        </>
      )}
    </>
  )
}
