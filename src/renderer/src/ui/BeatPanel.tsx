// Ритм музыки: какие доли отметить на таймлайне и склейки монтажа на них одной кнопкой.
import { useEffect, useState } from 'react'
import { bus } from '../core/appBus'
import { allBeats, rhythmNow, rhythmOf, type Rhythm } from '../core/beats'
import type { BeatMarks, Layer } from '../core/document'
import { getTrackClips } from '../core/track'

const EVERY: { every?: BeatMarks['every']; name: string; title: string }[] = [
  { name: 'Нет', title: 'Без меток' },
  { every: 4, name: 'Такты', title: 'Только сильная доля, раз в четыре: спокойный монтаж' },
  { every: 2, name: 'Через одну', title: 'Каждая вторая доля' },
  { every: 1, name: 'Все доли', title: 'Каждый удар: быстрый монтаж' }
]

function tempoText(r: Rhythm): string {
  if (!r.clear) return 'Ритм нечёткий, метки примерные'
  return r.steady ? `${Math.round(r.bpm)} ударов в минуту` : `Темп меняется, в среднем ${Math.round(r.bpm)} уд/мин`
}

export function BeatPanel(props: { layer: Layer }): JSX.Element {
  const l = props.layer
  const on = !!l.beats
  const [state, setState] = useState<'wait' | 'none' | 'ready'>(rhythmNow(l) ? 'ready' : 'wait')
  useEffect(() => {
    if (!on) return
    let alive = true
    setState(rhythmNow(l) ? 'ready' : 'wait')
    void rhythmOf(l).then((r) => alive && setState(r ? 'ready' : 'none'))
    return () => {
      alive = false
    }
  }, [on, l.src, l.audioTrack])
  const r = on && state === 'ready' ? rhythmNow(l) : undefined
  const set = (beats?: BeatMarks): void => bus.dispatch({ type: 'layer.beats', payload: { id: l.id, beats } })
  return (
    <>
      <div className="sep">Ритм</div>
      <div className="fit-row fit-modes" role="group" aria-label="Метки ритма">
        {EVERY.map((m) => (
          <button
            key={m.name}
            type="button"
            className="spd-chip"
            aria-pressed={l.beats?.every === m.every}
            title={m.title}
            onClick={() => set(m.every && { ...l.beats, every: m.every })}
          >
            {m.name}
          </button>
        ))}
      </div>
      {on && (
        <div className="beat-line" role="status">
          {state === 'wait' ? 'Слушаю музыку…' : r ? tempoText(r) : 'Ритм не слышен: нет чётких ударов'}
          {r && l.beats && l.beats.every > 1 && (
            <button
              type="button"
              className="mini-btn"
              title="Метки стоят не на сильной доле? Сдвинь их на один удар"
              onClick={() => l.beats && set({ ...l.beats, shift: ((l.beats.shift ?? 0) + 1) % l.beats.every })}
            >
              Сдвинуть
            </button>
          )}
        </div>
      )}
      {r && getTrackClips(bus.getDocument()).length > 1 && (
        <button
          type="button"
          className="mini-btn snd-detach"
          title="Каждая склейка монтажа встанет на ближайшую метку. Порядок клипов и переходы не изменятся"
          onClick={() => bus.dispatch({ type: 'track.beat', payload: { marks: allBeats(bus.getDocument()) } })}
        >
          Склейки в ритм
        </button>
      )}
    </>
  )
}
