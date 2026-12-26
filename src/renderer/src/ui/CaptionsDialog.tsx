// Автосубтитры: что слушать и на каком языке. Распознаёт Whisper на этом компьютере.
import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/appBus'
import { playSample, recognizeSpeech, speechReady, speechSources, stopSample, type SpeechSource } from '../core/speech'
import { Icon } from './Icon'

const LANGS = [
  { id: 'ru', name: 'Русский' },
  { id: 'en', name: 'Английский' },
  { id: 'auto', name: 'Определить' }
]

export function CaptionsDialog(props: {
  replaceId?: string // слой субтитров, которому обновляем реплики
  onDone: (layerId: string, count: number) => void
  onClose: () => void
}): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [sources, setSources] = useState<{ id: SpeechSource; name: string }[] | null>(null) // null — ещё смотрим файлы
  const [source, setSource] = useState<SpeechSource>('all')
  const [playing, setPlaying] = useState(false)
  const [lang, setLang] = useState('ru')
  const [part, setPart] = useState<number | null>(null) // null — не идёт, 0 — готовится
  const [note, setNote] = useState<string | null>(null)
  const busy = part !== null
  const blocked = !speechReady()
    ? 'Распознавание речи не найдено: нужна папка whisper в папке пользователя.'
    : sources && !sources.length
      ? 'В ролике нет звука. Добавь видео со звуком или запись голоса.'
      : null

  useEffect(() => {
    ref.current?.showModal()
    let alive = true
    void speechSources(bus.getDocument()).then((list) => {
      if (!alive) return
      setSources(list)
      if (list[0]) setSource(list[0].id)
    })
    return () => {
      alive = false
      stopSample()
      window.novaSpeech?.cancel()
    }
  }, [])

  async function listen(): Promise<void> {
    if (playing) return stopSample()
    setPlaying(true)
    await playSample(source).catch(() => setNote('Этот звук не проигрывается.'))
    setPlaying(false)
  }

  async function run(): Promise<void> {
    stopSample()
    setNote(null)
    setPart(0)
    try {
      const cues = await recognizeSpeech(source, lang, setPart)
      setPart(null)
      if (!cues) return
      if (!cues.length) {
        setNote('Речи не нашлось. Попробуй другой источник звука.')
        return
      }
      bus.dispatch({ type: 'captions.set', payload: { id: props.replaceId, cues } })
      const layer = bus.getDocument().layers.find((l) => l.cues === cues)
      if (layer) props.onDone(layer.id, cues.length)
    } catch (err) {
      setPart(null)
      setNote(`Не получилось: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const row = (
    label: string,
    value: string,
    list: { id: string; name: string }[],
    set: (v: string) => void,
    extra?: JSX.Element
  ): JSX.Element => (
    <div className="exp-row">
      <span className="exp-label" id={`cap-${label}`}>
        {label}
      </span>
      <select className="field-select" aria-labelledby={`cap-${label}`} value={value} disabled={busy} onChange={(e) => set(e.target.value)}>
        {list.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {extra}
    </div>
  )

  return (
    <dialog
      ref={ref}
      className="exp cap-dlg"
      aria-labelledby="cap-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) props.onClose()
      }}
    >
      <header className="exp-head">
        <h2 id="cap-title">Автосубтитры</h2>
        <button className="exp-close" onClick={props.onClose} disabled={busy} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>
      <p className="exp-note">
        {blocked ??
          (props.replaceId
            ? 'Реплики распознаются заново, твои правки текста заменятся. Вид и место останутся.'
            : 'Речь распознаётся на этом компьютере. Текст потом можно поправить.')}
      </p>
      {!blocked &&
        row(
          'Что слушать',
          source,
          sources ?? [{ id: 'all', name: 'Смотрю, что есть…' }],
          (v) => {
            stopSample()
            setSource(v)
          },
          <button type="button" className="btn cap-listen" disabled={!sources || busy} onClick={() => void listen()}>
            {playing ? 'Стоп' : 'Послушать'}
          </button>
        )}
      {!blocked && row('Язык', lang, LANGS, setLang)}
      {note && (
        <p className="exp-note" role="alert">
          {note}
        </p>
      )}
      <footer className="exp-foot">
        {part !== null ? (
          <>
            <div className="exp-progress">
              <div
                className="exp-bar"
                role="progressbar"
                aria-valuenow={Math.round(part * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ transform: `scaleX(${part})` }} />
              </div>
              <span>{part ? `Распознано ${Math.round(part * 100)}%` : 'Готовлю звук и модель…'}</span>
            </div>
            <button className="btn" onClick={() => window.novaSpeech?.cancel()}>
              Отменить
            </button>
          </>
        ) : (
          <>
            <span className="exp-sum" />
            <button className="btn primary" autoFocus disabled={!!blocked || !sources} onClick={() => void run()}>
              Распознать речь
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
