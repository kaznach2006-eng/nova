// Слежение: слой едет за объектом в видео под ним (follow.ts). Путь считается по кнопке, потом только читается.
import { useRef, useState } from 'react'
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { followUnder, videoUnder } from '../core/followLayer'

export function FollowPanel(props: { layer: Layer; time: number }): JSX.Element {
  const l = props.layer
  const [part, setPart] = useState<number | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const stop = useRef(false)
  const doc = bus.getDocument()
  const under = videoUnder(doc, l, props.time)
  const path = l.follow?.path
  const run = async (): Promise<void> => {
    stop.current = false
    setNote(null)
    setPart(0)
    try {
      const res = await followUnder(bus.getDocument(), l, {}, setPart, () => stop.current)
      bus.dispatch({ type: 'layer.follow', payload: { id: l.id, follow: res.follow } })
      setNote(res.lost > 0.15 ? `Объект терялся в ${Math.round(res.lost * 100)}% кадров: там слой стоял на месте` : null)
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setPart(null)
    }
  }
  return (
    <>
      <div className="sep">За объектом</div>
      <div className="hint">
        {path
          ? `Едет за объектом с ${path[0].toFixed(1)} по ${path[path.length - 3].toFixed(1)} с`
          : under
            ? 'Поставь слой на объект в видео и нажми «Следовать»'
            : 'Под слоем сейчас нет видео: поставь бегунок туда, где объект виден'}
      </div>
      <div className="fit-row" role="group" aria-label="За объектом">
        {part == null ? (
          <button type="button" className="spd-chip" disabled={!under} onClick={() => void run()} title="Nova пройдёт запись кадр за кадром и запомнит, куда движется то, что под слоем">
            {path ? 'Пересчитать' : 'Следовать'}
          </button>
        ) : (
          <button type="button" className="spd-chip" onClick={() => (stop.current = true)} title="Остановить слежение">
            Стоп · {Math.round(part * 100)}%
          </button>
        )}
        {path && part == null && (
          <button type="button" className="spd-chip" onClick={() => bus.dispatch({ type: 'layer.follow', payload: { id: l.id } })} title="Слой снова стоит на месте">
            Отклеить
          </button>
        )}
      </div>
      {note && <div className="hint">{note}</div>}
    </>
  )
}
