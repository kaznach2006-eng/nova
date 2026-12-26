// «Убрать паузы» у клипа монтажа: тишина вырезается, остальное встаёт встык. Одна отмена возвращает всё.
import { useEffect, useState } from 'react'
import { removePauses } from '../core/silence'
import type { Layer } from '../core/document'

const MIN = [0.3, 0.5, 1] // паузы короче не трогаем
const ru = (v: number): string => String(v).replace('.', ',')

export function PausePanel(props: { layer: Layer; onDone: (text: string) => void }): JSX.Element {
  const [min, setMin] = useState(0.5)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => setError(''), [props.layer.id])
  const run = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const r = await removePauses(props.layer.id, { minPause: min })
      props.onDone(r.removed ? `Вырезано пауз: ${r.removed}, ролик короче на ${ru(r.saved)} с. Вернуть — Ctrl+Z` : 'Пауз длиннее ' + ru(min) + ' с не нашлось')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  return (
    <>
      <div className="sep">Паузы</div>
      <div className="spd">
        <button type="button" className="btn sm" disabled={busy} onClick={() => void run()} title="Вырезать тишину между фразами: остальное встанет встык">
          {busy ? 'Ищу паузы…' : 'Убрать паузы'}
        </button>
        {MIN.map((m) => (
          <button key={m} type="button" className="spd-chip" aria-pressed={m === min} onClick={() => setMin(m)} title={`Резать паузы от ${ru(m)} с`}>
            от {ru(m)} с
          </button>
        ))}
      </div>
      {error && (
        <div className="hint" role="alert">
          Не получилось: {error}
        </div>
      )}
    </>
  )
}
