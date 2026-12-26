// Камера внутри клипа: наезд, отъезд и рывок на бегунке одной кнопкой.
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { zoomOf, type ZoomKind } from '../core/zoom'

const KINDS: { id: ZoomKind; name: string; title: string }[] = [
  { id: 'none', name: 'Нет', title: 'Кадр стоит на месте' },
  { id: 'in', name: 'Наезд', title: 'Медленно приближается весь клип' },
  { id: 'out', name: 'Отъезд', title: 'Медленно отдаляется весь клип' },
  { id: 'punch', name: 'Рывок', title: 'Резко приблизить там, где стоит бегунок. Следующий рывок вернёт обратно' }
]

export function ZoomPanel(props: { layer: Layer }): JSX.Element {
  const now = zoomOf(props.layer)
  return (
    <div className="fit-row" role="group" aria-label="Движение камеры">
      {KINDS.map((k) => (
        <button
          key={k.id}
          type="button"
          className="spd-chip"
          aria-pressed={k.id === now}
          title={k.title}
          onClick={() =>
            bus.dispatch({ type: 'layer.zoom', payload: { id: props.layer.id, kind: k.id, t: bus.getDocument().time } })
          }
        >
          {k.name}
        </button>
      ))}
    </div>
  )
}
