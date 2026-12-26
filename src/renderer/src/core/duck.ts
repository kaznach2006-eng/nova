// Приглушение музыки под голос: пока слышно другой звук (голос, видео), полоса с layer.duck играет тише.
// Громкость других дорожек берём из тех же пиков, что и волна на таймлайне.
import type { Layer, NovaDocument, Scene } from './document'
import { flattenMedia, gainAt, type MediaInstance } from './scenes'
import { PEAK_RATE, peaksNow, peaksOf, type Peaks } from './waveform'

export const DUCK_RATE = 50 // отсчётов кривой в секунду
const HOLD = 0.4 // паузы короче не возвращают музыку: иначе она дышит между словами
const ATTACK = 0.15 // музыка уходит заранее, к первому слову уже тише
const RELEASE = 0.5

const ducks = (v: MediaInstance): boolean => v.layer.kind === 'audio' && !!v.layer.duck
const voices = (media: MediaInstance[]): MediaInstance[] => media.filter((v) => !ducks(v) && v.volume > 0)

// Порог «здесь звучит»: доля от громких мест самой записи, чтобы тихий микрофон тоже считался
const floors = new WeakMap<Peaks, number>()
function floorOf(p: Peaks): number {
  let f = floors.get(p)
  if (f === undefined) {
    f = Math.max(0.02, 0.2 * (p.data.slice().sort()[Math.floor(p.data.length * 0.95)] ?? 0))
    floors.set(p, f)
  }
  return f
}

// Кривая 0..1 по времени ролика: 1 — звучит голос. null — приглушать нечего.
let last: { layers: Layer[]; scenes?: Scene[]; duration: number; ready: number; curve: Float32Array | null } | null = null
export function duckCurve(doc: NovaDocument, media = flattenMedia(doc)): Float32Array | null {
  if (!media.some(ducks)) return null
  const heard = voices(media).flatMap((v) => {
    const peaks = peaksNow(v.layer.src as string, v.layer.audioTrack)
    return peaks ? [{ v, peaks, floor: floorOf(peaks) }] : []
  })
  if (
    last &&
    last.layers === doc.layers &&
    last.scenes === doc.scenes &&
    last.duration === doc.duration &&
    last.ready === heard.length
  )
    return last.curve
  const n = Math.ceil(doc.duration * DUCK_RATE) + 1
  const c = new Float32Array(n)
  for (const { v, peaks, floor } of heard) {
    const to = Math.min(n - 1, Math.floor(v.end * DUCK_RATE))
    for (let i = Math.max(0, Math.ceil(v.start * DUCK_RATE)); i <= to; i++) {
      const t = i / DUCK_RATE
      const a = Math.max(0, Math.floor((t - v.shift) * v.rate * PEAK_RATE))
      const b = Math.max(a + 1, Math.ceil((t + 1 / DUCK_RATE - v.shift) * v.rate * PEAK_RATE))
      for (let k = a; k < b && k < peaks.data.length; k++) {
        if (peaks.data[k] < floor) continue
        if (gainAt(v, t) > 0.05) c[i] = 1
        break
      }
    }
  }
  // короткие паузы закрываем, края делаем плавными
  let seen = -Infinity
  for (let i = 0; i < n; i++) {
    if (!c[i]) continue
    if (i - seen <= HOLD * DUCK_RATE) c.fill(1, seen, i)
    seen = i
  }
  for (let i = 1; i < n; i++) c[i] = Math.max(c[i], c[i - 1] - 1 / (RELEASE * DUCK_RATE))
  for (let i = n - 2; i >= 0; i--) c[i] = Math.max(c[i], c[i + 1] - 1 / (ATTACK * DUCK_RATE))
  last = { layers: doc.layers, scenes: doc.scenes, duration: doc.duration, ready: heard.length, curve: c }
  return c
}

// Множитель громкости слоя в момент t
export function duckAt(curve: Float32Array | null, duck: number | undefined, t: number): number {
  if (!curve || !duck) return 1
  const x = Math.max(0, Math.min(curve.length - 1, t * DUCK_RATE))
  const i = Math.floor(x)
  const c = curve[i] + ((curve[i + 1] ?? curve[i]) - curve[i]) * (x - i)
  return 1 - duck * c
}

export const levelAt = (v: MediaInstance, curve: Float32Array | null, t: number): number =>
  gainAt(v, t) * (ducks(v) ? duckAt(curve, v.layer.duck, t) : 1)

// Дочитать громкость всех дорожек, от которых зависит приглушение
export async function loadDuck(doc: NovaDocument): Promise<void> {
  const media = flattenMedia(doc)
  if (!media.some(ducks)) return
  await Promise.all(voices(media).map((v) => peaksOf(v.layer.src as string, v.layer.audioTrack)))
}
