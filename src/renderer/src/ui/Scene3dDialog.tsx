// Окно 3D-сцены: надпись, длина, качество. Рендер идёт в фоне, окно на это время можно закрыть.
import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/appBus'
import { cancelScene3d, FONTS_3D, leastSeconds, makeScene3d, personClips, SCENES_3D, stageText, useScene3d, type Scene3dAsk } from '../core/scene3d'
import { Icon } from './Icon'

// selected — выбранный слой: если это запись с персонажем, окно сразу открывается на сцене с персонажем
export function Scene3dDialog(props: { onClose: () => void; selected?: string | null }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const { progress, error } = useScene3d()
  const [ask, setAsk] = useState<Scene3dAsk>(() => {
    const base: Scene3dAsk = { scene: 'city', title: 'NOVA', lines: [], font: 'heavy', seconds: 8, draft: true, insert: 'start' }
    const withPerson = SCENES_3D.find((s) => s.person)
    if (!withPerson || !personClips(bus.getDocument()).some((l) => l.id === props.selected)) return base
    return { ...base, scene: withPerson.id, person: props.selected ?? undefined, seconds: withPerson.usual }
  })
  const busy = !!progress
  const ready = !!window.novaScene3d?.ready()
  const set = (p: Partial<Scene3dAsk>): void => setAsk({ ...ask, ...p })
  const scene = SCENES_3D.find((s) => s.id === ask.scene) ?? SCENES_3D[0]
  const people = scene.person ? personClips(bus.getDocument()) : []
  const person = people.some((l) => l.id === ask.person) ? ask.person : people[0]?.id

  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const pick = (label: string, value: string, list: { id: string; name: string }[], on: (v: string) => void): JSX.Element => (
    <label className="exp-row">
      <span className="exp-label">{label}</span>
      <select className="field-select" value={value} disabled={busy} onChange={(e) => on(e.target.value)}>
        {list.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <dialog
      ref={ref}
      className="exp cap-dlg"
      aria-labelledby="s3d-title"
      onCancel={(e) => {
        e.preventDefault()
        props.onClose()
      }}
    >
      <header className="exp-head">
        <h2 id="s3d-title">3D-сцена</h2>
        <button className="exp-close" onClick={props.onClose} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>
      <p className="exp-note">{ready ? scene.about : 'Для 3D-сцен нужен Blender. Поставь его с blender.org и открой это окно снова.'}</p>
      {ready && (
        <>
          {pick('Сцена', ask.scene, SCENES_3D, (id) => set({ scene: id, lines: [], seconds: SCENES_3D.find((s) => s.id === id)!.usual }))}
          {scene.texts.map((t, i) => (
            <label className="exp-row" key={scene.id + i}>
              <span className="exp-label">{t.label}</span>
              <input
                className="field-select s3d-title"
                value={ask.lines[i] ?? ''}
                placeholder={t.preset ? t.hint : `Например: ${t.hint}`}
                maxLength={t.max}
                disabled={busy}
                onChange={(e) => {
                  const lines = scene.texts.map((_, k) => (k === i ? e.target.value : (ask.lines[k] ?? '')))
                  const least = leastSeconds(scene, lines)
                  set({ lines, seconds: ask.seconds < least ? (scene.lengths.find((n) => n > least) ?? least) : ask.seconds })
                }}
              />
            </label>
          ))}
          {scene.person &&
            (people.length ? (
              pick('Запись', person ?? '', people.map((l) => ({ id: l.id, name: l.name })), (id) => set({ person: id }))
            ) : (
              <p className="exp-note">В проекте пока нет записи с персонажем. Добавь её на дорожку и открой это окно снова.</p>
            ))}
          {(!scene.person || people.length > 0) && (
            <>
              <label className="exp-row">
                <span className="exp-label">{scene.person ? 'Вывеска' : 'Надпись в конце'}</span>
                <input className="field-select s3d-title" value={ask.title} placeholder={scene.person ? 'Пусто — без вывески' : undefined} maxLength={14} disabled={busy} onChange={(e) => set({ title: e.target.value })} />
              </label>
              {pick('Буквы', ask.font, [...FONTS_3D], (v) => set({ font: v as Scene3dAsk['font'] }))}
              {!scene.person && pick('Длина', String(ask.seconds), scene.lengths.filter((n) => n >= leastSeconds(scene, ask.lines)).map((n) => ({ id: String(n), name: `${n} с` })), (v) => set({ seconds: Number(v) }))}
            </>
          )}
          {pick(
            'Качество',
            ask.draft ? 'draft' : 'final',
            [
              { id: 'draft', name: 'Проба, быстро' },
              { id: 'final', name: 'Чистовая, долго' }
            ],
            (v) => set({ draft: v === 'draft' })
          )}
          {!scene.person &&
            pick(
              'Поставить',
              ask.insert,
              [
                { id: 'start', name: 'В начало ролика' },
                { id: 'end', name: 'В конец ролика' }
              ],
              (v) => set({ insert: v as Scene3dAsk['insert'] })
            )}
        </>
      )}
      {error && !busy && (
        <p className="exp-note" role="alert">
          Не получилось: {error}
        </p>
      )}
      <footer className="exp-foot">
        {progress ? (
          <>
            <div className="exp-progress">
              <div className="exp-bar" role="progressbar" aria-valuenow={Math.round((progress.done / progress.total) * 100)} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ transform: `scaleX(${progress.done / progress.total})` }} />
              </div>
              <span>{stageText(progress)}</span>
            </div>
            <button key="stop" className="btn" onClick={cancelScene3d} title="Готовые кадры останутся: такая же сцена продолжится с этого места">
              Остановить
            </button>
          </>
        ) : (
          <>
            <span className="exp-sum">{scene.person ? 'Окно можно закрыть, сцена встанет на место записи' : 'Окно можно закрыть, сцена встанет в ролик сама'}</span>
            <button key="go" className="btn primary" disabled={!ready || (scene.person ? !person : !ask.title.trim())} onClick={() => void makeScene3d({ ...ask, person }).catch(() => undefined)}>
              Собрать
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
