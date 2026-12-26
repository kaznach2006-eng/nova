// «Голос»: шумоподавление микрофона (звуковой слой) и громкость к −16 LUFS (звук и клипы с записью)
import { VOICE_FX } from '../core/voicefx'
import { bus } from '../core/appBus'
import { useEffect, useState } from 'react'
import { canClean, canLevel, levelVolume, setClean } from '../core/voice'
import { buildHighlights, markMoments } from '../core/moments'
import { quickShort } from '../core/quickshort'
import type { Layer } from '../core/document'

const ru = (v: number): string => String(v).replace('.', ',')

export function VoicePanel(props: { layer: Layer; onDone: (text: string) => void }): JSX.Element | null {
  const l = props.layer
  const [busy, setBusy] = useState<'' | 'clean' | 'level' | 'moments' | 'cut' | 'short'>('')
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  useEffect(() => setError(''), [l.id])
  if (!canClean(l) && !canLevel(l)) return null
  const go = async (what: 'clean' | 'level' | 'moments' | 'cut'): Promise<void> => {
    setBusy(what)
    setError('')
    try {
      if (what === 'clean') {
        await setClean(l.id, !l.clean)
        props.onDone(l.clean ? 'Вернул исходный звук' : 'Голос очищен: без гула и шума, громкость ровная. Вернуть — Ctrl+Z или «Как было»')
      } else if (what === 'cut') {
        const r = await buildHighlights(l.id)
        props.onDone(`Нарезка: кусков ${r.clips}, ${String(r.length).replace('.', ',')} с — новая сцена. Исходная сцена на месте`)
      } else if (what === 'moments') {
        const r = await markMoments(l.id)
        props.onDone(r.length ? `Громких моментов: ${r.length} — красные метки на шкале, переход Shift+M. Вернуть — Ctrl+Z` : 'Ничего заметно громче обычного не нашлось')
      } else {
        const r = await levelVolume(l.id)
        props.onDone(
          `Было ${ru(r.lufs)} LUFS → громкость ${Math.round(r.volume * 100)}%` + (r.capped ? '. Тише нормы даже на 200% — помогут «Чистый голос» или микрофон ближе' : '')
        )
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy('')
  }
  return (
    <>
      <div className="sep">Голос</div>
      <div className="spd">
        {canClean(l) && (
          <button
            type="button"
            className="btn sm"
            aria-pressed={!!l.clean}
            disabled={!!busy}
            onClick={() => void go('clean')}
            title={l.clean ? 'Вернуть исходный звук' : 'Убрать гул и шум микрофона, выровнять громкость речи — считается один раз'}
          >
            {busy === 'clean' ? 'Чищу звук…' : l.clean ? 'Как было' : 'Чистый голос'}
          </button>
        )}
        {canLevel(l) && (
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => void go('level')} title="Громкость этого куска — к норме роликов (−16 LUFS)">
            {busy === 'level' ? 'Слушаю…' : 'Выровнять громкость'}
          </button>
        )}
      </div>
      <div className="spd voice-fx" role="group" aria-label="Эффект голоса">
        {VOICE_FX.map((f) => (
          <button
            key={f.id}
            type="button"
            className="spd-chip"
            aria-pressed={l.voiceFx === f.id}
            title={f.title + (l.voiceFx === f.id ? '. Нажми ещё раз — убрать' : '')}
            onClick={() => bus.apply({ type: 'layer.voicefx', payload: { id: l.id, voiceFx: l.voiceFx === f.id ? undefined : f.id } })}
          >
            {f.name}
          </button>
        ))}
      </div>
      {canLevel(l) && (
        <div className="spd">
          <button
            type="button"
            className="btn sm"
            disabled={!!busy}
            onClick={() => void go('moments')}
            title="Метки на самых громких местах записи: выстрелы, крики, смех — чтобы быстро найти хайлайты"
          >
            {busy === 'moments' ? 'Слушаю запись…' : 'Найти громкие моменты'}
          </button>
          {l.kind === 'video' && (
            <button
              type="button"
              className="btn sm"
              disabled={!!busy}
              onClick={() => void go('cut')}
              title="Собрать громкие моменты встык в новой сцене: по 3 с до и 2,5 с после каждого"
            >
              {busy === 'cut' ? 'Собираю…' : 'Собрать нарезку'}
            </button>
          )}
        </div>
      )}
      {canLevel(l) && l.kind === 'video' && (
        <button
          type="button"
          className="btn sm quick-short"
          disabled={!!busy}
          onClick={() => {
            setBusy('short')
            setError('')
            setStep('')
            quickShort(l.id, setStep)
              .then((r) =>
                props.onDone(
                  `Быстрый шортс: кусков ${r.clips}, ${String(r.length).replace('.', ',')} с, толчков на ударах ${r.hits} — новая сцена. Вернуть — Ctrl+Z` +
                    (r.steps.length ? '. Не вышло: ' + r.steps.join('; ') : '')
                )
              )
              .catch((e) => setError(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(''))
          }}
          title="Из длинной записи — основа ролика в новой сцене: громкие моменты встык, кадр ведётся за действием, на ударах толчки камерой, автоцвет. Дальше правь руками"
        >
          {busy === 'short' ? step || 'Собираю…' : 'Быстрый шортс из записи'}
        </button>
      )}
      {l.kind === 'video' && !l.muted && <div className="hint">Шум убирается у отдельного звука: «Отделить звук» выше.</div>}
      {error && (
        <div className="hint" role="alert">
          Не получилось: {error}
        </div>
      )}
    </>
  )
}
