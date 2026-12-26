// Недавние проекты: стрелка рядом с «Открыть» и список на пустом холсте.
// Файлы, которых больше нет на месте, видны серыми — их можно убрать из списка.
import { useEffect, useMemo, useRef, useState } from 'react'
import { baseName } from '../../../shared/media'
import { clearRecent, forgetRecent, useRecent, type RecentProject } from '../core/session'
import { Icon } from './Icon'

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']

export function when(at: number): string {
  const d = new Date(at)
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(new Date()) - day(d)) / 86_400_000)
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  if (days === 0) return `сегодня ${hm}`
  if (days === 1) return `вчера ${hm}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

const title = (p: string): string => baseName(p).replace(/\.nova$/i, '')
// Папка коротко: две последние части пути
function folder(p: string): string {
  const parts = p.split(/[\\/]/).slice(0, -1)
  return parts.length > 2 ? `…\\${parts.slice(-2).join('\\')}` : parts.join('\\')
}

function useExists(list: RecentProject[], live: boolean): Map<string, boolean> {
  return useMemo(() => {
    const files = window.novaFiles
    const out = new Map<string, boolean>()
    if (!files || !live) return out
    const ok = files.exists(list.map((r) => r.path))
    list.forEach((r, i) => out.set(r.path, ok[i]))
    return out
  }, [list, live])
}

function Item(props: { r: RecentProject; gone: boolean; onOpen: (path: string) => void }): JSX.Element {
  const { r, gone } = props
  return (
    <div className={`recent-item ${gone ? 'gone' : ''}`}>
      <button
        className="recent-open"
        disabled={gone}
        title={gone ? `Файла больше нет: ${r.path}` : r.path}
        onClick={() => props.onOpen(r.path)}
      >
        <span className="recent-name">{title(r.path)}</span>
        <span className="recent-meta">{gone ? 'файла нет на месте' : `${when(r.at)} · ${folder(r.path)}`}</span>
      </button>
      <button className="recent-forget" title="Убрать из списка (файл не удаляется)" aria-label="Убрать из списка" onClick={() => forgetRecent(r.path)}>
        <Icon name="close" size={11} />
      </button>
    </div>
  )
}

// Стрелка у «Открыть»: всплывающий список
export function RecentButton(props: { onOpen: (path: string) => void }): JSX.Element {
  const list = useRecent()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const exists = useExists(list, open)
  useEffect(() => {
    if (!open) return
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
  }, [open])
  return (
    <div className="recent-wrap" ref={box}>
      <button
        className={`btn recent-toggle ${open ? 'on' : ''}`}
        title="Недавние проекты"
        aria-label="Недавние проекты"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="down" size={11} />
      </button>
      {open && (
        <div className="recent-pop" role="menu">
          <div className="recent-head">Недавние проекты</div>
          {list.length === 0 && <div className="recent-none">Здесь появятся проекты, которые ты открывал или сохранял</div>}
          {list.map((r) => (
            <Item
              key={r.path}
              r={r}
              gone={exists.get(r.path) === false}
              onOpen={(p) => {
                setOpen(false)
                props.onOpen(p)
              }}
            />
          ))}
          {list.length > 0 && (
            <button className="recent-clear" onClick={clearRecent}>
              Очистить список
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// На пустом холсте: последние проекты, что ещё на месте
export function RecentList(props: { onOpen: (path: string) => void }): JSX.Element | null {
  const list = useRecent()
  const exists = useExists(list, true)
  const shown = list.filter((r) => exists.get(r.path) !== false).slice(0, 5)
  if (!shown.length) return null
  return (
    <div className="recent-list">
      <div className="recent-head">Недавние</div>
      {shown.map((r) => (
        <Item key={r.path} r={r} gone={false} onOpen={props.onOpen} />
      ))}
    </div>
  )
}
