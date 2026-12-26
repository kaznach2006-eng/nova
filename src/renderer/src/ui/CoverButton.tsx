// «Обложка» в шапке: три строки — и кадр под плейхедом становится обложкой в отдельной сцене
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { makeCover } from '../core/cover'

export function CoverButton(props: { onDone: (text: string) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState('')
  const [title, setTitle] = useState('')
  const [accent, setAccent] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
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
  const make = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await makeCover({ title, accent, sub })
      setOpen(false)
      props.onDone('Обложка готова в сцене «Обложка»: поправь текст и жми PNG. Ролик — в прежней сцене')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  return (
    <div className="recent-wrap" ref={box}>
      <button className={`btn with-icon ${open ? 'on' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} title="Обложка из кадра под плейхедом">
        <Icon name="image" size={14} /> <span className="lbl">Обложка</span>
      </button>
      {open && (
        <form
          className="recent-pop cover-pop"
          onSubmit={(e) => {
            e.preventDefault()
            void make()
          }}
        >
          <div className="recent-head">Обложка из кадра под плейхедом</div>
          <label>
            Мелко сверху
            <input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="История червей · часть 2" maxLength={60} />
          </label>
          <label>
            Заголовок, белым
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Парад" maxLength={40} autoFocus />
          </label>
          <label>
            Вторая строка, жёлтым
            <input value={accent} onChange={(e) => setAccent(e.target.value)} placeholder="Червей" maxLength={40} />
          </label>
          {error && (
            <div className="recent-none" role="alert">
              {error}
            </div>
          )}
          <button className="btn primary" type="submit" disabled={busy || !title.trim()}>
            {busy ? 'Делаю…' : 'Сделать обложку'}
          </button>
        </form>
      )}
    </div>
  )
}
