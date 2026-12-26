// Волна громкости на полосе клипа. Рисуем только видимый кусок, поэтому при любом приближении
// она чёткая, а холст не разрастается на весь ролик.
import { useEffect, useRef, useState } from 'react'
import { sampleProp } from '../core/anim'
import type { Layer } from '../core/document'
import { duckAt } from '../core/duck'
import { peaksOf, PEAK_RATE, type Peaks } from '../core/waveform'

// Холсты дорожек рисуются один раз. На видеокарте каждый стал бы отдельным слоем, и сотни их тормозили бы просмотр.
export const SOFT: CanvasRenderingContext2DSettings = { willReadFrequently: true }

export function Waveform(props: {
  src: string
  track?: number // звуковая дорожка файла
  from: number // секунда источника у левого края полосы
  pps: number // пикселей в секунде
  left: number // видимый кусок полосы, px
  right: number
  gain: number
  keyed?: { layer: Layer; t: number; pps: number } // громкость по точкам
  duck?: { curve: Float32Array | null; depth: number; t: number; pps: number } // t — время ролика у левого края
}): JSX.Element | null {
  const { src, track, from, pps, left, right, gain, keyed, duck } = props
  const ref = useRef<HTMLCanvasElement>(null)
  const [peaks, setPeaks] = useState<Peaks | null>(null)
  useEffect(() => {
    let alive = true
    setPeaks(null)
    void peaksOf(src, track).then((p) => alive && setPeaks(p))
    return () => {
      alive = false
    }
  }, [src, track])

  const width = Math.max(0, Math.ceil(right - left))
  useEffect(() => {
    const c = ref.current
    const g = c?.getContext('2d', SOFT)
    if (!c || !g || !peaks || !width) return
    const dpr = window.devicePixelRatio || 1
    const h = c.clientHeight
    c.width = Math.round(width * dpr)
    c.height = Math.round(h * dpr)
    g.scale(dpr, dpr)
    g.fillStyle = getComputedStyle(c).color
    for (let x = 0; x < width; x++) {
      const a = Math.floor((from + (left + x) / pps) * PEAK_RATE)
      const b = Math.max(a + 1, Math.ceil((from + (left + x + 1) / pps) * PEAK_RATE))
      let v = 0
      for (let i = Math.max(0, a); i < b && i < peaks.data.length; i++) v = Math.max(v, peaks.data[i])
      const base = keyed ? gain * sampleProp(keyed.layer, 'volume', keyed.t + (left + x) / keyed.pps) : gain
      const level = duck ? base * duckAt(duck.curve, duck.depth, duck.t + (left + x) / duck.pps) : base
      const bar = Math.max(1, Math.min(1, v * level) * h)
      g.fillRect(x, h - bar, 1, bar)
    }
  }, [peaks, from, pps, left, width, gain, keyed?.layer.keys?.volume, keyed?.t, duck?.curve, duck?.depth, duck?.t])

  return peaks ? <canvas ref={ref} className="wave" style={{ left, width }} aria-hidden="true" /> : null
}
