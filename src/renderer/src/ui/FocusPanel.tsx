// Что происходит с картинкой под слоем, пока он в кадре: титр или карточка выходит на первый план.
import { bus } from '../core/appBus'
import type { FocusMode, Layer } from '../core/document'

const MODES: { id?: FocusMode; name: string; title: string }[] = [
  { name: 'Нет', title: 'Картинка под слоем не меняется' },
  { id: 'blur', name: 'Размыть', title: 'Пока слой в кадре, всё под ним не в фокусе' },
  { id: 'dim', name: 'Затемнить', title: 'Пока слой в кадре, всё под ним темнее' },
  { id: 'both', name: 'Всё вместе', title: 'Размыть и затемнить: самый сильный акцент' }
]

export function FocusPanel(props: { layer: Layer }): JSX.Element {
  return (
    <>
      <div className="sep">Фон под слоем</div>
      <div className="fit-row" role="group" aria-label="Фон под слоем">
        {MODES.map((m) => (
          <button
            key={m.name}
            type="button"
            className="spd-chip"
            aria-pressed={props.layer.focus === m.id}
            title={m.title}
            onClick={() => bus.dispatch({ type: 'layer.focus', payload: { id: props.layer.id, focus: m.id } })}
          >
            {m.name}
          </button>
        ))}
      </div>
    </>
  )
}
