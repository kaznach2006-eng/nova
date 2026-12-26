// «Автоцвет»: тоновые кривые по кадру под плейхедом — тёмная запись вытягивается, серая получает контраст,
// цветной оттенок от фонарей чуть выравнивается. Кадр берём из файла (без уже наложенных правок), считаем по гистограмме.
import { bus } from './appBus'
import { mediaPath, mediaUrl } from '../../../shared/media'
import { getTrackClips } from './track'
import { speedOf, type ColorCurves, type CurvePoints, type Layer } from './document'

const pct = (h: Uint32Array, total: number, q: number): number => {
  let acc = 0
  for (let i = 0; i < 256; i++) {
    acc += h[i]
    if (acc >= q * total) return i
  }
  return 255
}
const r0 = (v: number): number => Math.round(Math.max(0, Math.min(255, v)))

async function pixels(src: string): Promise<ImageData> {
  const img = new Image()
  img.src = src
  await img.decode()
  const k = Math.min(1, 480 / Math.max(img.width, img.height)) // для гистограммы хватает 480 px
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.width * k))
  c.height = Math.max(1, Math.round(img.height * k))
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0, c.width, c.height)
  return g.getImageData(0, 0, c.width, c.height)
}

// Кривые по картинке: чёрная и белая точки по 0,5% и 99,5%, середина — к средней яркости ~0,45, каналы — к нейтрали
export function curvesFor(data: ImageData, strength = 1): ColorCurves {
  const hl = new Uint32Array(256)
  const hc = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const d = data.data
  let n = 0
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2])
    hl[y]++
    hc[0][d[i]]++
    hc[1][d[i + 1]]++
    hc[2][d[i + 2]]++
    n++
  }
  const lo = pct(hl, n, 0.005)
  const hi = Math.max(lo + 32, pct(hl, n, 0.995))
  const mid = pct(hl, n, 0.5)
  const s = Math.max(0, Math.min(1, strength))
  // растяжка не сильнее, чем в 2,2 раза: в тёмной записи шум, вытягивать его целиком нельзя
  const black = r0(lo * s * 0.9)
  const white = r0(255 - (255 - Math.max(hi, black + 255 / 2.2)) * s)
  const midIn = r0(black + ((mid - black) / Math.max(1, white - black)) * (white - black))
  const want = 0.45 * 255
  const midOut = r0(midIn + (Math.min(want, midIn * 1.5) - midIn) * s * (midIn < want ? 1 : 0.4))
  const rgb: CurvePoints = [
    [0, 0],
    [black, 0],
    [Math.max(black + 1, Math.min(white - 1, midIn)), Math.max(1, Math.min(254, midOut))],
    [white, 255],
    [255, 255]
  ]
  const uniq = (pts: CurvePoints): CurvePoints => pts.filter((p, i) => i === 0 || p[0] > pts[i - 1][0])
  const out: ColorCurves = { rgb: uniq(rgb) }
  // баланс белого: только сильный оттенок и совсем чуть-чуть (±6) — тёплый свет ночных фонарей это атмосфера, а не ошибка
  const means = hc.map((h) => {
    let sum = 0
    let cnt = 0
    for (let v = 64; v < 250; v++) {
      sum += v * h[v]
      cnt += h[v]
    }
    return cnt ? sum / cnt : 128
  })
  const grey = (means[0] + means[1] + means[2]) / 3
  ;(['r', 'g', 'b'] as const).forEach((ch, i) => {
    const shift = Math.max(-6, Math.min(6, (grey - means[i]) * 0.25 * s))
    if (Math.abs(grey - means[i]) > 14 && Math.abs(shift) >= 2) out[ch] = [[0, 0], [128, r0(128 + shift)], [255, 255]]
  })
  return out
}

export async function autoColor(id: string, strength = 1, t = bus.getDocument().time): Promise<ColorCurves> {
  const l = bus.getDocument().layers.find((x) => x.id === id) as Layer | undefined
  if (!l) throw new Error(`нет слоя ${id}`)
  const path = mediaPath(l.src ?? '')
  if (!path || !['video', 'image'].includes(l.kind)) throw new Error('автоцвет — для клипа или картинки с файлом')
  let src = l.src as string
  if (l.kind === 'video') {
    const inP = l.inPoint ?? 0
    const at = Math.min(Math.max(t, inP), (l.outPoint ?? inP + 1) - 0.01)
    const png = await window.novaStill?.grab(path, (at - (l.clipStart ?? inP)) * speedOf(l) + (l.trim ?? 0))
    if (!png) throw new Error('автоцвет работает только в приложении Nova')
    src = mediaUrl(png)
  }
  const curves = curvesFor(await pixels(src), strength)
  bus.dispatch({ type: 'layer.curves', payload: { id, curves } })
  return curves
}

// Автоцвет всем клипам монтажа с записью — каждому по его среднему кадру. Одна отмена
export async function autoColorAll(strength = 1): Promise<number> {
  const clips = getTrackClips(bus.getDocument()).filter((c) => (c.kind === 'video' || c.kind === 'image') && mediaPath(c.src ?? ''))
  if (!clips.length) throw new Error('в монтаже нет клипов с записью')
  bus.beginTransaction()
  try {
    for (const c of clips) await autoColor(c.id, strength, ((c.inPoint ?? 0) + (c.outPoint ?? 0)) / 2)
  } finally {
    bus.endTransaction()
  }
  return clips.length
}
