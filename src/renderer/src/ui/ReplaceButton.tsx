// Кнопка «Заменить запись…»: другой файл на место клипа, оформление остаётся
import { useRef, useState } from 'react'
import type { Layer } from '../core/document'
import { ACCEPT } from '../core/importMedia'
import { replaceWithFile } from '../core/replace'

export function ReplaceButton({ layer, onDone }: { layer: Layer; onDone: (msg: string) => void }): React.JSX.Element | null {
  const input = useRef<HTMLInputElement>(null)
  const [fromStart, setFromStart] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!['video', 'image', 'audio'].includes(layer.kind)) return null
  const timed = layer.kind !== 'image'
  const what = { video: 'запись', image: 'фото', audio: 'звук' }[layer.kind as 'video' | 'image' | 'audio']
  return (
    <div className="replace-row">
      <button
        type="button"
        className="btn sm"
        disabled={busy}
        title="Поставить другой файл на место этого: подрезка, цвет, эффекты, ключи и место на дорожке останутся"
        onClick={() => input.current?.click()}
      >
        {busy ? 'Заменяю…' : `Заменить ${what}…`}
      </button>
      {timed && (
        <label className="check" title="Новая запись пойдёт с первой секунды, а не с той же секунды, что старая">
          <input type="checkbox" checked={fromStart} onChange={(e) => setFromStart(e.target.checked)} />
          <span>с начала</span>
        </label>
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept={ACCEPT[layer.kind as 'video' | 'image' | 'audio']}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setBusy(true)
          replaceWithFile(layer.id, f, fromStart)
            .then(() => onDone(`Заменено на «${f.name}». Вернуть — Ctrl+Z`))
            .catch((err: unknown) => onDone('Не заменилось: ' + (err instanceof Error ? err.message : String(err))))
            .finally(() => setBusy(false))
        }}
      />
    </div>
  )
}
