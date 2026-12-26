// Киношная отделка всего кадра: полосы, виньетка, зерно. Стоит в свойствах документа.
import { bus } from '../core/appBus'
import { MAX_BARS, PROGRESS_COLOR, type Look } from '../core/look'

const ROWS: { key: 'bars' | 'vignette' | 'grain'; name: string; max: number; title: string }[] = [
  { key: 'bars', name: 'Полосы', max: MAX_BARS, title: 'Чёрные полосы сверху и снизу. Титры остаются поверх них' },
  { key: 'vignette', name: 'Виньетка', max: 1, title: 'Затемняет края, взгляд держится в центре' },
  {
    key: 'grain',
    name: 'Зерно',
    max: 1,
    title: 'Зерно плёнки. Для TikTok не больше 20%: площадка сжимает зерно в квадраты'
  }
]
const SWATCHES = [PROGRESS_COLOR, '#ffffff', '#ff3b5c', '#25f4ee'] // жёлтый, белый, красный и бирюзовый TikTok
// 2,39:1 в горизонтальном кадре, в вертикальном — заметная, но не съедающая картинку полоса
const barsFor = (w: number, h: number): number => (w / h > 1.5 ? +((1 - w / h / 2.39) / 2).toFixed(3) : 0.1)

export function LookPanel(props: { look?: Look; width: number; height: number }): JSX.Element {
  const look = props.look ?? {}
  const film = { bars: barsFor(props.width, props.height), vignette: 0.45, grain: 0.15 }
  const isFilm = ROWS.every((r) => Math.abs((look[r.key] ?? 0) - film[r.key]) < 0.001)
  const edit = {
    onPointerDown: () => bus.beginTransaction(),
    onPointerUp: () => bus.endTransaction(),
    onPointerCancel: () => bus.endTransaction(),
    onKeyDown: () => bus.beginTransaction(),
    onKeyUp: () => bus.endTransaction(),
    onBlur: () => bus.endTransaction()
  }
  return (
    <>
      <div className="sep">Отделка кадра</div>
      <div className="fit-row" role="group" aria-label="Отделка кадра">
        <button
          type="button"
          className="spd-chip"
          aria-pressed={!look.bars && !look.vignette && !look.grain}
          title="Кадр как есть"
          onClick={() => bus.dispatch({ type: 'doc.look', payload: { bars: 0, vignette: 0, grain: 0 } })}
        >
          Нет
        </button>
        <button
          type="button"
          className="spd-chip"
          aria-pressed={isFilm}
          title="Полосы, мягкая виньетка и лёгкое зерно сразу"
          onClick={() => bus.dispatch({ type: 'doc.look', payload: film })}
        >
          Кино
        </button>
      </div>
      {ROWS.map((r) => {
        const v = look[r.key] ?? 0
        return (
          <div className="snd-row look-row" key={r.key} title={r.title}>
            <span className="snd-name">{r.name}</span>
            <input
              className="slider"
              type="range"
              min={0}
              max={r.max}
              step={0.01}
              value={v}
              aria-label={r.name}
              style={{ ['--pct' as string]: `${(v / r.max) * 100}%` }}
              {...edit}
              onChange={(e) => bus.apply({ type: 'doc.look', payload: { [r.key]: parseFloat(e.target.value) } })}
              onDoubleClick={() => bus.dispatch({ type: 'doc.look', payload: { [r.key]: 0 } })}
            />
            <span className="snd-val">{Math.round(v * 100)}%</span>
          </div>
        )
      })}
      <div className="snd-row look-row" title="Тонкая полоса, которая заполняется по ходу ролика: зритель видит, сколько осталось, и чаще досматривает. Поверх всего, даже титров">
        <span className="snd-name">Прогресс</span>
        <div className="fit-row look-progress" role="group" aria-label="Полоса прогресса">
          {(
            [
              [undefined, 'Нет'],
              ['top', 'Сверху'],
              ['bottom', 'Снизу']
            ] as const
          ).map(([pos, name]) => (
            <button
              key={name}
              type="button"
              className="spd-chip"
              aria-pressed={look.progress === pos}
              onClick={() => bus.dispatch({ type: 'doc.look', payload: { progress: pos } })}
            >
              {name}
            </button>
          ))}

        </div>
      </div>
      {look.progress && (
        <div className="snd-row look-row">
          <span className="snd-name">Цвет полосы</span>
          <div className="fit-row look-progress" role="group" aria-label="Цвет полосы прогресса">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className="look-swatch"
                style={{ background: c }}
                aria-label={`Цвет полосы ${c}`}
                aria-pressed={(look.progressColor ?? PROGRESS_COLOR) === c}
                  onClick={() => bus.dispatch({ type: 'doc.look', payload: { progressColor: c } })}
              />
            ))}
          </div>
        </div>
      )}
    </>
  )
}
