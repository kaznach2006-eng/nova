// Инспектор субтитров: вид, цвета и список реплик с правкой текста.
import { useEffect, useRef } from 'react'
import { bus } from '../core/appBus'
import { CAPTION_STYLES, cueAt, cueText } from '../core/captions'
import type { Layer, Speaker } from '../core/document'
import { MAX_SPEAKERS, SPEAKER_COLORS, nextSpeaker, speakerOf } from '../core/speakers'
import { DEFAULT_FONT, FONT_FAMILIES } from '../core/fonts'
import { Icon } from './Icon'

const clock = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

export function CaptionsPanel(props: { layer: Layer; time: number; onAgain: () => void }): JSX.Element {
  const l = props.layer
  const cues = l.cues ?? []
  const start = l.clipStart ?? 0
  const at = cueAt(cues, props.time - start)
  const active = at.silent ? -1 : at.index
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // текущая реплика всегда на виду, но прокручиваем только сам список, а не весь инспектор
    const box = list.current
    const row = box?.children[active] as HTMLElement | undefined
    if (!box || !row || box.contains(document.activeElement)) return
    const y = row.offsetTop - box.offsetTop
    if (y < box.scrollTop || y + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = y - box.clientHeight / 3
    }
  }, [active])
  const style = l.captionStyle ?? 'word'
  const voices = l.speakers ?? []
  const edit = (payload: Partial<Layer>): void =>
    bus.dispatch({ type: 'layer.text', payload: { ...payload, id: l.id } })
  const color = (label: string, value: string, key: 'color' | 'accent'): JSX.Element => (
    <label className="field">
      <span className="field-wide">{label}</span>
      <input type="color" value={value} onChange={(e) => edit({ [key]: e.target.value })} />
    </label>
  )
  return (
    <>
      <div className="sep">Вид субтитров</div>
      <div className="cap-styles">
        {CAPTION_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`cap-style ${s.id}`}
            aria-pressed={s.id === style}
            onClick={() =>
              edit({
                captionStyle: s.id,
                ...(l.accent ? {} : { accent: s.accent }),
                strokeWidth: s.stroke ? Math.round((l.fontSize ?? 48) * 0.16) : 0
              })
            }
          >
            <span className="cap-demo" aria-hidden="true">
              {s.id !== 'pop' && 'как '}
              <b style={{ ['--accent-word' as string]: l.accent ?? s.accent }}>{s.id === 'pop' ? 'СЛОВО' : 'здесь'}</b>
            </span>
            {s.name}
          </button>
        ))}
      </div>
      <label className="field">
        <span className="field-wide">Размер букв</span>
        <input
          type="number"
          min={8}
          step={2}
          value={l.fontSize ?? 48}
          onChange={(e) => {
            const v = parseFloat(e.target.value)
            if (v > 0) edit({ fontSize: v })
          }}
        />
      </label>
      <label className="field">
        <span className="field-wide">Шрифт</span>
        <select
          className="field-select"
          value={l.fontFamily ?? DEFAULT_FONT}
          onChange={(e) => edit({ fontFamily: e.target.value })}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      {style !== 'pop' && color('Цвет букв', l.color ?? '#ffffff', 'color')}
      {(style === 'word' || style === 'box' || style === 'pop') && color('Цвет слова', l.accent ?? '#ffd84d', 'accent')}
      <label className="field" title="Сам текст реплик не меняется, звёздочка только в кадре">
        <span className="field-wide">Мат со звёздочкой</span>
        <input
          type="checkbox"
          className="field-check"
          checked={!!l.hideSwear}
          onChange={(e) => edit({ hideSwear: e.target.checked })}
        />
      </label>
      <Speakers layer={l} />
      <div className="sep">Реплики ({cues.length})</div>
      <div className="cap-list" ref={list}>
        {cues.map((c, i) => {
          const text = cueText(c)
          const save = (v: string): void => {
            if (v.trim() !== text) bus.dispatch({ type: 'captions.cue', payload: { id: l.id, index: i, text: v } })
          }
          return (
            <div key={`${c.from}:${text}`} className={`cap-cue ${i === active ? 'on' : ''}`}>
              {voices.length > 1 && (
                <button
                  type="button"
                  className="cap-who"
                  style={{ ['--who' as string]: voices[speakerOf(l, c)].color ?? l.color ?? '#ffffff' }}
                  title={`Говорит: ${voices[speakerOf(l, c)].name}. Щёлкни — следующий голос`}
                  aria-label={`Кто говорит: ${voices[speakerOf(l, c)].name}`}
                  onClick={() => bus.dispatch({ type: 'captions.who', payload: { id: l.id, index: [i], who: (speakerOf(l, c) + 1) % voices.length } })}
                />
              )}
              <button
                type="button"
                className="cap-time"
                title="Перейти к реплике"
                onClick={() => bus.apply({ type: 'time.set', payload: { t: start + c.from + 0.01 } })}
              >
                {clock(start + c.from)}
              </button>
              <input
                defaultValue={text}
                aria-label={`Реплика ${clock(start + c.from)}`}
                onBlur={(e) => save(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') {
                    e.currentTarget.value = text
                    e.currentTarget.blur()
                  }
                }}
              />
              <button
                type="button"
                className="cap-del"
                title="Удалить реплику"
                aria-label="Удалить реплику"
                onClick={() => bus.dispatch({ type: 'captions.cue', payload: { id: l.id, index: i, text: '' } })}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          )
        })}
      </div>
      <button type="button" className="mini-btn cap-again" onClick={props.onAgain}>
        Распознать заново
      </button>
    </>
  )
}

// «Кто говорит»: голоса со своим цветом и местом в кадре
function Speakers(props: { layer: Layer }): JSX.Element {
  const l = props.layer
  const list: Speaker[] = l.speakers ?? []
  const doc = bus.getDocument()
  // над чем можно поставить реплики: всё, что в кадре, кроме монтажа, звука и самих субтитров
  const hosts = doc.layers.filter((x) => !x.trackClip && x.kind !== 'audio' && x.kind !== 'captions' && x.kind !== 'camera')
  const save = (next: Speaker[]): void => bus.dispatch({ type: 'captions.speakers', payload: { id: l.id, speakers: next } })
  const set = (i: number, patch: Partial<Speaker>): void => save(list.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  const start = (): void => save([{ name: 'Я', color: l.color ?? SPEAKER_COLORS[0] }, nextSpeaker([{ name: 'Я', color: l.color ?? SPEAKER_COLORS[0] }])])
  return (
    <>
      <div className="sep">Кто говорит</div>
      {list.length === 0 ? (
        <button type="button" className="mini-btn" onClick={start} title="У каждого голоса свой цвет и своё место: например, реплики друга — над его персонажем">
          Разные голоса
        </button>
      ) : (
        <div className="cap-voices">
          {list.map((s, i) => (
            <div key={i} className="cap-voice">
              <input type="color" value={s.color ?? l.color ?? '#ffffff'} onChange={(e) => set(i, { color: e.target.value })} aria-label={`Цвет: ${s.name}`} />
              <input
                className="cap-voice-name"
                defaultValue={s.name}
                aria-label="Имя голоса"
                onBlur={(e) => e.target.value.trim() !== s.name && set(i, { name: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
              <select
                className="field-select"
                value={s.at ?? ''}
                title="Где стоят реплики: на месте субтитров или над слоем — персонажем со слежением, связкой, ником"
                onChange={(e) => set(i, { at: e.target.value || undefined, x: undefined, y: undefined })}
              >
                <option value="">{s.x != null ? 'В своей точке' : 'На месте'}</option>
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    Над «{h.name}»
                  </option>
                ))}
              </select>
              {i > 0 ? (
                <button type="button" className="cap-del" title="Убрать голос: его реплики станут основными" aria-label={`Убрать голос ${s.name}`} onClick={() => save(list.filter((_, k) => k !== i))}>
                  <Icon name="close" size={11} />
                </button>
              ) : (
                <span className="cap-del-gap" />
              )}
            </div>
          ))}
          <div className="cap-voice-ops">
            {list.length < MAX_SPEAKERS && (
              <button type="button" className="mini-btn" onClick={() => save([...list, nextSpeaker(list)])}>
                + Голос
              </button>
            )}
            <button type="button" className="mini-btn" onClick={() => bus.dispatch({ type: 'captions.speakers', payload: { id: l.id } })} title="Все реплики снова одного цвета и на одном месте">
              Один голос
            </button>
          </div>
          <div className="cap-hint">Кто говорит реплику — цветная точка слева от неё в списке ниже</div>
        </div>
      )}
    </>
  )
}
