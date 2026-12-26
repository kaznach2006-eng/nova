// Линия громкости поверх полосы: тащишь линию — меняется весь звук, точки задают громкость по времени.
import { useEffect, useState } from 'react'
import { hasKeys, sampleProp } from '../core/anim'
import type { Keyframe, Layer } from '../core/document'
import { peaksNow, peaksOf } from '../core/waveform'

// 100 % посередине полосы, 200 % у верхнего края; поля сверху и снизу оставляют место точке
export const VOLUME_SPAN = 0.84
const top = (v: number): number => 92 - Math.max(0, Math.min(2, v)) * 50 * VOLUME_SPAN

export function VolumeLine(props: {
  layer: Layer
  from: number // начало и длина полосы, секунды ролика
  length: number
  pps: number
  onLine: (e: React.MouseEvent) => void
  onPoint: (e: React.MouseEvent, k: Keyframe) => void
  onAdd: (e: React.MouseEvent) => void
  onRemove: (k: Keyframe) => void
}): JSX.Element | null {
  const { layer: l, from, length, pps } = props
  const [loud, setLoud] = useState(() => l.kind === 'audio' || !!peaksNow(l.src as string, l.audioTrack))
  useEffect(() => {
    let alive = true
    if (l.kind !== 'audio') void peaksOf(l.src as string, l.audioTrack).then((p) => alive && setLoud(!!p))
    return () => {
      alive = false
    }
  }, [l.src, l.kind, l.audioTrack])
  if (!loud) return null

  const w = length * pps
  const keys = l.keys?.volume ?? []
  const level = (t: number): number => (hasKeys(l, 'volume') ? sampleProp(l, 'volume', t) : l.volume ?? 1)
  // между точками с плавностью линия гнётся, поэтому там берём промежуточные значения
  const times = [from]
  keys.forEach((k, i) => {
    times.push(k.t)
    const next = keys[i + 1]
    if (next && (k.ease || k.bezier)) for (let n = 1; n < 12; n++) times.push(k.t + ((next.t - k.t) * n) / 12)
  })
  times.push(from + length)
  const d = times
    .filter((t) => t >= from && t <= from + length)
    .map((t, i) => `${i ? 'L' : 'M'}${((t - from) * pps).toFixed(1)} ${top(level(t)).toFixed(2)}`)
    .join('')

  return (
    <>
      <svg className="vol-line" width={w} viewBox={`0 0 ${w} 100`} preserveAspectRatio="none" aria-hidden="true">
        <path d={d} className="vol-ink" vectorEffect="non-scaling-stroke" />
        <path d={d} className="vol-hit" vectorEffect="non-scaling-stroke" onMouseDown={props.onLine} onDoubleClick={props.onAdd}>
          <title>{'Громкость. Тащи вверх или вниз; двойной клик — точка'}</title>
        </path>
      </svg>
      {keys.map((k) =>
        k.t < from - 1e-4 || k.t > from + length + 1e-4 ? null : (
          <span
            key={k.t}
            className={`vol-dot ${(k.t - from) * pps > w - 48 ? 'tail' : ''} ${k.v < 0.6 ? 'low' : ''}`}
            style={{ left: (k.t - from) * pps, top: `${top(k.v)}%` }}
            title={`Громкость ${Math.round(k.v * 100)}% на ${k.t.toFixed(2)} с\nТащи в любую сторону; двойной клик — удалить`}
            onMouseDown={(e) => props.onPoint(e, k)}
            onDoubleClick={(e) => {
              e.stopPropagation()
              props.onRemove(k)
            }}
          >
            <b>{Math.round(k.v * 100)}%</b>
          </span>
        )
      )}
    </>
  )
}
