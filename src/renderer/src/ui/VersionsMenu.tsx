// «Версии» рядом с именем проекта: копии, которые Nova откладывает при каждом сохранении (последние 30)
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { when } from './RecentMenu'

interface Version {
  file: string
  at: number
  size: number
}

const kb = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} КБ` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`)
const stamp = (at: number): string => {
  const d = new Date(at)
  const w = when(at)
  return /сегодня|вчера/.test(w) ? w : `${w}, ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function VersionsButton(props: { path: string; onOpen: (file: string, at: number) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Version[] | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    setList(null)
    void window.novaFiles?.versions(props.path).then(setList)
    const down = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [open, props.path])
  return (
    <div className="recent-wrap" ref={box}>
      <button
        className={`btn icon-btn versions-toggle ${open ? 'on' : ''}`}
        title="Версии проекта: Nova откладывает копию при каждом сохранении"
        aria-label="Версии проекта"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="history" size={14} />
      </button>
      {open && (
        <div className="recent-pop" role="menu">
          <div className="recent-head">Версии проекта</div>
          {list === null && <div className="recent-none">Ищу…</div>}
          {list?.length === 0 && <div className="recent-none">Версии появятся после сохранений: Nova хранит последние 30</div>}
          {list?.map((v, i) => (
            <div key={v.file} className="recent-item">
              <button
                className="recent-open"
                role="menuitem"
                title={i === 0 ? 'Последнее сохранение' : 'Открыть эту версию вместо текущей (Ctrl+Z вернёт)'}
                onClick={() => {
                  setOpen(false)
                  props.onOpen(v.file, v.at)
                }}
              >
                <span className="recent-name">{stamp(v.at)}</span>
                <span className="recent-meta">{i === 0 ? 'последнее сохранение' : kb(v.size)}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
