// Инспектор текстового слоя: сам текст, стиль титра, шрифт, появление и пометка под словами.
import { bus } from '../core/appBus'
import type { Layer, TextIn } from '../core/document'
import { DEFAULT_FONT, FONT_FAMILIES } from '../core/fonts'
import { TITLES } from '../core/titles'
import { Icon } from './Icon'
import { StagePicker, TitlePicker } from './TitlePicker'

const APPEAR: { id: TextIn | undefined; name: string; title: string }[] = [
  { id: undefined, name: 'Сразу', title: 'Без анимации' },
  { id: 'letters', name: 'Буквы', title: 'Буквы по очереди поднимаются снизу' },
  { id: 'words', name: 'Слова', title: 'Слова по очереди поднимаются снизу' },
  { id: 'type', name: 'Печать', title: 'Печатается по букве, с курсором' },
  { id: 'pop', name: 'Прыжок', title: 'Выскакивает чуть крупнее и возвращается' },
  { id: 'blur', name: 'Размытие', title: 'Проявляется из размытия' }
]
const MARKS: { id: Layer['mark']; name: string; color: string }[] = [
  { id: undefined, name: 'Нет', color: '' },
  { id: 'line', name: 'Черта', color: '#ff8a3d' },
  { id: 'marker', name: 'Маркер', color: '#ffe14d' }
]
const ALIGN = { left: 'по левому краю', center: 'по центру', right: 'по правому краю' } as const

export function TextPanel(props: { layer: Layer; frameWidth: number; onPreview: () => void }): JSX.Element {
  const l = props.layer
  const edit = (payload: Partial<Layer>): void =>
    bus.dispatch({ type: 'layer.text', payload: { ...payload, id: l.id } })
  // ширину показываем долей кадра: так понятнее, чем пиксели слоя
  const frame = props.frameWidth / l.scale
  const share = l.wrap ? Math.min(1, l.wrap / frame) : 0
  const number = (label: string, key: 'fontSize' | 'strokeWidth', value: number, min: number, step: number): JSX.Element => (
    <label className="field">
      <span className="field-wide">{label}</span>
      <input
        type="number"
        min={min}
        step={step}
        value={value}
        onChange={(e) => {
          const v = parseFloat(e.target.value)
          if (!Number.isNaN(v)) edit({ [key]: v })
        }}
      />
    </label>
  )
  const color = (label: string, key: 'color' | 'accent' | 'strokeColor' | 'markColor', value: string): JSX.Element => (
    <label className="field">
      <span className="field-wide">{label}</span>
      <input type="color" value={value} onChange={(e) => edit({ [key]: e.target.value })} />
    </label>
  )
  const look = l.title && TITLES[l.title.style]
  return (
    <div className="text-edit">
      <textarea
        className="text-area"
        value={l.text ?? ''}
        rows={2}
        placeholder="Текст слоя"
        onChange={(e) => edit({ text: e.target.value })}
      />
      <TitlePicker layer={l} onPreview={props.onPreview} />
      <div className="fit-row count-row" role="group" aria-label="Бегущее число">
        <button
          type="button"
          className="spd-chip"
          aria-pressed={!!l.count}
          title="Число в тексте бежит от «с» до «до», как счётчик денег. Знак # в тексте — место числа"
          onClick={() => {
            if (l.count) return edit({ count: undefined })
            const n = Number((l.text ?? '').replace(/[^\d]/g, '')) || 100
            edit({ count: { from: 0, to: n, dur: 1.2 }, ...((l.text ?? '').includes('#') ? {} : { text: (l.text ?? '').match(/\d/) ? (l.text ?? '').replace(/[\d\s\u00a0]*\d/, '#') : '#' }) })
            props.onPreview()
          }}
        >
          Счётчик
        </button>
        {l.count && (
          <>
            {(['from', 'to', 'dur'] as const).map((k) => (
              <label key={k} className="field count-field">
                <span>{k === 'from' ? 'с' : k === 'to' ? 'до' : 'сек'}</span>
                <input
                  type="number"
                  step={k === 'dur' ? 0.1 : 1}
                  min={k === 'dur' ? 0.1 : undefined}
                  value={k === 'dur' ? (l.count!.dur ?? 1.2) : l.count![k]}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value)
                    if (!Number.isNaN(v)) edit({ count: { ...l.count!, [k]: k === 'dur' ? Math.max(0.1, v) : v } })
                  }}
                />
              </label>
            ))}
          </>
        )}
      </div>

      {look && <StagePicker layer={l} onPreview={props.onPreview} />}
      {!look && (
        <div className="fit-row" role="group" aria-label="Длинный текст">
          <button
            type="button"
            className="spd-chip"
            aria-pressed={!l.wrap}
            title="Не переносить: новая строка только там, где нажат Enter"
            onClick={() => edit({ wrap: undefined })}
          >
            В строку
          </button>
          <button
            type="button"
            className="spd-chip"
            aria-pressed={!!l.wrap}
            title="Длинный текст сам переносится по словам. Ширину можно тянуть за боковые ручки на холсте"
            onClick={() => !l.wrap && edit({ wrap: Math.round(frame * 0.9) })}
          >
            С переносом
          </button>
        </div>
      )}
      {!!l.wrap && (
        <div className="snd-row look-row" title="Какую часть ширины кадра занимает строка">
          <span className="snd-name">Ширина</span>
          <input
            className="slider"
            type="range"
            min={0.15}
            max={1}
            step={0.01}
            value={share}
            aria-label="Ширина строки"
            style={{ ['--pct' as string]: `${((share - 0.15) / 0.85) * 100}%` }}
            onPointerDown={() => bus.beginTransaction()}
            onPointerUp={() => bus.endTransaction()}
            onPointerCancel={() => bus.endTransaction()}
            onKeyDown={() => bus.beginTransaction()}
            onKeyUp={() => bus.endTransaction()}
            onBlur={() => bus.endTransaction()}
            onChange={(e) =>
              bus.apply({ type: 'layer.text', payload: { id: l.id, wrap: Math.round(frame * parseFloat(e.target.value)) } })
            }
          />
          <span className="snd-val">{Math.round(share * 100)}%</span>
        </div>
      )}
      {!look?.stack && number('Кегль', 'fontSize', l.fontSize ?? 48, 4, 2)}
      {color('Цвет', 'color', l.color ?? '#ffffff')}
      {look && color('Главное слово', 'accent', l.accent ?? look.accent)}
      {!look && (
        <label className="field">
          <span className="field-wide">Шрифт</span>
          <select
            className="field-select"
            value={l.fontFamily ?? DEFAULT_FONT}
            onChange={(e) => edit({ fontFamily: e.target.value })}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="align-row">
        {!look && (
          <>
          <button
            type="button"
            className={`align-btn ${l.fontWeight === 'bold' ? 'active' : ''}`}
            title="Жирный"
            aria-pressed={l.fontWeight === 'bold'}
            style={{ fontWeight: 'bold' }}
            onClick={() => edit({ fontWeight: l.fontWeight === 'bold' ? 'normal' : 'bold' })}
          >
            Ж
          </button>
          <button
            type="button"
            className={`align-btn ${l.fontStyle === 'italic' ? 'active' : ''}`}
            title="Курсив"
            aria-pressed={l.fontStyle === 'italic'}
            style={{ fontStyle: 'italic' }}
            onClick={() => edit({ fontStyle: l.fontStyle === 'italic' ? 'normal' : 'italic' })}
          >
            К
          </button>
          <span className="align-gap" />
          </>
        )}
        {(['left', 'center', 'right'] as const).map((a) => (
          <button
            key={a}
            type="button"
            className={`align-btn ${(l.align ?? 'center') === a ? 'active' : ''}`}
            title={`Строки ${ALIGN[a]}`}
            aria-pressed={(l.align ?? 'center') === a}
            onClick={() => edit({ align: a })}
          >
            <Icon name={`text-${a}`} size={15} />
          </button>
        ))}
      </div>
      {!look && (
        <>
        {number('Обводка', 'strokeWidth', l.strokeWidth ?? 0, 0, 1)}
        {(l.strokeWidth ?? 0) > 0 && color('Цвет обводки', 'strokeColor', l.strokeColor ?? '#000000')}

        <div className="sep">Появление</div>
        <div className="chip-grid" role="group" aria-label="Как появляется текст">
          {APPEAR.map((a) => (
            <button
              key={a.name}
              type="button"
              className="spd-chip"
              title={a.title}
              aria-pressed={l.textIn === a.id}
              onClick={() => {
                edit({ textIn: a.id })
                if (a.id) props.onPreview()
              }}
            >
              {a.name}
            </button>
          ))}
        </div>
        <div className="sep">Выделить слова</div>
        <div className="chip-grid" role="group" aria-label="Пометка под словами">
          {MARKS.map((m) => (
            <button
              key={m.name}
              type="button"
              className="spd-chip"
              aria-pressed={l.mark === m.id}
              onClick={() => {
                edit({ mark: m.id, markColor: m.color || l.markColor })
                if (m.id) props.onPreview()
              }}
            >
              {m.name}
            </button>
          ))}
        </div>
        {l.mark && color(l.mark === 'line' ? 'Цвет черты' : 'Цвет маркера', 'markColor', l.markColor ?? '#ff8a3d')}
        </>
      )}
    </div>
  )
}
