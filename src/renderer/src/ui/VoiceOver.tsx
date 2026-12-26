// Полоса записи озвучки под кадром: микрофон, уровень, отсчёт, запись под ролик с места бегунка.
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { mediaUrl } from '../../../shared/media'
import { bus } from '../core/appBus'
import { hushPlayback } from '../core/audio'
import { micList, openMic, type Mic } from '../core/voiceover'
import { Icon } from './Icon'

type Phase = 'ready' | 'count' | 'rec' | 'save'
const STORE = 'nova.mic'
const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export function VoiceOver(props: { playing: boolean; onPlay: () => void; onStop: () => void; onDone: (id: string | undefined, text: string) => void; onClose: () => void }): JSX.Element {
  const [phase, setPhase] = useState<Phase>('ready')
  const [mics, setMics] = useState<Mic[]>([])
  const [mic, setMic] = useState(() => localStorage.getItem(STORE) ?? '')
  const [hear, setHear] = useState(false)
  const [count, setCount] = useState(3)
  const [sec, setSec] = useState(0)
  const [error, setError] = useState('')
  const [round, setRound] = useState(0) // новый дубль — микрофон открывается заново
  const take = useRef<Awaited<ReturnType<typeof openMic>> | null>(null)
  const bar = useRef<HTMLSpanElement>(null)
  const at = useRef(0) // секунда ролика, с которой пишем
  const began = useRef(0)
  const live = useRef(props)
  live.current = props
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  // микрофон открыт, пока открыта полоса: уровень видно до записи
  useEffect(() => {
    let off = false
    openMic(mic || undefined)
      .catch((e: Error) => {
        if (!mic) throw e
        return openMic() // запомненный микрофон отключили — берём обычный
      })
      .then(async (t) => {
        if (off) return t.cancel()
        take.current = t
        setMics(await micList())
      })
      .catch((e: Error) => !off && setError(e.message))
    return () => {
      off = true
      take.current?.cancel()
      take.current = null
    }
  }, [mic, round])
  useEffect(() => {
    let raf = 0
    let shown = 0
    const draw = (): void => {
      const now = take.current?.level() ?? 0
      shown = Math.max(now, shown * 0.9)
      // полоска в децибелах: −50 дБ — пусто, 0 — полная
      const part = Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(shown, 1e-4))) / 50))
      if (bar.current) {
        bar.current.style.transform = `scaleX(${part.toFixed(3)})`
        bar.current.dataset.hot = shown > 0.97 ? '1' : ''
      }
      if (phaseRef.current === 'rec') setSec(Math.floor((performance.now() - began.current) / 1000))
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  useEffect(() => () => hushPlayback(false), [])

  const finish = useCallback(async () => {
    if (phaseRef.current !== 'rec' || !take.current) return
    phaseRef.current = 'save'
    setPhase('save')
    live.current.onStop()
    hushPlayback(false)
    try {
      const made = await take.current.stop()
      take.current = null
      if (made.length < 0.2) throw new Error('запись вышла пустой')
      const had = new Set(bus.getDocument().layers.map((l) => l.id))
      bus.dispatch({ type: 'audio.add', payload: { src: mediaUrl(made.path), name: 'Озвучка', length: made.length, t: at.current } })
      const id = bus.getDocument().layers.find((l) => !had.has(l.id))?.id
      const quiet = made.peak !== null && made.peak < -45
      live.current.onDone(id, quiet ? 'Озвучка записана, но в ней почти тишина: проверь, тот ли выбран микрофон' : `Озвучка на ${clock(made.length)} встала на дорожку. Шум уберёт «Чистый голос» в свойствах`)
    } catch (e) {
      take.current = null
      setRound((n) => n + 1)
      setPhase('ready')
      setError((e as Error).message)
    }
  }, [])

  const start = async (): Promise<void> => {
    const t = take.current
    if (!t || phase !== 'ready') return
    setError('')
    live.current.onStop()
    setPhase('count')
    try {
      await t.start()
      for (let n = 3; n > 0; n--) {
        setCount(n)
        await new Promise((r) => setTimeout(r, 700))
        if (take.current !== t) return // полосу закрыли на отсчёте
      }
    } catch (e) {
      setError((e as Error).message)
      return setPhase('ready')
    }
    const doc = bus.getDocument()
    at.current = doc.time < doc.duration - 0.05 ? doc.time : 0
    if (at.current !== doc.time) bus.apply({ type: 'time.set', payload: { t: at.current } })
    hushPlayback(!hear)
    began.current = performance.now()
    setSec(0)
    phaseRef.current = 'rec'
    setPhase('rec')
    live.current.onPlay()
    t.mark()
  }

  // ролик поставили на паузу — дубль закончен; ролик сам дошёл до конца — можно договорить
  const was = useRef(props.playing)
  useEffect(() => {
    const doc = bus.getDocument()
    if (was.current && !props.playing && phaseRef.current === 'rec' && doc.time < doc.duration - 0.05) void finish()
    was.current = props.playing
  }, [props.playing, finish])

  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const now = phaseRef.current
      if (e.code === 'Space' && now === 'rec') void finish()
      else if (e.key === 'Escape' && now === 'ready') live.current.onClose()
      else if (now === 'ready') return
      // во время записи клавиши монтажа не должны ничего менять
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [finish])

  const busy = phase !== 'ready'
  return (
    <div className={`vo ${phase}`} role="group" aria-label="Запись озвучки">
      <span className="vo-meter" title="Громкость микрофона. Говори так, чтобы полоска доходила до трёх четвертей и не краснела">
        <span ref={bar} />
      </span>
      {phase === 'rec' ? (
        <>
          <span className="vo-dot" /> <b className="vo-time">{clock(sec)}</b>
          <span className="vo-note">Идёт запись</span>
          <button className="btn primary" onClick={() => void finish()} title="Пробел">
            Остановить
          </button>
        </>
      ) : phase === 'count' ? (
        <>
          <b className="vo-time">{count}</b>
          <span className="vo-note">Приготовься…</span>
        </>
      ) : phase === 'save' ? (
        <span className="vo-note">Сохраняю запись…</span>
      ) : (
        <>
          <select className="vo-mic" value={mic} aria-label="Микрофон" onChange={(e) => {
            localStorage.setItem(STORE, e.target.value)
            setError('')
            setMic(e.target.value)
          }}>
            <option value="">Обычный микрофон</option>
            {mics.filter((m) => m.id !== 'default').map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <label className="vo-hear" title="Включай только в наушниках: из колонок звук ролика попадёт в запись">
            <input type="checkbox" checked={hear} onChange={(e) => setHear(e.target.checked)} /> Слышать ролик
          </label>
          <button className="btn primary with-icon" disabled={!!error || busy} onClick={() => void start()} title="Отсчёт три секунды, потом ролик пойдёт с бегунка">
            <Icon name="mic" size={14} /> Записать
          </button>
          <button className="pbtn" onClick={props.onClose} aria-label="Закрыть запись озвучки" title="Закрыть (Esc)">
            <Icon name="close" size={13} />
          </button>
        </>
      )}
      {error && (
        <span className="vo-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
