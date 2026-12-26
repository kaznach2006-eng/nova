// «Фон» у видео и «За персонажем» у слоёв поверх него: объект выбирают на холсте, нейросеть вырезает его из записи.
import { useEffect } from 'react'
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { canCut, cutCost, cutSpan, targetOf } from '../core/cutout'
import { frontHosts, sourceAt } from '../core/front'
import { closeCut, moveCut, openCut, runCut, undoPoint, useCutPick } from '../core/cutPick'
import { layerOut } from '../core/scenes'
import { PLAIN, type SubjectLook, type SubjectMove } from '../core/subject'

const about = (sec: number): string => (sec < 90 ? `~${Math.max(10, Math.round(sec / 10) * 10)} с` : `~${Math.round(sec / 60)} мин`)

export function CutoutPanel(props: { layer: Layer; time: number }): JSX.Element | null {
  const l = props.layer
  const pick = useCutPick()
  const mine = pick?.target.id === l.id ? pick : null
  const choosing = !!mine && mine.part === null
  const doc = bus.getDocument()
  useEffect(() => moveCut(props.time), [props.time])
  useEffect(() => {
    // выбрали другой слой, пока не начали вырезать, — выбор объекта закрывается
    if (pick && pick.part === null && pick.target.id !== l.id) closeCut()
  }, [l.id])
  useEffect(() => {
    if (!choosing) return
    const onKey = (e: KeyboardEvent): void => {
      const act = e.code === 'Escape' ? closeCut : e.code === 'Enter' ? () => void runCut() : e.code === 'KeyZ' && e.ctrlKey ? undoPoint : null
      if (!act) return
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [choosing])

  if (!window.novaCutout?.ready()) return null
  const video = canCut(l)
  const target = targetOf(doc, l, props.time)
  const busyElsewhere = !!pick && pick.part !== null && !mine

  // хватает ли вырезанного отрезка на всё время слоя
  let short = false
  if (l.front) {
    const host = frontHosts(doc.layers, l).find((h) => (h.inPoint ?? 0) < layerOut(l, doc.duration) && layerOut(h, doc.duration) > (l.inPoint ?? 0))
    if (host) {
      const [a, b] = cutSpan(doc, { id: l.id, host: host.id, at: 0 })
      short = sourceAt(host, a) < l.front.from - 0.05 || sourceAt(host, b) > l.front.from + l.front.length + 0.05
    } else short = true
  }

  const head = <div className="sep">{video ? 'Персонаж и фон' : 'За персонажем'}</div>
  if (mine && mine.part !== null)
    return (
      <>
        {head}
        <div className="cut-run" role="status">
          <span className="cut-bar">
            <i style={{ transform: `scaleX(${mine.part})` }} />
          </span>
          <span className="cut-num">{Math.round(mine.part * 100)}%</span>
        </div>
        <div className="hint">Вырезаю покадрово{mine.left !== undefined && `, осталось ${about(mine.left)}`}. Можно монтировать дальше</div>
        <div className="fit-row">
          <button type="button" className="spd-chip" onClick={() => window.novaCutout?.cancel()}>
            Отменить
          </button>
        </div>
      </>
    )
  if (mine)
    return (
      <>
        {head}
        <div className="hint" role="status">
          {mine.error ||
            (mine.busy
              ? mine.mask
                ? 'Уточняю контур…'
                : 'Ищу персонажа в кадре…'
              : mine.mask
                ? 'Останется светлое. Щелчок по холсту добавит предмет, с Alt уберёт'
                : 'Человека в кадре не видно: щёлкни по объекту на холсте')}
        </div>
        <div className="fit-row">
          <button type="button" className="btn primary cut-go" disabled={!mine.mask || mine.busy} onClick={() => void runCut()}>
            Вырезать <span className="cut-time">{about(cutCost(doc, mine.target))}</span>
          </button>
          <button type="button" className="btn" onClick={closeCut}>
            Отмена
          </button>
        </div>
      </>
    )

  const start = (): void => {
    if (target) openCut(target)
  }
  const why = busyElsewhere ? 'Сейчас вырезается другой объект' : target ? undefined : video ? 'Поставь бегунок туда, где персонажа хорошо видно' : 'Под слоем сейчас нет видео: поставь бегунок туда, где виден персонаж'
  if (video) return <SubjectControls layer={l} head={head} why={why} onCut={(want) => target && openCut({ ...target, want })} />
  if (l.front)
    return (
      <>
        {head}
        <div className="hint">{!frontHosts(bus.getDocument().layers, l).length ? 'Под слоем нет записи, из которой вырезан персонаж: клип убрали, заменили или пустили назад. Вырежи заново' : short ? 'Слой стал длиннее вырезанного: в конце или начале он окажется поверх. Вырежи заново' : 'Стоит за спиной персонажа'}</div>
        <div className="fit-row">
          <button type="button" className="spd-chip" disabled={!!why} title={why} onClick={start}>
            Вырезать заново
          </button>
          <button type="button" className="spd-chip" onClick={() => bus.dispatch({ type: 'layer.front', payload: { id: l.id } })}>
            Поверх всего
          </button>
        </div>
      </>
    )
  return (
    <>
      {head}
      {why && <div className="hint">{why}</div>}
      <div className="fit-row">
        <button
          type="button"
          className="spd-chip"
          disabled={!!why}
          onClick={start}
          title="Персонаж из записи встанет перед этим слоем"
        >
          Поставить за персонажа
        </button>
      </div>
    </>
  )
}

const LOOKS: { name: string; title: string; look: SubjectLook }[] = [
  { name: 'Портрет', title: 'Фон не в фокусе, как у камеры с большим объективом', look: { gone: false, blur: 0.45, dim: 0, gray: 0 } },
  { name: 'Акцент', title: 'Фон темнее и чуть размыт: взгляд сразу на персонаже', look: { gone: false, blur: 0.2, dim: 0.5, gray: 0 } },
  { name: 'Ч/б фон', title: 'Цветным остаётся только персонаж', look: { gone: false, blur: 0, dim: 0.15, gray: 1 } },
  { name: 'Без фона', title: 'Под персонажем видны нижние слои', look: { gone: true, blur: 0, dim: 0, gray: 0, fit: 0.7 } }
]
const FLY: { id?: SubjectMove; name: string; title: string }[] = [
  { name: 'Нет', title: 'Камера стоит' },
  { id: 'in', name: 'Наезд', title: 'Камера едет к персонажу: он растёт быстрее фона' },
  { id: 'out', name: 'Отъезд', title: 'Камера отъезжает от персонажа' },
  { id: 'left', name: 'Влево', title: 'Камера проезжает мимо персонажа влево' },
  { id: 'right', name: 'Вправо', title: 'Камера проезжает мимо персонажа вправо' }
]
// Сбоку открывается то, что персонаж закрывал: в записи этого места нет, и мягкий фон его прячет
const SIDE_BLUR = 0.25
const ROWS: { key: 'blur' | 'dim' | 'gray'; name: string }[] = [
  { key: 'blur', name: 'Размытие' },
  { key: 'dim', name: 'Темнота' },
  { key: 'gray', name: 'Без цвета' }
]

function SubjectControls(props: { layer: Layer; head: JSX.Element; why?: string; onCut: (want: SubjectLook) => void }): JSX.Element {
  const { layer: l, why } = props
  const s = l.subject?.file === l.src ? l.subject : undefined
  // клип пустили назад (или вперёд): персонаж вырезан из другого файла и к этим кадрам не подходит
  const lost = !s && l.subject
  const now = { ...PLAIN, ...s }
  const set = (look: SubjectLook): void => {
    if (s) bus.dispatch({ type: 'layer.subject', payload: { id: l.id, look } })
    else props.onCut(look)
  }
  // ползунок: много мелких шагов внутри одной отмены
  const drag = (look: SubjectLook): void => bus.apply({ type: 'layer.subject', payload: { id: l.id, look } })
  const same = (look: SubjectLook): boolean => !!s && !!now.gone === !!look.gone && ROWS.every((r) => Math.abs(now[r.key] - (look[r.key] ?? 0)) < 0.005)
  const plain: SubjectLook = { gone: false, blur: 0, dim: 0, gray: 0 }
  const out = layerOut(l, bus.getDocument().duration)
  const short = !!s && (sourceAt(l, l.inPoint ?? 0) < s.from - 0.05 || sourceAt(l, out) > s.from + s.length + 0.05)
  const off = !s && !!why
  const edit = {
    onPointerDown: () => bus.beginTransaction(),
    onPointerUp: () => bus.endTransaction(),
    onPointerCancel: () => bus.endTransaction(),
    onKeyDown: () => bus.beginTransaction(),
    onKeyUp: () => bus.endTransaction(),
    onBlur: () => bus.endTransaction()
  }
  const row = (name: string, v: number, change: (v: number) => void, title?: string): JSX.Element => (
    <div className="snd-row look-row" key={name} title={title}>
      <span className="snd-name">{name}</span>
      <input
        className="slider"
        type="range"
        min={0}
        max={100}
        value={Math.round(v * 100)}
        aria-label={name}
        style={{ '--pct': `${v * 100}%` } as React.CSSProperties}
        {...edit}
        onChange={(e) => change(+e.target.value / 100)}
      />
      <span className="snd-val">{Math.round(v * 100)}%</span>
    </div>
  )
  return (
    <>
      {props.head}
      {lost && (
        <>
          <div className="hint">Ход клипа поменялся, поэтому фон снова обычный. Персонажа нужно вырезать ещё раз</div>
          <div className="fit-row">
            <button
              type="button"
              className="spd-chip"
              disabled={!!why}
              title={why}
              onClick={() => props.onCut({ gone: lost.gone, blur: lost.blur, dim: lost.dim, gray: lost.gray, fit: lost.fit, light: lost.light, move: lost.move, power: lost.power })}
            >
              Вырезать и вернуть фон
            </button>
          </div>
        </>
      )}
      {off ? <div className="hint">{why}</div> : !s && !lost && <div className="hint">Nova один раз вырежет персонажа, дальше фон меняется сразу</div>}
      {short && <div className="hint">Клип стал длиннее вырезанного: по краям фон обычный. Вырежи заново</div>}
      <div className="chip-grid cut-looks" role="group" aria-label="Фон за персонажем">
        <button type="button" className="spd-chip" disabled={!s} aria-pressed={!s || same(plain)} title="Фон как снят" onClick={() => set(plain)}>
          Как есть
        </button>
        {LOOKS.map((k) => (
          <button key={k.name} type="button" className="spd-chip" disabled={off} aria-pressed={same(k.look)} title={k.title} onClick={() => set(k.look)}>
            {k.name}
          </button>
        ))}
        {s && (
          <button type="button" className="spd-chip" disabled={!!why} title={why ?? 'Выбрать персонажа ещё раз'} onClick={() => props.onCut({ gone: s.gone, blur: s.blur, dim: s.dim, gray: s.gray, fit: s.fit, light: s.light, move: s.move, power: s.power })}>
            Заново…
          </button>
        )}
      </div>
      {s && !s.gone && ROWS.map((r) => row(r.name, now[r.key], (v) => drag({ [r.key]: v })))}
      {s?.gone && row('Под сцену', now.fit, (v) => drag({ fit: v }), 'Персонаж берёт цвет и свет нижнего слоя и отбрасывает тень')}
      {s && row('Свет', now.light, (v) => drag({ light: v }), 'Светлее становится только персонаж')}
      <div className="sep">Объёмный пролёт</div>
      <div className="fit-row" role="group" aria-label="Объёмный пролёт">
        {FLY.map((f) => (
          <button key={f.name} type="button" className="spd-chip" disabled={off || (!s && !f.id)} aria-pressed={now.move === f.id} title={f.title} onClick={() => set(f.id === 'left' || f.id === 'right' ? { move: f.id, blur: Math.max(now.blur, SIDE_BLUR) } : { move: f.id })}>
            {f.name}
          </button>
        ))}
      </div>
      {s?.move && row('Сила', now.power, (v) => drag({ power: v }))}
    </>
  )
}
