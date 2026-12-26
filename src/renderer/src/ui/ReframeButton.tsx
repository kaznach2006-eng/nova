// «Авто-кадр»: запись шире или выше кадра ведётся за действием (ключи позиции)
import { useState, type JSX } from 'react'
import { autoReframe } from '../core/reframe'
import { punchOnMarks } from '../core/punch'
import type { Layer } from '../core/document'

export function ReframeButton(props: { layer: Layer; onDone: (text: string) => void }): JSX.Element | null {
  const [part, setPart] = useState<number | null>(null)
  if (props.layer.kind !== 'video') return null
  const go = async (): Promise<void> => {
    setPart(0)
    try {
      const r = await autoReframe(props.layer.id, setPart)
      props.onDone(`Авто-кадр: ${r.keys} ключей ${r.axis === 'x' ? 'по горизонтали' : 'по вертикали'} — поправить можно на шкале. Вернуть — Ctrl+Z`)
    } catch (e) {
      props.onDone('Авто-кадр: ' + (e instanceof Error ? e.message : String(e)))
    }
    setPart(null)
  }
  return (
    <div className="spd">
      <button
        type="button"
        className="btn sm"
        disabled={part !== null}
        onClick={() => void go()}
        title="Горизонтальная или квадратная запись в вертикальном ролике: кадр сам плавно ведётся туда, где больше всего движения"
      >
        {part === null ? 'Авто-кадр за действием' : `Смотрю запись… ${Math.round(part * 100)}%`}
      </button>
      <button
        type="button"
        className="btn sm"
        disabled={part !== null}
        onClick={() => {
          void punchOnMarks(props.layer.id)
            .then((r) => props.onDone(`Толчков: ${r.hits} — на метках кадр приближается и возвращается. Вернуть — Ctrl+Z`))
            .catch((e) => props.onDone('Толчки: ' + (e instanceof Error ? e.message : String(e))))
        }}
        title="На каждой метке шкалы (M или «Найти громкие моменты») кадр резко приближается на 12% и за полсекунды возвращается — удар камерой"
      >
        Толчки на метки
      </button>
    </div>
  )
}
