// «Обрезка»: срезать края кадра с каждой стороны, как Crop в CapCut
import type { JSX } from 'react'
import { bus } from '../core/appBus'
import type { Crop, Layer } from '../core/document'
import { CROP_MAX, cleanCrop } from '../core/crop'

const SIDES: { id: keyof Crop; name: string }[] = [
  { id: 'l', name: 'Слева' },
  { id: 'r', name: 'Справа' },
  { id: 't', name: 'Сверху' },
  { id: 'b', name: 'Снизу' }
]

export function CropPanel(props: { layer: Layer }): JSX.Element {
  const { layer } = props
  const now: Crop = layer.crop ?? { l: 0, t: 0, r: 0, b: 0 }
  const live = (side: keyof Crop, v: number): void =>
    bus.apply({ type: 'layer.crop', payload: { id: layer.id, crop: cleanCrop({ ...now, [side]: v }) } })
  return (
    <div className="crop">
      {SIDES.map((s) => (
        <label key={s.id} className="field" title={`Сколько срезать ${s.name.toLowerCase()}, процент картинки`}>
          <span>{s.name}</span>
          <input
            type="range"
            min={0}
            max={CROP_MAX}
            step={0.005}
            value={now[s.id]}
            onPointerDown={() => bus.beginTransaction()}
            onPointerUp={() => bus.endTransaction()}
            onKeyDown={() => bus.beginTransaction()}
            onKeyUp={() => bus.endTransaction()}
            onChange={(e) => live(s.id, Number(e.target.value))}
          />
          <span className="field-num">{Math.round(now[s.id] * 100)}</span>
        </label>
      ))}
      {layer.crop && (
        <button type="button" className="mini-btn" onClick={() => bus.dispatch({ type: 'layer.crop', payload: { id: layer.id } })}>
          Без обрезки
        </button>
      )}
    </div>
  )
}
