// Инструменты слева: группы с подписями. Щелчок по группе открывает список, где у каждого пункта есть имя и пояснение.
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

type IconName = React.ComponentProps<typeof Icon>['name']
export interface ToolItem {
  icon: IconName
  name: string
  hint: string
  kind?: string // вид материала: красит значок цветом дорожки
  onPick: (at: number) => void // at — высота, на которой открыть свою панель, если она есть
}
export interface ToolGroup {
  id: string
  icon: IconName
  name: string
  items?: ToolItem[]
  onToggle?: (at: number) => void // группа без списка: открывает панель
  on?: boolean
  busy?: string
  className?: string
}

export function ToolRail({ groups }: { groups: (ToolGroup | null)[] }): JSX.Element {
  const [open, setOpen] = useState<{ id: string; top: number; left: number } | null>(null)
  const rail = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const from = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const m = menu.current
    if (m) {
      // список не должен уходить за нижний край окна
      const over = m.getBoundingClientRect().bottom - (window.innerHeight - 8)
      if (over > 0) m.style.top = `${Math.max(8, open.top - over)}px`
      m.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    }
    const down = (e: MouseEvent): void => {
      if (!menu.current?.contains(e.target as Node) && !rail.current?.contains(e.target as Node)) setOpen(null)
    }
    window.addEventListener('mousedown', down, true)
    return () => window.removeEventListener('mousedown', down, true)
  }, [open])

  const onKey = (e: React.KeyboardEvent): void => {
    e.stopPropagation() // стрелки и Esc в списке не должны двигать слой или плейхед
    if (e.key === 'Escape') {
      setOpen(null)
      from.current?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
      const i = all.indexOf(document.activeElement as HTMLButtonElement)
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
    }
  }
  const group = open && groups.find((g) => g?.id === open.id)

  return (
    <>
      <nav className="tools" ref={rail} aria-label="Инструменты">
        {groups.map((g, i) =>
          !g ? (
            <span key={i} className="tool-sep" />
          ) : (
            <button
              key={g.id}
              type="button"
              className={`tool ${g.className ?? ''} ${g.on ? 'active' : ''} ${g.busy ? 'working' : ''}`}
              title={g.busy}
              aria-pressed={g.items ? undefined : !!g.on}
              aria-haspopup={g.items ? 'menu' : undefined}
              aria-expanded={g.items ? open?.id === g.id : undefined}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                from.current = e.currentTarget
                if (g.items) return setOpen(open?.id === g.id ? null : { id: g.id, top: r.top - 6, left: r.right + 12 })
                setOpen(null)
                g.onToggle?.(r.top)
              }}
            >
              <Icon name={g.icon} size={18} />
              {g.name}
            </button>
          )
        )}
      </nav>
      {open && group?.items && (
        <div key={open.id} className="tool-menu" ref={menu} role="menu" aria-label={group.name} style={{ top: open.top, left: open.left }} onKeyDown={onKey}>
          {group.items.map((it) => (
            <button
              key={it.name}
              type="button"
              role="menuitem"
              className={`tool-item ${it.kind ? `k-${it.kind}` : ''}`}
              onClick={() => {
                setOpen(null)
                it.onPick(open.top)
              }}
            >
              <span className="ti-ic">
                <Icon name={it.icon} size={18} />
              </span>
              <b>{it.name}</b>
              <small>{it.hint}</small>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
