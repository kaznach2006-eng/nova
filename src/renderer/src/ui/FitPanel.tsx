// Как картинка стоит в кадре: целиком, без полей, на размытом фоне из неё же или карточкой.
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { computeCorner, computeFit, computeHalf, fitMode, halfMode, type Corner, type FitMode, type Half } from '../core/renderer'

const MODES: { id: FitMode; name: string; title: string }[] = [
  { id: 'contain', name: 'Целиком', title: 'Видно всю картинку, по краям могут быть поля' },
  { id: 'cover', name: 'Без полей', title: 'Картинка закрывает весь кадр, лишнее обрезается' },
  { id: 'blur', name: 'Размытый фон', title: 'Видно всю картинку, поля закрывает её размытая копия' },
  { id: 'card', name: 'Карточка', title: 'Поверх кадра: скруглённые углы, тень, лёгкий наклон, влетает с пружиной' }
]

export function FitPanel(props: { layer: Layer }): JSX.Element {
  const doc = bus.getDocument()
  const now = fitMode(doc, props.layer)
  return (
    <div className="fit-row fit-modes" role="group" aria-label="Как стоит в кадре">
      {MODES.filter((m) => m.id !== 'card' || !props.layer.trackClip).map((m) => (
        <button
          key={m.id}
          type="button"
          className="spd-chip"
          aria-pressed={m.id === now}
          title={m.title}
          onClick={() => {
            const fit = computeFit(doc, props.layer.id, m.id)
            if (fit) bus.dispatch({ type: 'layer.fit', payload: { id: props.layer.id, ...fit } })
          }}
        >
          {m.name}
        </button>
      ))}
      {(doc.height >= doc.width ? HALVES.slice(0, 2) : HALVES.slice(2)).map((c) => (
        <button
          key={c.id}
          type="button"
          className="spd-chip"
          aria-pressed={halfMode(doc, props.layer) === c.id}
          title={`Разделённый экран: ${c.title}. Вторую запись поставь в другую половину`}
          aria-label={`Разделённый экран: ${c.title}`}
          onClick={() => {
            const fit = computeHalf(doc, props.layer.id, c.id)
            if (fit) bus.dispatch({ type: 'layer.fit', payload: { id: props.layer.id, ...fit } })
          }}
        >
          {c.name}
        </button>
      ))}
      {!props.layer.trackClip &&
        CORNERS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="spd-chip"
            title={`Картинка в картинке: ${c.title}`}
            aria-label={`Картинка в картинке: ${c.title}`}
            onClick={() => {
              const fit = computeCorner(doc, props.layer.id, c.id)
              if (fit) bus.dispatch({ type: 'layer.fit', payload: { id: props.layer.id, ...fit } })
            }}
          >
            {c.name}
          </button>
        ))}
    </div>
  )
}

const CORNERS: { id: Corner; name: string; title: string }[] = [
  { id: 'tl', name: '↖', title: 'в левый верхний угол' },
  { id: 'tr', name: '↗', title: 'в правый верхний угол' },
  { id: 'bl', name: '↙', title: 'в левый нижний угол' },
  { id: 'br', name: '↘', title: 'в правый нижний угол' }
]

// вертикальный кадр делится на верх и низ, горизонтальный — на левую и правую половины
const HALVES: { id: Half; name: string; title: string }[] = [
  { id: 'top', name: 'Верх', title: 'в верхнюю половину кадра' },
  { id: 'bottom', name: 'Низ', title: 'в нижнюю половину кадра' },
  { id: 'left', name: 'Слева', title: 'в левую половину кадра' },
  { id: 'right', name: 'Справа', title: 'в правую половину кадра' }
]
