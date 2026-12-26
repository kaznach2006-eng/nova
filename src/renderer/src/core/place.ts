// Где слой окажется в кадре: привязка к другому слою, глубина, наклон, камера, дрожание.
// Всё считается матрицами; плоский случай возвращается обычными x/y/scale/rotation, поэтому
// остальной рендер про объём не знает. Настоящая перспектива — в поле _h (см. warp.ts).
import { sampleLayer } from './anim'
import type { Layer } from './document'

export type Mat3 = number[] // 3×3 по строкам: точка слоя (от его центра) → точка кадра
type Affine = number[] // 3×4 по строкам

const MAX_PARENTS = 8
const RAD = Math.PI / 180
const num = (v: number | undefined, or: number): number => (Number.isFinite(v) ? (v as number) : or)

// Поза родителя в момент привязки: от неё отсчитывается его движение, поэтому привязка ничего не сдвигает
export type Bind = Pick<Layer, 'x' | 'y' | 'scale' | 'rotation'> & Pick<Layer, 'z' | 'rotX' | 'rotY'>
export const bindOf = (l: Layer): Bind => ({
  x: l.x,
  y: l.y,
  scale: l.scale,
  rotation: l.rotation,
  z: l.z,
  rotX: l.rotX,
  rotY: l.rotY
})

function pose(b: Bind, scale = b.scale): Affine {
  const [cz, sz] = [Math.cos(b.rotation * RAD), Math.sin(b.rotation * RAD)]
  const [cx, sx] = [Math.cos(num(b.rotX, 0) * RAD), Math.sin(num(b.rotX, 0) * RAD)]
  const [cy, sy] = [Math.cos(num(b.rotY, 0) * RAD), Math.sin(num(b.rotY, 0) * RAD)]
  const s = scale
  // Ry · Rx · Rz: слой крутится в своей плоскости, потом наклоняется
  return [
    (cy * cz + sy * sx * sz) * s, (-cy * sz + sy * sx * cz) * s, sy * cx * s, b.x,
    cx * sz * s, cx * cz * s, -sx * s, b.y,
    (-sy * cz + cy * sx * sz) * s, (sy * sz + cy * sx * cz) * s, cy * cx * s, num(b.z, 0)
  ]
}

function mul(a: Affine, b: Affine): Affine {
  const o: Affine = []
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++)
      o.push(a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0))
  return o
}

// Поворот с равномерным масштабом: обратная матрица — транспонированная, делённая на масштаб²
function invert(m: Affine): Affine {
  const k = m[0] * m[0] + m[4] * m[4] + m[8] * m[8] || 1e-12
  const r = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]].map((v) => v / k)
  const t = (i: number): number => -(r[i * 3] * m[3] + r[i * 3 + 1] * m[7] + r[i * 3 + 2] * m[11])
  return [r[0], r[1], r[2], t(0), r[3], r[4], r[5], t(1), r[6], r[7], r[8], t(2)]
}

// Положение слоя в сцене со всеми его родителями
function world(layers: Layer[], l: Layer, t: number, scale = l.scale): Affine {
  let m = pose(l, scale)
  let child: Layer = l
  for (let i = 0; i < MAX_PARENTS && child.parent; i++) {
    const raw = layers.find((o) => o.id === child.parent)
    if (!raw || raw.id === l.id) break
    const at = wiggled(sampleLayer(raw, t), t)
    m = mul(mul(pose(at), invert(pose(child.bind ?? bindOf(raw)))), m)
    child = raw
  }
  return m
}

// Свёрнутая связка, в которой лежит слой (самая внешняя)
export function foldOf(layers: Layer[], l: Layer): Layer | undefined {
  let found: Layer | undefined
  let at = l
  for (let i = 0; i < MAX_PARENTS && at.parent; i++) {
    const host = layers.find((o) => o.id === at.parent)
    if (!host) break
    if (host.kind === 'null' && host.folded) found = host
    at = host
  }
  return found
}

// Слой и всё, что лежит в нём, если это свёрнутая связка
export function groupOf(layers: Layer[], id: string): Set<string> {
  const me = layers.find((l) => l.id === id)
  if (me?.kind !== 'null' || !me.folded) return new Set([id])
  return new Set(
    layers
      .filter((l) => {
        let at: Layer | undefined = l
        for (let i = 0; at && i <= MAX_PARENTS; i++) {
          if (at.id === id) return true
          const up: string | undefined = at.parent
          at = up ? layers.find((o) => o.id === up) : undefined
        }
        return false
      })
      .map((l) => l.id)
  )
}

// Станет ли слой id своим же предком, если привязать его к parent
export function parentLoops(layers: Layer[], id: string, parent: string): boolean {
  let at: string | undefined = parent
  for (let i = 0; at && i <= layers.length; i++) {
    if (at === id) return true
    at = layers.find((l) => l.id === at)?.parent
  }
  return false
}

// Плавный шум: сумма трёх несоразмерных волн. Зависит только от времени и слоя, поэтому экспорт повторит просмотр.
function noise(t: number, seed: number): number {
  return (
    Math.sin(t * 2.1 + seed * 1.7) * 0.5 + Math.sin(t * 3.7 + seed * 4.1 + 1.3) * 0.32 + Math.sin(t * 6.3 + seed * 2.9 + 0.4) * 0.18
  )
}
function wiggled(l: Layer, t: number): Layer {
  const w = l.wiggle
  if (!w || (!w.move && !w.turn)) return l
  const seed = [...l.id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 997, 7)
  const u = t * (w.speed ?? 1) * 2
  return {
    ...l,
    x: l.x + (w.move ?? 0) * noise(u, seed),
    y: l.y + (w.move ?? 0) * noise(u, seed + 31),
    rotation: l.rotation + (w.turn ?? 0) * noise(u, seed + 67)
  }
}

// Камера сцены: верхняя включённая, чьё время сейчас идёт
export function cameraAt(layers: Layer[], t: number): Layer | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]
    if (l.kind === 'camera' && l.visible !== false && t >= (l.inPoint ?? 0) - 1e-4 && t <= (l.outPoint ?? Infinity) + 1e-4) return l
  }
  return null
}

// Расстояние от камеры до плоскости кадра: слой с глубиной 0 виден в свой размер
export const lensOf = (w: number, h: number): number => Math.max(w, h) * 1.2
const NEAR = 0.05 // ближе этой доли расстояния слой уже позади камеры
const NEAR_FADE = 0.22 // и растворяется, подлетая к ней

const usesCamera = (l: Layer): boolean => !l.pinned && !l.trackClip && l.kind !== 'captions' && !l.air && !l.stage

// l — слой с уже подставленными значениями анимации на момент t
export function place(layers: Layer[], w: number, h: number, l: Layer, t: number): Layer {
  const cam = usesCamera(l) ? cameraAt(layers, t) : null
  if (!cam && !l.parent && !l.wiggle && !l.z && !l.rotX && !l.rotY) return l
  let m = world(layers, wiggled(l, t), t)
  const D = lensOf(w, h)
  let zoom = 1
  let aperture = 0
  if (cam) {
    const c = wiggled(sampleLayer(cam, t), t)
    m = mul(invert(world(layers, c, t, 1)), m)
    zoom = c.scale
    aperture = c.dof ?? 0
  } else {
    m = m.slice()
    m[3] -= w / 2
    m[7] -= h / 2
  }
  // перспектива: строка глубины делит координаты кадра
  const depth = [m[8] / D, m[9] / D, (m[11] + D) / D]
  const H: Mat3 = [
    zoom * m[0] + (w / 2) * depth[0], zoom * m[1] + (w / 2) * depth[1], zoom * m[3] + (w / 2) * depth[2],
    zoom * m[4] + (h / 2) * depth[0], zoom * m[5] + (h / 2) * depth[1], zoom * m[7] + (h / 2) * depth[2],
    ...depth
  ]
  const far = depth[2]
  if (far <= NEAR) return { ...l, opacity: 0 }
  const n = H.map((v) => v / far)
  // производные в центре слоя: его видимый размер и поворот
  const a = n[0] - n[2] * n[6]
  const b = n[1] - n[2] * n[7]
  const c = n[3] - n[5] * n[6]
  const d = n[4] - n[5] * n[7]
  const scale = Math.sqrt(Math.abs(a * d - b * c))
  const out: Layer = { ...l, x: n[2], y: n[5], scale, rotation: Math.atan2(c - b, a + d) / RAD }
  const eps = 1e-5 * Math.max(scale, 1e-3)
  if (Math.abs(n[6]) > 1e-8 || Math.abs(n[7]) > 1e-8 || Math.abs(a - d) > eps || Math.abs(b + c) > eps) out._h = n
  if (far < NEAR_FADE) out.opacity *= (far - NEAR) / (NEAR_FADE - NEAR)
  if (aperture) out.blur = (l.blur ?? 0) + aperture * Math.min(w, h) * 0.022 * Math.min(2.5, Math.abs(1 / far - 1) * 2)
  return out
}

// Матрица слоя, готового к отрисовке
export function matrixOf(l: Layer): Mat3 {
  if (l._h) return l._h
  const c = Math.cos(l.rotation * RAD) * l.scale
  const s = Math.sin(l.rotation * RAD) * l.scale
  return [c, -s, l.x, s, c, l.y, 0, 0, 1]
}

export const project = (m: Mat3, x: number, y: number): [number, number, number] => {
  const q = m[6] * x + m[7] * y + m[8]
  return [(m[0] * x + m[1] * y + m[2]) / q, (m[3] * x + m[4] * y + m[5]) / q, q]
}
