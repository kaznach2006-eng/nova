// Камера внутри клипа: наезд, отъезд и рывок на бегунке одной кнопкой, наезд в выбранное место кадра.
import { useState, type JSX } from 'react'
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { hasSpot, SPOT, zoomOf, type ZoomKind } from '../core/zoom'
import { Icon } from './Icon'

const KINDS: { id: ZoomKind; name: string; title: string }[] = [
  { id: 'none', name: 'Нет', title: 'Кадр стоит на месте' },
  { id: 'in', name: 'Наезд', title: 'Медленно приближается весь клип' },
  { id: 'out', name: 'Отъезд', title: 'Медленно отдаляется весь клип' },
  { id: 'punch', name: 'Рывок', title: 'Резко приблизить там, где стоит бегунок. Следующий рывок вернёт обратно' }
]
export interface SpotStay {
  hold: number
  back: boolean
}
const STAY: { name: string; title: string; stay: SpotStay }[] = [
  { name: '1 с', title: 'Постоять секунду и вернуться', stay: { hold: 1, back: true } },
  { name: '2 с', title: 'Постоять две секунды и вернуться', stay: { hold: SPOT.hold, back: true } },
  { name: '4 с', title: 'Постоять четыре секунды и вернуться', stay: { hold: 4, back: true } },
  { name: 'До конца', title: 'Остаться на месте до конца клипа', stay: { hold: 0, back: false } }
]

export function ZoomPanel(props: { layer: Layer; aiming: boolean; onAim: (stay: SpotStay) => void }): JSX.Element {
  const now = zoomOf(props.layer)
  const spot = hasSpot(props.layer)
  const [stay, setStay] = useState(1)
  return (
    <>
      <div className="fit-row" role="group" aria-label="Движение камеры">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            className="spd-chip"
            aria-pressed={k.id === now && !spot}
            title={k.title}
            onClick={() =>
              bus.dispatch({ type: 'layer.zoom', payload: { id: props.layer.id, kind: k.id, t: bus.getDocument().time } })
            }
          >
            {k.name}
          </button>
        ))}
      </div>
      <button type="button" className="btn with-icon spot-btn" aria-pressed={props.aiming} title="Показать место в кадре: камера подъедет к нему с бегунка и вернётся" onClick={() => props.onAim(STAY[stay].stay)}>
        <Icon name="aim" size={14} /> {props.aiming ? 'Покажи место в кадре…' : 'Наезд в место кадра'}
      </button>
      <div className="fit-row spot-stay" role="group" aria-label="Сколько камера стоит на месте">
        <span className="snd-name">Стоит</span>
        {STAY.map((s, i) => (
          <button key={s.name} type="button" className="spd-chip" aria-pressed={i === stay} title={s.title} onClick={() => setStay(i)}>
            {s.name}
          </button>
        ))}
      </div>
    </>
  )
}
