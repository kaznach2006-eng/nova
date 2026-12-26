// LUT из файла .cube: цветовой образ на клип или на все клипы монтажа сразу
import { useRef, type JSX } from 'react'
import { bus } from '../core/appBus'
import type { Layer } from '../core/document'
import { lutFromText, type Lut } from '../core/lut'
import { getTrackClips } from '../core/track'

export function setLutAll(lut: Lut | undefined): number {
  const clips = getTrackClips(bus.getDocument()).filter((c) => c.kind === 'video' || c.kind === 'image')
  bus.beginTransaction()
  try {
    for (const c of clips) bus.apply({ type: 'layer.lut', payload: { id: c.id, lut } })
  } finally {
    bus.endTransaction()
  }
  return clips.length
}

export function LutPanel(props: { layer: Layer; onDone: (text: string) => void }): JSX.Element {
  const { layer } = props
  const input = useRef<HTMLInputElement>(null)
  const lut = layer.lut
  const load = async (f: File): Promise<void> => {
    try {
      const next = lutFromText(await f.text(), f.name.replace(/\.cube$/i, ''), lut?.amount ?? 1)
      bus.dispatch({ type: 'layer.lut', payload: { id: layer.id, lut: next } })
      props.onDone(`LUT «${next.name}» наложен. Вернуть — Ctrl+Z`)
    } catch (e) {
      props.onDone('LUT не открылся: ' + (e instanceof Error ? e.message : String(e)))
    }
  }
  return (
    <>
      <label className="field" title="Цветовой образ из файла .cube — как в Premiere и DaVinci">
        <span className="field-wide">LUT {lut && <span className="badge-on">{lut.name}</span>}</span>
        <button type="button" className="mini-btn" onClick={() => input.current?.click()}>
          {lut ? 'Другой' : 'Из файла'}
        </button>
        <input
          ref={input}
          type="file"
          accept=".cube"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void load(f)
          }}
        />
      </label>
      {lut && (
        <>
          <label className="field" title="Насколько сильно: 100 — как задумал автор LUT">
            <span>Сила</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={lut.amount}
              onPointerDown={() => bus.beginTransaction()}
              onPointerUp={() => bus.endTransaction()}
              onChange={(e) => bus.apply({ type: 'layer.lut', payload: { id: layer.id, lut: { ...lut, amount: Number(e.target.value) } } })}
            />
            <span className="field-num">{Math.round(lut.amount * 100)}</span>
          </label>
          <div className="spd">
            {layer.trackClip && (
              <button type="button" className="btn sm" onClick={() => props.onDone(`LUT «${lut.name}» на клипах: ${setLutAll(lut)}. Вернуть — Ctrl+Z`)}>
                Всем клипам
              </button>
            )}
            <button type="button" className="btn sm" onClick={() => bus.dispatch({ type: 'layer.lut', payload: { id: layer.id, lut: undefined } })}>
              Убрать LUT
            </button>
          </div>
        </>
      )}
    </>
  )
}
