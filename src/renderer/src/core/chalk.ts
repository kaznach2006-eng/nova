// Мел и бумага для сцены «Бумага»: мятый лист со светом сбоку и линии от руки.
// Линия каждую восьмую долю секунды перерисована чуть иначе — так дрожит рисованная покадровая анимация.
type Ctx = CanvasRenderingContext2D
export type Pt = [number, number]

const hash = (x: number, y: number): number => {
  const n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  const m = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((m ^ (m >>> 16)) >>> 0) / 4294967296
}
function noise(x: number, y: number): number {
  const [xi, yi] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [x - xi, y - yi]
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)]
  const top = hash(xi, yi) * (1 - u) + hash(xi + 1, yi) * u
  const low = hash(xi, yi + 1) * (1 - u) + hash(xi + 1, yi + 1) * u
  return top * (1 - v) + low * v
}

// Лист: рельеф из заломов и волокон, свет падает сверху слева. Считается один раз на размер кадра
export function paper(g: Ctx, w: number, h: number): void {
  const k = Math.min(1, 1400 / Math.max(w, h))
  const [pw, ph] = [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))]
  const s = 1000 / Math.max(pw, ph) // рисунок одинаков при любом размере кадра
  const high = new Float32Array(pw * ph)
  // заломы: прямые через весь лист, у каждой одна сторона выше другой
  const folds = Array.from({ length: 14 }, (_, i) => {
    const a = hash(i, 71) * Math.PI
    return { nx: Math.cos(a), ny: Math.sin(a), d: (hash(i, 13) - 0.5) * 900, deep: 0.8 + hash(i, 29) * 1.5, wide: 5 + hash(i, 41) * 16 }
  })
  for (let y = 0; y < ph; y++)
    for (let x = 0; x < pw; x++) {
      const [X, Y] = [x * s, y * s]
      let v = noise(X / 130, Y / 130) * 9 + noise(X / 46 + 9, Y / 46) * 3.2 + noise(X / 15, Y / 15 + 5) * 0.8 + noise(X / 2.2, Y / 5) * 0.34 + hash(x, y) * 0.24
      const [cx, cy] = [X - (pw * s) / 2, Y - (ph * s) / 2]
      for (const f of folds) {
        const far = Math.abs(cx * f.nx + cy * f.ny - f.d + (noise(X / 60 + f.d, Y / 60) - 0.5) * 26)
        if (far < f.wide * 3) v -= f.deep * Math.exp(-far / f.wide) * 3 * noise(X / 90 + f.d, Y / 90)
      }
      high[y * pw + x] = v
    }
  const c = document.createElement('canvas')
  c.width = pw
  c.height = ph
  const b = c.getContext('2d') as Ctx
  const px = b.createImageData(pw, ph)
  for (let y = 0; y < ph; y++)
    for (let x = 0; x < pw; x++) {
      const i = y * pw + x
      const dx = high[Math.min(ph * pw - 1, x + 1 < pw ? i + 1 : i)] - high[i]
      const dy = high[y + 1 < ph ? i + pw : i] - high[i]
      const light = (dx * 0.8 + dy) / s
      const v = 1 + Math.max(-0.6, Math.min(1.1, light * 1.15))
      px.data[i * 4] = 43 * v
      px.data[i * 4 + 1] = 40 * v
      px.data[i * 4 + 2] = 37 * v
      px.data[i * 4 + 3] = 255
    }
  b.putImageData(px, 0, 0)
  g.imageSmoothingQuality = 'high'
  g.drawImage(c, 0, 0, w, h)
}

// Крошка мела: дырочки в линии
let crumb: HTMLCanvasElement | null = null
function crumbs(): HTMLCanvasElement {
  if (crumb) return crumb
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d') as Ctx
  const px = g.createImageData(256, 256)
  for (let i = 0; i < 65536; i++) {
    const [x, y] = [i % 256, i >> 8]
    const v = noise(x / 2.1, y / 2.1) * 0.65 + hash(x, y) * 0.35
    px.data[i * 4 + 3] = v > 0.5 ? Math.min(255, (v - 0.5) * 1500) : 0
  }
  g.putImageData(px, 0, 0)
  return (crumb = c)
}

export interface Stroke {
  pts: Pt[]
  size: number // толщина, px
  color: string
  part: number // какая доля уже нарисована
  seed: number
}

// Рука ведёт неровно: точки сглажены и сдвинуты, нажим меняется
function line(g: Ctx, s: Stroke, tick: number): void {
  if (s.part <= 0) return
  const all: Pt[] = []
  for (let i = 0; i < s.pts.length - 1; i++) {
    const [a, b] = [s.pts[i], s.pts[i + 1]]
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (s.size * 1.1)))
    for (let k = 0; k < n; k++) all.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  all.push(s.pts[s.pts.length - 1])
  const upto = Math.max(1, Math.floor((all.length - 1) * Math.min(1, s.part)))
  g.strokeStyle = s.color
  g.lineCap = 'round'
  const at = (i: number, side: number): Pt => {
    const slow = i / 17 + s.seed * 31
    const quick = i / 3.1 + s.seed * 17 + tick * 9.7
    const j = (noise(slow, side) - 0.5) * s.size * 2.4 + (noise(quick, side + 3) - 0.5) * s.size * 0.75
    return [all[i][0] + j, all[i][1] + (noise(slow, side + 7) - 0.5) * s.size * 2.4 + (noise(quick, side + 11) - 0.5) * s.size * 0.75]
  }
  for (let i = 0; i < upto; i++) {
    const press = 0.55 + 0.75 * noise(i / 9 + s.seed * 5, tick * 0.6)
    g.globalAlpha = 0.72 + 0.28 * press
    g.lineWidth = s.size * press
    g.beginPath()
    g.moveTo(...at(i, 1))
    g.lineTo(...at(i + 1, 1))
    g.stroke()
  }
  g.globalAlpha = 1
}

const ink = document.createElement('canvas')
// Все линии сразу: общий слой, из него выбита крошка, поэтому сквозь мел видна бумага
export function chalk(g: Ctx, w: number, h: number, u: number, strokes: Stroke[], t: number): void {
  const tick = Math.floor(t * 8 + 1e-4) % 3
  if (ink.width !== w || ink.height !== h) {
    ink.width = w
    ink.height = h
  }
  const i = ink.getContext('2d') as Ctx
  i.setTransform(1, 0, 0, 1, 0, 0)
  i.globalCompositeOperation = 'source-over'
  i.clearRect(0, 0, w, h)
  for (const s of strokes) line(i, s, tick)
  i.globalCompositeOperation = 'destination-out'
  const p = i.createPattern(crumbs(), 'repeat') as CanvasPattern
  p.setTransform(new DOMMatrix().translate(tick * 71, tick * 43).scale(1.5 * u))
  i.fillStyle = p
  i.globalAlpha = 0.8
  i.fillRect(0, 0, w, h)
  i.globalAlpha = 1
  g.drawImage(ink, 0, 0)
}
