// Окошко эмодзи у левой панели: щелчок ставит смайл в кадр с выскоком в место плейхеда
import { useEffect, useRef } from 'react'
import { EMOJI } from '../core/emoji'

export function EmojiPanel(props: { top: number; onPick: (e: string) => void; onClose: () => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.emoji-toggle')) props.onClose()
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
  return (
    <div className="recent-pop emoji-pop" role="dialog" aria-label="Эмодзи" ref={box} style={{ top: props.top }}>
      <div className="recent-head">Эмодзи-реакции</div>
      <div className="emoji-grid">
        {EMOJI.map((e) => (
          <button key={e} type="button" className="emoji-btn" onClick={() => props.onPick(e)} aria-label={`Поставить ${e}`}>
            {e}
          </button>
        ))}
      </div>
      <div className="emoji-hint">Встанет в место плейхеда на 2 секунды с выскоком. Двигай и растягивай как обычный слой.</div>
    </div>
  )
}
