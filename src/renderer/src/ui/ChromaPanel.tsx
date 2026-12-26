// «Хромакей»: убрать зелёный (или любой одноцветный) фон у видео или фото
import type { JSX } from 'react'
import { bus } from '../core/appBus'
import type { ChromaKey, Layer } from '../core/document'
import { DEFAULT_KEY, edgeColor, layerSource } from '../core/chroma'

export function ChromaPanel(props: { layer: Layer; onError: (text: string) => void }): JSX.Element {
  const { layer } = props
  const key = layer.key
  const set = (k: ChromaKey | undefined): void => bus.dispatch({ type: 'layer.key', payload: { id: layer.id, key: k } })
  const live = (k: ChromaKey): void => bus.apply({ type: 'layer.key', payload: { id: layer.id, key: k } })
  const pick = (): void => {
    const s = layerSource(layer)
    if (!s) return props.onError('кадр ещё не загрузился — поставь плейхед на клип и попробуй снова')
    set({ ...DEFAULT_KEY, ...key, color: edgeColor(s.src, s.w, s.h) })
  }
  const slider = (name: string, prop: 'tol' | 'soft', title: string): JSX.Element => (
    <label className="field" title={title}>
      <span>{name}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={key?.[prop] ?? 0}
        onPointerDown={() => bus.beginTransaction()}
        onPointerUp={() => bus.endTransaction()}
        onChange={(e) => key && live({ ...key, [prop]: Number(e.target.value) })}
      />
      <span className="field-num">{Math.round((key?.[prop] ?? 0) * 100)}</span>
    </label>
  )
  if (!key)
    return (
      <div className="chroma">
        <button type="button" className="btn sm" onClick={pick} title="Цвет фона берётся с краёв кадра — там обычно чистый зелёный экран">
          Убрать фон по цвету краёв
        </button>
        <button type="button" className="btn sm" onClick={() => set({ ...DEFAULT_KEY, color: '#00b140' })} title="Стандартный зелёный экран">
          Зелёный экран
        </button>
      </div>
    )
  return (
    <div className="chroma">
      <label className="field" title="Цвет, который станет прозрачным">
        <span>Цвет фона</span>
        <input type="color" value={key.color} onChange={(e) => set({ ...key, color: e.target.value })} />
        <button type="button" className="mini-btn" onClick={pick} title="Взять заново с краёв кадра">
          С краёв
        </button>
      </label>
      {slider('Порог', 'tol', 'Насколько далёкие от цвета фона оттенки тоже убирать. Мало — остаётся каёмка фона, много — съедает персонажа')}
      {slider('Мягкость', 'soft', 'Ширина плавного края: волосы и движение без «лесенки»')}
      <label className="field" title="Зелёный отсвет фона на коже и одежде по краям">
        <span>Убрать отсвет</span>
        <input type="checkbox" checked={key.spill !== false} onChange={(e) => set({ ...key, spill: e.target.checked })} />
      </label>
      <button type="button" className="mini-btn" onClick={() => set(undefined)}>
        Выключить хромакей
      </button>
    </div>
  )
}
