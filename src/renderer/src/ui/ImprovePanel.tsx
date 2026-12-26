// «Улучшить видео»: стабилизация трясущейся записи и шумоподавление тёмной — ffmpeg считает один раз
import { useEffect, useState } from 'react'
import { canImprove, improveClip } from '../core/improve'
import type { Layer } from '../core/document'

export function ImprovePanel(props: { layer: Layer; onDone: (text: string) => void }): JSX.Element | null {
  const l = props.layer
  const [stab, setStab] = useState(l.improved?.stab ?? true)
  const [denoise, setDenoise] = useState(l.improved?.denoise ?? false)
  const [part, setPart] = useState<number | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    setStab(l.improved?.stab ?? true)
    setDenoise(l.improved?.denoise ?? false)
  }, [l.id, l.improved?.stab, l.improved?.denoise])
  if (!canImprove(l)) return null
  const go = async (opts: { stab: boolean; denoise: boolean } | null): Promise<void> => {
    setError('')
    setPart(opts ? 0 : null)
    try {
      await improveClip(l.id, opts, (p) => setPart(p))
      props.onDone(opts ? 'Видео улучшено. Вернуть — Ctrl+Z или «Исходник»' : 'Вернул исходную запись')
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (m !== 'остановлено') setError(m)
    }
    setPart(null)
  }
  const same = !!l.improved && l.improved.stab === stab && l.improved.denoise === denoise
  return (
    <>
      <div className="sep">Улучшить видео</div>
      <label className="field" title="Убирает тряску камеры: кадр плавно ведётся и чуть увеличивается, чтобы не было чёрных краёв">
        <span>Стабилизация</span>
        <input type="checkbox" checked={stab} disabled={part !== null} onChange={(e) => setStab(e.target.checked)} />
      </label>
      <label className="field" title="Мягко убирает зерно и шум тёмной записи, детали остаются">
        <span>Шумоподавление</span>
        <input type="checkbox" checked={denoise} disabled={part !== null} onChange={(e) => setDenoise(e.target.checked)} />
      </label>
      <div className="spd">
        {part === null ? (
          <button type="button" className="btn sm" disabled={(!stab && !denoise) || same} onClick={() => void go({ stab, denoise })} title="Считается один раз; длинная запись — только кусок клипа с запасом">
            {l.improved ? (same ? 'Улучшено' : 'Пересчитать') : 'Улучшить'}
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={() => window.novaEnhance?.stop()} title="Остановить расчёт">
            Считаю… {Math.round(part * 100)}% · стоп
          </button>
        )}
        {l.improved && part === null && (
          <button type="button" className="btn sm" onClick={() => void go(null)} title="Вернуть запись без улучшения">
            Исходник
          </button>
        )}
      </div>
      {error && (
        <div className="hint" role="alert">
          Не получилось: {error}
        </div>
      )}
    </>
  )
}
