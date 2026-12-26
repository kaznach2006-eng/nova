// «Монтаж по тексту»: речь клипов — текстом; щёлкнул слова — они зачёркнуты; «Вырезать» — их кусок уходит из ролика.
// Двойной щелчок по слову ставит туда плейхед: можно послушать, прежде чем резать.
import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/appBus'
import { speechReady } from '../core/speech'
import { cutWords, isFiller, lastWords, rangesOf, transcribe } from '../core/textcut'
import type { Word } from '../core/captions'
import { Icon } from './Icon'

const LANGS = [
  { id: 'ru', name: 'Русский' },
  { id: 'en', name: 'Английский' },
  { id: 'auto', name: 'Определить' }
]
const ru = (v: number): string => (Math.round(v * 10) / 10).toString().replace('.', ',')

export function TextCutDialog(props: { onDone: (text: string) => void; onClose: () => void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [words, setWords] = useState<Word[]>(lastWords)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [lang, setLang] = useState('ru')
  const [part, setPart] = useState<number | null>(null) // null — не распознаём
  const [note, setNote] = useState<string | null>(null)
  const busy = part !== null
  const blocked = speechReady() ? null : 'Распознавание речи не найдено: нужна папка whisper в папке пользователя.'

  useEffect(() => {
    ref.current?.showModal()
    return () => window.novaSpeech?.cancel()
  }, [])

  async function run(): Promise<void> {
    setNote(null)
    setPart(0)
    try {
      const w = await transcribe(lang, setPart)
      if (w) {
        setWords(w)
        setPicked(new Set())
        if (!w.length) setNote('Речи не нашлось.')
      }
    } catch (err) {
      setNote(`Не получилось: ${err instanceof Error ? err.message : String(err)}`)
    }
    setPart(null)
  }

  function toggle(i: number, shift: boolean): void {
    const next = new Set(picked)
    if (shift && anchor !== null) {
      const on = !picked.has(i) || picked.has(anchor)
      for (let k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) on ? next.add(k) : next.delete(k)
    } else if (next.has(i)) next.delete(i)
    else next.add(i)
    setAnchor(i)
    setPicked(next)
  }

  function cut(): void {
    try {
      const r = cutWords(picked)
      setWords(r.words)
      setPicked(new Set())
      setAnchor(null)
      props.onDone(r.removed ? `Вырезано кусков: ${r.removed}, ролик короче на ${ru(r.saved)} с. Вернуть — Ctrl+Z` : 'Не получилось вырезать: слова у самого края клипа')
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    }
  }

  const fillers = words.map((w, i) => (isFiller(w[2]) ? i : -1)).filter((i) => i >= 0)
  const length = picked.size ? rangesOf(words, picked).reduce((s, [a, b]) => s + b - a, 0) : 0

  return (
    <dialog
      ref={ref}
      className="exp tc-dlg"
      aria-labelledby="tc-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) props.onClose()
      }}
    >
      <header className="exp-head">
        <h2 id="tc-title">Монтаж по тексту</h2>
        <button className="exp-close" onClick={props.onClose} disabled={busy} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>
      <p className="exp-note">
        {blocked ??
          (words.length
            ? 'Щёлкни слова, которые убрать, Shift+щелчок отмечает подряд. Двойной щелчок ставит туда плейхед.'
            : 'Nova распознает речь в клипах монтажа. Отмечаешь лишние слова или неудачный дубль, и их кусок вырезается из ролика.')}
      </p>
      {!blocked && (
        <div className="exp-row">
          <span className="exp-label" id="tc-lang">
            Язык
          </span>
          <select className="field-select" aria-labelledby="tc-lang" value={lang} disabled={busy} onChange={(e) => setLang(e.target.value)}>
            {LANGS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn" disabled={busy} onClick={() => void run()}>
            {words.length ? 'Распознать заново' : 'Распознать речь'}
          </button>
        </div>
      )}
      {words.length > 0 && (
        <div className="tc-words" role="group" aria-label="Слова ролика">
          {words.map((w, i) => (
            <button
              key={i}
              type="button"
              className={`tc-w${picked.has(i) ? ' on' : ''}${isFiller(w[2]) ? ' filler' : ''}`}
              aria-pressed={picked.has(i)}
              title={`${ru(w[0])} с`}
              onClick={(e) => toggle(i, e.shiftKey)}
              onDoubleClick={() => bus.dispatch({ type: 'time.set', payload: { t: w[0] } })}
            >
              {w[2]}
            </button>
          ))}
        </div>
      )}
      {note && (
        <p className="exp-note" role="alert">
          {note}
        </p>
      )}
      <footer className="exp-foot">
        {busy ? (
          <>
            <div className="exp-progress">
              <div className="exp-bar" role="progressbar" aria-valuenow={Math.round((part ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ transform: `scaleX(${part})` }} />
              </div>
              <span>{part ? `Распознано ${Math.round((part ?? 0) * 100)}%` : 'Готовлю звук и модель…'}</span>
            </div>
            <button className="btn" onClick={() => window.novaSpeech?.cancel()}>
              Отменить
            </button>
          </>
        ) : (
          <>
            <span className="exp-sum">{picked.size ? `Отмечено слов: ${picked.size}, это ${ru(length)} с` : words.length ? `Слов: ${words.length}` : ''}</span>
            {fillers.length > 0 && (
              <button className="btn" onClick={() => setPicked(new Set([...picked, ...fillers]))} title="«э», «ну», «короче», «типа»… Проверь глазами: иногда это нужные слова">
                Слова-паразиты ({fillers.length})
              </button>
            )}
            {picked.size > 0 && (
              <button className="btn" onClick={() => setPicked(new Set())}>
                Снять
              </button>
            )}
            <button className="btn primary" disabled={!picked.size} onClick={cut}>
              Вырезать
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
