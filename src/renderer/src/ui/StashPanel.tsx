// «Мои заготовки»: окошко у левой панели — сохранить выделенные слои и вставить готовое в место плейхеда
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { insertPreset, savePreset } from '../core/stash'
import { when } from './RecentMenu'

export function StashPanel(props: { picked: string[]; top: number; onClose: () => void; onInserted: (ids: string[], text: string) => void; onSaved: (text: string) => void }): JSX.Element {
  const [list, setList] = useState<{ name: string; at: number }[] | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const load = (): void => void window.novaPresets?.list().then(setList)
  useEffect(() => {
    load()
    const down = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.stash-toggle')) props.onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [])
  const save = async (): Promise<void> => {
    setError('')
    try {
      const r = await savePreset(name || 'Заготовка', props.picked)
      setName('')
      load()
      props.onSaved(`Заготовка «${r.name}» сохранена (слоёв: ${r.count}) — вставляется в любом проекте`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const taken = !!list?.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())
  return (
    <div className="recent-pop stash-pop" role="dialog" aria-label="Мои заготовки" ref={box} style={{ top: props.top }}>
      <div className="recent-head">Мои заготовки</div>
      <form
        className="stash-save"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          type="text"
          value={name}
          maxLength={60}
          placeholder={props.picked.length ? 'Название, например «Промокод»' : 'Выбери слои, чтобы сохранить'}
          disabled={!props.picked.length}
          onChange={(e) => setName(e.target.value)}
          aria-label="Название заготовки"
        />
        <button className="btn sm" type="submit" disabled={!props.picked.length} title={taken ? 'Заготовка с таким именем заменится' : undefined}>
          {taken ? 'Заменить' : 'Сохранить'}
        </button>
      </form>
      {error && (
        <div className="recent-none" role="alert">
          {error}
        </div>
      )}
      {list?.length === 0 && <div className="recent-none">Здесь будут твои карточки, заставки и подписи: выбери слои и сохрани</div>}
      {list?.map((p) => (
        <div key={p.name} className="recent-item">
          <button
            className="recent-open"
            title="Вставить в место плейхеда"
            onClick={async () => {
              try {
                const ids = await insertPreset(p.name)
                props.onInserted(ids, `«${p.name}» вставлена. Вернуть — Ctrl+Z`)
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e))
              }
            }}
          >
            <span className="recent-name">{p.name}</span>
            <span className="recent-meta">{when(p.at)}</span>
          </button>
          <button
            className="recent-forget"
            title="Удалить заготовку"
            aria-label={`Удалить заготовку ${p.name}`}
            onClick={async () => {
              await window.novaPresets?.remove(p.name)
              load()
            }}
          >
            <Icon name="close" size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}
