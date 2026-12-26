// Слежение: слой едет за объектом в записи, как надпись, приклеенная к груди персонажа.
// Путь считается один раз (trackPoint) и лежит в слое: просмотр и экспорт его только читают,
// поэтому кадр зависит лишь от времени.
import type { Layer } from './document'
import { speedOf } from './document'
import { playableUrl } from './video'

// path — подряд t, x, y (время ролика и точка кадра документа); at — время, в которое слой поставили на объект
export interface Follow {
  path: number[]
  at: number
  grow?: number[] // размер объекта в каждой точке пути: слой растёт вместе с ним
  keep?: [number, number, number, number] // где может стоять центр слоя: x от, x до, y от, y до — чтобы не уехал за кадр
}

function pointAt(path: number[], t: number): [number, number] {
  const n = path.length / 3
  if (n === 0) return [0, 0]
  if (t <= path[0]) return [path[1], path[2]]
  if (t >= path[(n - 1) * 3]) return [path[(n - 1) * 3 + 1], path[(n - 1) * 3 + 2]]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (path[mid * 3] <= t) lo = mid
    else hi = mid
  }
  const [t0, t1] = [path[lo * 3], path[hi * 3]]
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0
  return [path[lo * 3 + 1] + (path[hi * 3 + 1] - path[lo * 3 + 1]) * f, path[lo * 3 + 2] + (path[hi * 3 + 2] - path[lo * 3 + 2]) * f]
}

// На сколько сдвинуть слой в момент t относительно места, где его поставили
export function followOffset(f: Follow, t: number): [number, number] {
  const [ax, ay] = pointAt(f.path, f.at)
  const [x, y] = pointAt(f.path, t)
  return [x - ax, y - ay]
}

// Во сколько раз вырос объект с момента, когда слой поставили
export function followGrow(f: Follow, t: number): number {
  if (!f.grow) return 1
  const at = (x: number): number => pointAt(sizes(f), x)[0]
  return at(t) / (at(f.at) || 1)
}

const made = new WeakMap<Follow, number[]>()
function sizes(f: Follow): number[] {
  let s = made.get(f)
  if (!s) made.set(f, (s = (f.grow as number[]).flatMap((v, i) => [f.path[i * 3], v, 0])))
  return s
}

const W = 400 // ширина кадра, в которой ищем (меньше — быстрее, больше — точнее)
const R = 28 // насколько далеко объект может уйти за кадр
const FPS = 30
const KEEP = 0.4 // сходство ниже этого — объект потерян

// Кадр записи по трём каналам: в сером жёлтое на снегу сливается с фоном, а по цвету видно сразу
type Frame = { d: Float32Array; w: number; h: number }

function frameOf(ctx: CanvasRenderingContext2D, w: number, h: number): Frame {
  const px = ctx.getImageData(0, 0, w, h).data
  const d = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    d[i * 3] = px[i * 4]
    d[i * 3 + 1] = px[i * 4 + 1]
    d[i * 3 + 2] = px[i * 4 + 2]
  }
  return { d, w, h }
}

// Сравнение образца полуразмером P с кадром (P — по размеру объекта: мелкий образец не держит бегущее тело)
function matcher(P: number) {
  const SIDE = 2 * P + 1
  const AREA = SIDE * SIDE
  const inside = (g: Frame, x0: number, y0: number): boolean => x0 >= 0 && y0 >= 0 && x0 + SIDE <= g.w && y0 + SIDE <= g.h
  
  // Образец вокруг точки: каналы отдельно, среднее вычтено по каждому, длина — единица
  function patch(g: Frame, cx: number, cy: number): Float32Array | null {
    const x0 = Math.round(cx) - P
    const y0 = Math.round(cy) - P
    if (!inside(g, x0, y0)) return null
    const out = new Float32Array(AREA * 3)
    for (let y = 0; y < SIDE; y++)
      for (let x = 0; x < SIDE; x++) for (let c = 0; c < 3; c++) out[(y * SIDE + x) * 3 + c] = g.d[((y0 + y) * g.w + x0 + x) * 3 + c]
    return normalize(out)
  }
  
  function normalize(a: Float32Array): Float32Array | null {
    const m = [0, 0, 0]
    for (let i = 0; i < a.length; i++) m[i % 3] += a[i]
    for (let c = 0; c < 3; c++) m[c] /= AREA
    let e = 0
    for (let i = 0; i < a.length; i++) {
      a[i] -= m[i % 3]
      e += a[i] * a[i]
    }
    if (e < a.length * 4) return null // ровное место: следить не за что
    const k = 1 / Math.sqrt(e)
    for (let i = 0; i < a.length; i++) a[i] *= k
    return a
  }
  
  // Сходство образца с местом кадра, где левый верхний угол в (x0, y0): от −1 до 1
  function likeness(g: Frame, tmpl: Float32Array, x0: number, y0: number): number {
    if (!inside(g, x0, y0)) return -2
    let s0 = 0, s1 = 0, s2 = 0, q = 0, dot = 0, t0 = 0, t1 = 0, t2 = 0
    for (let y = 0; y < SIDE; y++) {
      let o = ((y0 + y) * g.w + x0) * 3
      let k = y * SIDE * 3
      for (let x = 0; x < SIDE; x++, o += 3, k += 3) {
        const a = g.d[o], b = g.d[o + 1], c = g.d[o + 2]
        s0 += a; s1 += b; s2 += c
        q += a * a + b * b + c * c
        dot += a * tmpl[k] + b * tmpl[k + 1] + c * tmpl[k + 2]
        t0 += tmpl[k]; t1 += tmpl[k + 1]; t2 += tmpl[k + 2]
      }
    }
    // у образца среднее уже вычтено (t≈0), поэтому скалярное произведение не зависит от среднего места
    const e = q - (s0 * s0 + s1 * s1 + s2 * s2) / AREA
    return e > 0 ? (dot - (s0 * t0 + s1 * t1 + s2 * t2) / AREA) / Math.sqrt(e) : -2
  }
  
  // Лучшее совпадение рядом с (px, py): сперва через пиксель, потом точно вокруг лучшего, потом доли пикселя
  function search(g: Frame, tmpl: Float32Array, px: number, py: number, r: number): [number, number, number] {
    const cx = Math.round(px) - P
    const cy = Math.round(py) - P
    let best = -2
    let bx = 0
    let by = 0
    for (let dy = -r; dy <= r; dy += 2)
      for (let dx = -r; dx <= r; dx += 2) {
        const c = likeness(g, tmpl, cx + dx, cy + dy)
        if (c > best) [best, bx, by] = [c, dx, dy]
      }
    const near = new Map<string, number>()
    const at = (dx: number, dy: number): number => {
      const key = dx + ',' + dy
      let v = near.get(key)
      if (v === undefined) near.set(key, (v = likeness(g, tmpl, cx + dx, cy + dy)))
      return v
    }
    for (let pass = 0; pass < 4; pass++) {
      let moved = false
      for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
        const c = at(bx + ox, by + oy)
        if (c > best) {
          ;[best, bx, by] = [c, bx + ox, by + oy]
          moved = true
        }
      }
      if (!moved) break
    }
    const sub = (a: number, b: number, c: number): number => {
      const d = a - 2 * b + c
      return d < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0
    }
    return [cx + P + bx + sub(at(bx - 1, by), best, at(bx + 1, by)), cy + P + by + sub(at(bx, by - 1), best, at(bx, by + 1)), best]
  }
  return { patch, normalize, search }
}

// Точка документа → пиксель кадра записи и обратно (слой видео без наклона в пространстве)
function mapping(layer: Layer, vw: number, vh: number, k: number) {
  const a = (layer.rotation * Math.PI) / 180
  const [c, s] = [Math.cos(a), Math.sin(a)]
  const sc = layer.scale || 1
  return {
    toFrame: (x: number, y: number): [number, number] => {
      const lx = (x - layer.x) / sc
      const ly = (y - layer.y) / sc
      return [(c * lx + s * ly + vw / 2) * k, (-s * lx + c * ly + vh / 2) * k]
    },
    toDoc: (u: number, v: number): [number, number] => {
      const lx = u / k - vw / 2
      const ly = v / k - vh / 2
      return [layer.x + (c * lx - s * ly) * sc, layer.y + (s * lx + c * ly) * sc]
    }
  }
}

export async function frameAt(el: HTMLVideoElement, s: number): Promise<void> {
  if (Math.abs(el.currentTime - s) < 1e-4 && el.readyState >= 2) return
  await new Promise<void>((done) => {
    let left = 2
    const tick = (): void => {
      if (--left === 0) done()
    }
    el.addEventListener('seeked', tick, { once: true })
    // кадр после перемотки реально готов только к колбэку кадра; без него иногда рисуется старый
    if ('requestVideoFrameCallback' in el) el.requestVideoFrameCallback(() => tick())
    else tick()
    setTimeout(() => done(), 1500)
    el.currentTime = s
  })
}

export interface TrackResult {
  follow: Follow
  lost: number // доля кадров, где объект потерян и точка стояла на месте
}

// Проследить точку (x, y кадра документа в момент at) в видеослое на отрезке from…to
export async function trackPoint(
  video: Layer,
  x: number,
  y: number,
  at: number,
  from: number,
  to: number,
  onProgress?: (part: number) => void,
  cancelled?: () => boolean,
  size = 0 // размер объекта в пикселях документа; 0 — треть меньшей стороны кадра записи
): Promise<TrackResult> {
  if (video.kind !== 'video' || !video.src) throw new Error('следить можно только по видео')
  const el = document.createElement('video')
  el.crossOrigin = 'anonymous'
  el.muted = true
  el.preload = 'auto'
  el.src = await playableUrl(video.src)
  await new Promise<void>((ok, fail) => {
    el.addEventListener('loadeddata', () => ok(), { once: true })
    el.addEventListener('error', () => fail(new Error('запись не открылась')), { once: true })
  })
  const vw = el.videoWidth
  const vh = el.videoHeight
  const k = W / vw
  const cw = W
  const ch = Math.round(vh * k)
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  const map = mapping(video, vw, vh, k)
  const side = size > 0 ? (size / (video.scale || 1)) * k : Math.min(cw, ch) / 3
  const { patch, normalize, search } = matcher(Math.max(8, Math.min(48, Math.round(side / 2))))
  const lo = Math.max(from, video.inPoint ?? 0)
  const hi = Math.min(to, video.outPoint ?? Infinity)
  const srcOf = (t: number): number => Math.max(0, Math.min(vw && el.duration ? el.duration - 0.001 : 0, (t - (video.clipStart ?? 0)) * speedOf(video) + (video.trim ?? 0)))
  const grab = async (t: number): Promise<Frame> => {
    await frameAt(el, srcOf(t))
    ctx.drawImage(el, 0, 0, cw, ch)
    return frameOf(ctx, cw, ch)
  }
  const start = Math.max(lo, Math.min(hi, at))
  const [u0, v0] = map.toFrame(x, y)
  const g0 = await grab(start)
  const first = patch(g0, u0, v0)
  if (!first) throw new Error('в этом месте кадра не за что зацепиться: поставь слой на сам объект')
  const total = Math.max(1, Math.round((hi - lo) * FPS))
  let done = 0
  let lost = 0
  const points = new Map<number, [number, number]>([[start, [u0, v0]]])
  for (const dir of [1, -1]) {
    let tmpl: Float32Array = Float32Array.from(first)
    let [u, v] = [u0, v0]
    let [vu, vv] = [0, 0]
    for (let i = 1; ; i++) {
      const t = start + (dir * i) / FPS
      if (t > hi + 1e-6 || t < lo - 1e-6) break
      if (cancelled?.()) throw new Error('слежение отменено')
      const g = await grab(t)
      const [nu, nv, c] = search(g, tmpl, u + vu, v + vv, R)
      if (c > KEEP) {
        vu = (nu - u) * 0.7
        vv = (nv - v) * 0.7
        u = nu
        v = nv
        // образец понемногу обновляется: объект поворачивается и меняется на свету
        const now = c > 0.7 ? patch(g, u, v) : null
        if (now) {
          for (let j = 0; j < tmpl.length; j++) tmpl[j] = tmpl[j] * 0.7 + now[j] * 0.2 + first[j] * 0.1
          tmpl = normalize(tmpl) ?? tmpl
        }
      } else {
        lost++ // объект закрыли или он ушёл из кадра: точка стоит, пока не найдётся снова
        vu = vv = 0
      }
      points.set(t, [u, v])
      onProgress?.(++done / total)
    }
  }
  el.removeAttribute('src')
  el.load()
  const path: number[] = []
  for (const t of [...points.keys()].sort((a, b) => a - b)) {
    const [px, py] = map.toDoc(...(points.get(t) as [number, number]))
    path.push(+t.toFixed(4), +px.toFixed(2), +py.toFixed(2))
  }
  return { follow: { path: smooth(path), at: start }, lost: total ? lost / total : 0 }
}

// Сгладить дрожание в пиксель: скользящее среднее по 5 кадрам, концы как есть
function smooth(path: number[]): number[] {
  const n = path.length / 3
  const out = path.slice()
  for (let i = 2; i < n - 2; i++)
    for (const c of [1, 2]) {
      let s = 0
      for (let j = -2; j <= 2; j++) s += path[(i + j) * 3 + c]
      out[i * 3 + c] = +(s / 5).toFixed(2)
    }
  return out
}
