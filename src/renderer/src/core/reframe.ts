// «Авто-кадр»: клип шире (или выше) кадра ведётся за действием — где в записи больше всего движения, туда и смотрит
// кадр, плавно, как оператор. Результат — обычные ключи позиции: их видно на шкале и можно поправить руками.
import { bus } from './appBus'
import { computeFit, layerSize } from './renderer'
import { loadVideos } from './video'
import { playableUrl } from './video'
import { layerOut } from './scenes'
import { speedOf, type Layer } from './document'
import { frameAt } from './follow'

const W = 96 // ширина кадра для подсчёта движения

// Сглаживание туда и обратно: без запаздывания, рывки движения превращаются в плавный проход камеры
function smooth(a: number[], k: number): number[] {
  const f = [...a]
  for (let i = 1; i < f.length; i++) f[i] = f[i - 1] + (f[i] - f[i - 1]) * k
  for (let i = f.length - 2; i >= 0; i--) f[i] = f[i + 1] + (f[i] - f[i + 1]) * k
  return f
}

export async function autoReframe(id: string, onProgress?: (p: number) => void): Promise<{ keys: number; axis: 'x' | 'y'; moving: number; peak: number }> {
  let doc = bus.getDocument()
  let l = doc.layers.find((x) => x.id === id) as Layer | undefined
  if (!l || l.kind !== 'video' || !l.src) throw new Error('авто-кадр — для видео-клипа')
  await loadVideos(doc, { ids: [id] })
  doc = bus.getDocument()
  l = doc.layers.find((x) => x.id === id)!
  const size = layerSize(l)
  if (!size.w || !size.h) throw new Error('файл ещё не открылся')
  // клип должен закрывать кадр без полей — иначе вести нечего
  const fit = computeFit(doc, id, 'cover')
  if (!fit) throw new Error('файл ещё не открылся')
  const sw = size.w * fit.scale
  const sh = size.h * fit.scale
  const axis: 'x' | 'y' = sw - doc.width >= sh - doc.height ? 'x' : 'y'
  const spare = axis === 'x' ? sw - doc.width : sh - doc.height
  if (spare < 4) throw new Error('клип и кадр одной формы — вести некуда. Авто-кадр нужен, когда запись шире или выше кадра')

  const inP = l.inPoint ?? 0
  const out = layerOut(l, doc.duration)
  const len = out - inP
  const step = Math.max(0.2, len / 300)
  const times: number[] = []
  for (let t = inP; t < out; t += step) times.push(t)
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.preload = 'auto'
  v.src = await playableUrl(l.src as string)
  await new Promise<void>((res, rej) => {
    v.onloadeddata = () => res()
    v.onerror = () => rej(new Error('файл не читается'))
  })
  const H = Math.max(1, Math.round((W * v.videoHeight) / Math.max(1, v.videoWidth)))
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d', { willReadFrequently: true })!
  let prev: Float32Array | null = null
  const centers: number[] = []
  let last = 0.5
  let moving = 0
  let peak = 0
  for (let i = 0; i < times.length; i++) {
    const src = (times[i] - (l.clipStart ?? inP)) * speedOf(l) + (l.trim ?? 0)
    await frameAt(v, Math.max(0, src))
    g.drawImage(v, 0, 0, W, H)
    const d = g.getImageData(0, 0, W, H).data
    const cur = new Float32Array(W * H)
    for (let p = 0; p < cur.length; p++) cur[p] = d[p * 4] * 0.3 + d[p * 4 + 1] * 0.59 + d[p * 4 + 2] * 0.11
    if (prev) {
      // энергия движения по столбцам (или строкам); края (интерфейс игры, рамки) весят меньше
      const n = axis === 'x' ? W : H
      const e = new Float32Array(n)
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const m = Math.abs(cur[y * W + x] - prev[y * W + x])
          if (m > 12) e[axis === 'x' ? x : y] += m
        }
      let sum = 0
      let mom = 0
      for (let k = 0; k < n; k++) {
        const w = 1 - Math.abs(k / (n - 1) - 0.5) * 0.6
        sum += e[k] * w
        mom += e[k] * w * (k / (n - 1))
      }
      // мало движения — кадр стоит, где стоял
      peak = Math.max(peak, sum)
      if (sum > W * H * 0.6) {
        last = last + (mom / sum - last) * 0.7
        moving++
      }
    }
    centers.push(last)
    prev = cur
    onProgress?.((i + 1) / times.length)
  }
  v.removeAttribute('src')
  v.load()
  if (centers.length) centers[0] = centers[Math.min(1, centers.length - 1)]
  // плавность ~0,7 с: камера не дёргается, но и не отстаёт от действия
  const sm = smooth(centers, Math.min(0.9, step / 0.7))
  const full = axis === 'x' ? sw : sh
  const frame = axis === 'x' ? doc.width : doc.height
  const lo = frame - full / 2
  const hi = full / 2
  const pos = sm.map((u) => Math.max(lo, Math.min(hi, frame / 2 - (u - 0.5) * full)))
  // ключ раз в ~0,5 с и только там, где кадр заметно сдвинулся
  const every = Math.max(1, Math.round(0.5 / step))
  bus.beginTransaction()
  let keys = 0
  try {
    bus.apply({ type: 'layer.fit', payload: { id, ...fit } })
    bus.apply({ type: 'key.clear', payload: { id, prop: axis } })
    let put = Number.NaN
    for (let i = 0; i < pos.length; i += every) {
      const p = Math.round(pos[i] * 10) / 10
      const lastOne = i + every >= pos.length
      if (Number.isNaN(put) || Math.abs(p - put) > frame * 0.004 || lastOne) {
        bus.apply({ type: 'key.set', payload: { id, prop: axis, t: +times[i].toFixed(3), v: p } })
        put = p
        keys++
      }
    }
  } finally {
    bus.endTransaction()
  }
  return { keys, axis, moving: Math.round((moving / Math.max(1, times.length - 1)) * 100), peak: Math.round(peak) }
}
