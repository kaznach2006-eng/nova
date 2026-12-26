// «История действий»: последние шаги по порядку, щелчок возвращает проект к любому из них.
// Отменённые шаги видны серыми ниже текущего — их можно вернуть, пока не сделано новое действие.
import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/appBus'
import { Icon } from './Icon'

export function HistoryButton(): JSX.Element {
  const [open, setOpen] = useState(false)
  const [, tick] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = bus.subscribe(() => tick((n) => n + 1))
    const down = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      off()
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const h = bus.history()
  // текущий шаг — в поле зрения
  useEffect(() => {
    if (open) list.current?.querySelector('.hist-item.now')?.scrollIntoView({ block: 'nearest' })
  }, [open, h.past.length, h.future.length])
  const whole = h.depth === h.past.length // видна вся история, с самого начала
  const go = (steps: number): void => void bus.jump(steps)
  return (
    <div className="recent-wrap" ref={box}>
      <button
        className={`btn icon-btn ${open ? 'on' : ''}`}
        title="История действий: вернуться к любому шагу"
        aria-label="История действий"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="history" size={15} />
      </button>
      {open && (
        <div className="recent-pop hist-pop" role="menu" ref={list}>
          <div className="recent-head">История действий</div>
          <button className={`hist-item start ${h.past.length === 0 ? 'now' : ''}`} disabled={!h.past.length} onClick={() => go(h.past.length)}>
            {whole ? 'Начало' : `…ещё ${h.depth - h.past.length} шагов раньше`}
          </button>
          {h.past.map((name, i) => {
            const back = h.past.length - 1 - i // сколько отменить, чтобы встать сюда
            return (
              <button key={`p${i}`} className={`hist-item ${back === 0 ? 'now' : ''}`} onClick={() => go(back)} title={back ? `Отменить ${back} ${steps(back)}` : 'Текущее состояние'}>
                {name}
              </button>
            )
          })}
          {h.future.map((name, i) => (
            <button key={`f${i}`} className="hist-item undone" onClick={() => go(-(i + 1))} title={`Вернуть ${i + 1} ${steps(i + 1)}`}>
              {name}
            </button>
          ))}
          {!h.past.length && !h.future.length && <div className="recent-none">Здесь появятся твои действия: щёлкни любое, чтобы вернуться к нему</div>}
        </div>
      )}
    </div>
  )
}

function steps(n: number): string {
  const d = n % 10
  const dd = n % 100
  if (d === 1 && dd !== 11) return 'шаг'
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'шага'
  return 'шагов'
}
