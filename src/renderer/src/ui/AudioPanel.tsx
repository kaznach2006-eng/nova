// Громкость, нарастание и затихание. Для звуковой дорожки — весь инспектор, для видео — его часть.
import { useEffect, useState } from 'react'
import { hasKeys, keyIndexAt, sampleProp } from '../core/anim'
import { bus } from '../core/appBus'
import { applyAudio } from '../core/audio'
import { speedOf, type Layer } from '../core/document'
import { layerOut } from '../core/scenes'
import { tracksOf } from '../core/tracks'
import { Icon } from './Icon'

export function AudioPanel(props: { layer: Layer; onDetach?: () => void }): JSX.Element {
  const l = props.layer
  const now = bus.getDocument().time
  const points = l.keys?.volume ?? []
  const keyed = hasKeys(l, 'volume')
  const volume = l.muted ? 0 : sampleProp(l, 'volume', now)
  const here = keyIndexAt(points, now) >= 0
  const inside = now >= (l.inPoint ?? 0) - 1e-3 && now <= layerOut(l, bus.getDocument().duration) + 1e-3
  const setPoint = (v: number): void => bus.apply({ type: 'key.set', payload: { id: l.id, prop: 'volume', t: now, v } })
  // слышно сразу, ещё пока тащишь ползунок
  const live = (): void => applyAudio(bus.getDocument(), bus.getDocument().time)
  const edit = {
    onPointerDown: () => bus.beginTransaction(),
    onPointerUp: () => bus.endTransaction(),
    onPointerCancel: () => bus.endTransaction(),
    onKeyDown: () => bus.beginTransaction(),
    onKeyUp: () => bus.endTransaction(),
    onBlur: () => bus.endTransaction()
  }
  const len = layerOut(l, bus.getDocument().duration) - (l.inPoint ?? 0)
  const from = ((l.inPoint ?? 0) - (l.clipStart ?? 0)) * speedOf(l) + (l.trim ?? 0)
  const part = len * speedOf(l)
  const [tracks, setTracks] = useState<boolean[]>([])
  useEffect(() => {
    let alive = true
    if (l.src && l.kind !== 'scene') void tracksOf(l.src, from, part).then((t) => alive && setTracks(t))
    return () => {
      alive = false
    }
  }, [l.src, l.kind, from, part])
  return (
    <>
      <div className="sep">Звук</div>
      <div className="snd-row">
        <button
          type="button"
          className={`kfbtn ${l.muted ? 'on' : ''}`}
          title={l.muted ? 'Включить звук' : 'Выключить звук'}
          aria-pressed={!!l.muted}
          onClick={() => {
            bus.dispatch({ type: 'layer.audio', payload: { id: l.id, muted: !l.muted } })
            live()
          }}
        >
          <Icon name={l.muted ? 'volume-off' : 'volume'} size={12} />
        </button>
        <span className="snd-name">Громкость</span>
        <input
          className="slider"
          type="range"
          min={0}
          max={2}
          step={0.01}
          value={volume}
          aria-label="Громкость"
          style={{ ['--pct' as string]: `${volume * 50}%` }}
          {...edit}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (keyed) {
              if (l.muted) bus.apply({ type: 'layer.audio', payload: { id: l.id, muted: false } })
              setPoint(v)
            } else bus.apply({ type: 'layer.audio', payload: { id: l.id, volume: v, muted: false } })
            live()
          }}
          onDoubleClick={() => bus.dispatch({ type: 'layer.audio', payload: { id: l.id, volume: 1, muted: false } })}
          disabled={keyed && !inside}
          title={keyed ? 'Громкость в точке под бегунком. Двойной клик — убрать точки и вернуть 100%' : 'Двойной клик — вернуть 100%'}
        />
        <span className="snd-val">{Math.round(volume * 100)}%</span>
      </div>
      <div className="snd-row snd-points">
        <button
          type="button"
          className={`kfbtn ${keyed ? 'on' : ''} ${here ? 'here' : ''}`}
          disabled={!inside}
          title={!inside ? 'Поставь бегунок на этот звук' : here ? 'Убрать точку под бегунком' : 'Поставить точку громкости под бегунком'}
          aria-label={here ? 'Убрать точку громкости' : 'Поставить точку громкости'}
          onClick={() => {
            if (here) bus.dispatch({ type: 'key.remove', payload: { id: l.id, prop: 'volume', t: points[keyIndexAt(points, now)].t } })
            else bus.dispatch({ type: 'key.set', payload: { id: l.id, prop: 'volume', t: now, v: +sampleProp(l, 'volume', now).toFixed(2) } })
            live()
          }}
        >
          <Icon name="diamond" size={11} />
        </button>
        <span className="snd-name">Точки</span>
        {keyed ? (
          <button
            type="button"
            className="mini-btn"
            title="Громкость снова одинаковая по всей длине"
            onClick={() => {
              bus.dispatch({ type: 'layer.audio', payload: { id: l.id, volume: +sampleProp(l, 'volume', now).toFixed(2) } })
              live()
            }}
          >
            Убрать ({points.length})
          </button>
        ) : (
          <span className="hint" title="Громкость меняется по ходу ролика: двойной клик по линии на дорожке ставит точку, дальше её можно тянуть">
            Клик ×2 по линии
          </span>
        )}
      </div>
      {tracks.length > 1 && (
        <label className="snd-row snd-pick" title="В записи экрана игра, чат и микрофон часто лежат на разных дорожках">
          <span />
          <span className="snd-name">Дорожка</span>
          <select
            className="field-select"
            value={l.audioTrack ?? 0}
            onChange={(e) => {
              bus.dispatch({ type: 'layer.audio', payload: { id: l.id, audioTrack: Number(e.target.value) } })
              live()
            }}
          >
            {tracks.map((heard, i) => (
              <option key={i} value={i}>
                {i + 1}
                {heard ? '' : ' (тишина)'}
              </option>
            ))}
          </select>
        </label>
      )}
      {l.kind === 'audio' && (
        <div className="snd-row" title="Пока слышно голос или видео, эта полоса звучит тише">
          <span />
          <span className="snd-name">Под голос</span>
          <input
            className="slider"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={l.duck ?? 0}
            aria-label="Насколько тише под голос"
            style={{ ['--pct' as string]: `${(l.duck ?? 0) * 100}%` }}
            {...edit}
            onChange={(e) => {
              bus.apply({ type: 'layer.audio', payload: { id: l.id, duck: parseFloat(e.target.value) } })
              live()
            }}
          />
          <span className="snd-val">{l.duck ? `−${Math.round(l.duck * 100)}%` : 'нет'}</span>
        </div>
      )}
      {l.kind === 'audio' &&
        (
          [
            ['fadeIn', 'Нарастание', l.fadeOut ?? 0],
            ['fadeOut', 'Затихание', l.fadeIn ?? 0]
          ] as const
        ).map(([key, label, other]) => {
          const max = Math.max(0.1, Math.min(10, len - other))
          const v = Math.min(max, l[key] ?? 0)
          return (
            <div className="snd-row" key={key}>
              <span />
              <span className="snd-name">{label}</span>
              <input
                className="slider"
                type="range"
                min={0}
                max={max}
                step={0.1}
                value={v}
                aria-label={label}
                style={{ ['--pct' as string]: `${(v / max) * 100}%` }}
                {...edit}
                onChange={(e) => {
                  bus.apply({ type: 'layer.timing', payload: { id: l.id, [key]: parseFloat(e.target.value) } })
                  live()
                }}
              />
              <span className="snd-val">{v > 0 ? `${v.toFixed(1)} с` : 'нет'}</span>
            </div>
          )
        })}
      {l.kind === 'audio' && Number.isFinite(l.vduration) && (
        <div className="hint">
          Звучит {len.toFixed(1)} с из {((l.vduration as number) / speedOf(l)).toFixed(1)} с
        </div>
      )}
      {props.onDetach && (
        <button
          type="button"
          className="mini-btn snd-detach"
          onClick={props.onDetach}
          title="Звук станет отдельной полосой: его можно сдвинуть и подрезать отдельно от картинки"
        >
          Отделить звук
        </button>
      )}
    </>
  )
}
