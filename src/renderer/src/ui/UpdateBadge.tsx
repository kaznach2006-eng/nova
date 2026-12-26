// Плашка в шапке: обновление скачивается или готово. Пока обновлений нет — её не видно.
import { useEffect, useState } from 'react'

type S = Awaited<ReturnType<NonNullable<Window['novaApp']>['updateState']>>

export function UpdateBadge(): React.JSX.Element | null {
  const [s, setS] = useState<S | null>(null)
  useEffect(() => {
    const api = window.novaApp
    if (!api?.onUpdate) return
    void api.updateState().then(setS).catch(() => undefined)
    return api.onUpdate(setS)
  }, [])
  if (!s) return null
  if (s.state === 'available' || s.state === 'downloading')
    return (
      <span className="upd-badge" role="status" title="Новая версия Nova скачивается в фоне, работать можно дальше">
        Обновление {s.version}
        {s.percent !== undefined ? ` · ${s.percent}%` : '…'}
      </span>
    )
  if (s.state === 'ready')
    return (
      <button
        type="button"
        className="btn upd-badge ready"
        title="Nova закроется, поставит новую версию и откроется снова. Несохранённый проект она предложит сохранить"
        onClick={() => void window.novaApp?.installUpdate()}
      >
        Обновить до {s.version} — перезапустить
      </button>
    )
  return null
}
