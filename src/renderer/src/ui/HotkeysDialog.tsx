// Окно «Горячие клавиши» (F1): всё, что работает с клавиатуры, в одном месте
import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { SystemCheck } from './SystemCheck'

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Просмотр',
    keys: [
      ['Пробел', 'играть / пауза'],
      ['J / K / L', 'назад / стоп / вперёд; ещё раз J или L — быстрее (2×, 4×)'],
      ['← →', 'на кадр назад / вперёд (когда ничего не выбрано)'],
      ['Shift + ← →', 'на секунду назад / вперёд'],
      [', .', 'на кадр назад / вперёд'],
      ['Home / End', 'в начало / в конец']
    ]
  },
  {
    title: 'Монтаж',
    keys: [
      ['S или Ctrl + B', 'разрезать под плейхедом'],
      ['Q', 'срезать начало клипа до плейхеда'],
      ['W', 'срезать конец клипа от плейхеда'],
      ['Delete', 'удалить выбранное'],
      ['Ctrl + C / X / V', 'копировать / вырезать / вставить в место плейхеда'],
      ['Ctrl + D', 'дублировать слой']
    ]
  },
  {
    title: 'Несколько слоёв',
    keys: [
      ['Ctrl + щелчок', 'добавить слой к выбранным (в списке слоёв)'],
      ['Shift + щелчок', 'все слои до этого (в списке) / добавить слой (на холсте)'],
      ['Ctrl + A', 'выбрать все слои поверх видео'],
      ['Ctrl + G', 'связать выбранные: двигать одной связкой'],
      ['Ctrl + Shift + G', 'развязать выбранную связку'],
      ['Esc', 'снять выбор']
    ]
  },
  {
    title: 'Слой на холсте',
    keys: [
      ['← ↑ → ↓', 'сдвинуть на 1 px'],
      ['Shift + стрелки', 'сдвинуть на 10 px']
    ]
  },
  {
    title: 'Лента времени',
    keys: [
      ['+ / −', 'крупнее / мельче'],
      ['Shift + Z', 'весь ролик целиком'],
      ['Ctrl + колесо', 'масштаб под курсором'],
      ['M', 'метка на плейхеде (на метке — подпись и цвет)'],
      ['Shift + M', 'к следующей метке'],
      ['Ctrl + Shift + M', 'к предыдущей метке'],
      ['Alt', 'держать при перетаскивании: без прилипания']
    ]
  },
  {
    title: 'Проект',
    keys: [
      ['Ctrl + Z', 'отменить'],
      ['Ctrl + Shift + Z', 'повторить'],
      ['Ctrl + S', 'сохранить'],
      ['Ctrl + Shift + S', 'сохранить как'],
      ['Ctrl + O', 'открыть'],
      ['F1', 'это окно']
    ]
  }
]

export function HotkeysDialog(props: { onClose: () => void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<'keys' | 'system'>('keys')
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className="exp keys-dlg"
      aria-labelledby="keys-title"
      onCancel={(e) => {
        e.preventDefault()
        props.onClose()
      }}
      onClick={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <header className="exp-head">
        <h2 id="keys-title">Справка</h2>
        <div className="keys-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'keys'} onClick={() => setTab('keys')}>
            Горячие клавиши
          </button>
          <button role="tab" aria-selected={tab === 'system'} onClick={() => setTab('system')}>
            Что установлено
          </button>
        </div>
        <button className="exp-close" onClick={props.onClose} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>
      {tab === 'system' ? (
        <SystemCheck />
      ) : (
        <>
      <div className="keys-grid">
        {GROUPS.map((g) => (
          <section key={g.title} className="keys-group">
            <h3>{g.title}</h3>
            <dl>
              {g.keys.map(([k, what]) => (
                <div key={k} className="keys-row">
                  <dt>
                    {k.split(/( \+ | \/ | или )/).map((part, i) =>
                      / \+ | \/ | или /.test(part) ? (
                        <span key={i} className="keys-sep">
                          {part}
                        </span>
                      ) : (
                        <kbd key={i}>{part}</kbd>
                      )
                    )}
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="exp-note keys-note">Буквы работают в любой раскладке. Пока набираешь текст в поле, клавиши монтажа не срабатывают.</p>
        </>
      )}
    </dialog>
  )
}
