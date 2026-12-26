// LUT (.cube): цветовой образ из файла, как в Premiere и DaVinci. Таблица пересчитывается в сетку 17³ и хранится
// прямо в проекте — переезд проекта LUT не теряет, а кадр считается без ожидания файла.
import type { Layer } from './document'

export const GRID = 17
export type Lut = NonNullable<Layer['lut']>

// Разбор .cube: LUT_3D_SIZE, DOMAIN_MIN/MAX, строки «r g b» (красный меняется быстрее всех)
export function parseCube(text: string): { size: number; table: Float32Array } {
  let size = 0
  let min = [0, 0, 0]
  let max = [1, 1, 1]
  const vals: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const up = line.toUpperCase()
    if (up.startsWith('LUT_1D_SIZE')) throw new Error('это 1D-LUT, нужен 3D (.cube с LUT_3D_SIZE)')
    if (up.startsWith('LUT_3D_SIZE')) size = parseInt(line.split(/\s+/)[1], 10)
    else if (up.startsWith('DOMAIN_MIN')) min = line.split(/\s+/).slice(1, 4).map(Number)
    else if (up.startsWith('DOMAIN_MAX')) max = line.split(/\s+/).slice(1, 4).map(Number)
    else if (/^[-+\d.]/.test(line)) {
      const p = line.split(/\s+/).slice(0, 3).map(Number)
      if (p.length === 3 && p.every(Number.isFinite)) vals.push(...p.map((v, i) => (v - min[i]) / ((max[i] - min[i]) || 1)))
    }
  }
  if (size < 2 || size > 128) throw new Error('в файле нет LUT_3D_SIZE — это не 3D-LUT')
  if (vals.length !== size ** 3 * 3) throw new Error(`в таблице ${vals.length / 3} точек вместо ${size ** 3}`)
  return { size, table: Float32Array.from(vals) }
}

function sample(t: Float32Array, n: number, r: number, g: number, b: number, out: number[]): void {
  const fx = r * (n - 1)
  const fy = g * (n - 1)
  const fz = b * (n - 1)
  const x0 = Math.min(n - 2, Math.floor(fx))
  const y0 = Math.min(n - 2, Math.floor(fy))
  const z0 = Math.min(n - 2, Math.floor(fz))
  const dx = fx - x0
  const dy = fy - y0
  const dz = fz - z0
  for (let c = 0; c < 3; c++) {
    const at = (x: number, y: number, z: number): number => t[((z * n + y) * n + x) * 3 + c]
    const c00 = at(x0, y0, z0) * (1 - dx) + at(x0 + 1, y0, z0) * dx
    const c10 = at(x0, y0 + 1, z0) * (1 - dx) + at(x0 + 1, y0 + 1, z0) * dx
    const c01 = at(x0, y0, z0 + 1) * (1 - dx) + at(x0 + 1, y0, z0 + 1) * dx
    const c11 = at(x0, y0 + 1, z0 + 1) * (1 - dx) + at(x0 + 1, y0 + 1, z0 + 1) * dx
    out[c] = (c00 * (1 - dy) + c10 * dy) * (1 - dz) + (c01 * (1 - dy) + c11 * dy) * dz
  }
}

// Таблица файла → сетка 17³ байтами 0..255 (для проекта)
export function toGrid(size: number, table: Float32Array): number[] {
  const out: number[] = []
  const v = [0, 0, 0]
  for (let z = 0; z < GRID; z++)
    for (let y = 0; y < GRID; y++)
      for (let x = 0; x < GRID; x++) {
        sample(table, size, x / (GRID - 1), y / (GRID - 1), z / (GRID - 1), v)
        out.push(...v.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255)))
      }
  return out
}

// Для скорости сетка 17³ один раз раскладывается в готовую таблицу 128³ (6 МБ): на пиксель — одно чтение,
// ошибка — меньше уровня из 255. Кэш по ссылке на данные.
const Q = 128
const cache = new WeakMap<number[], Uint8ClampedArray>()
function dense(data: number[]): Uint8ClampedArray {
  let d = cache.get(data)
  if (d) return d
  const t = Float32Array.from(data, (v) => v / 255)
  d = new Uint8ClampedArray(Q * Q * Q * 3)
  const v = [0, 0, 0]
  let i = 0
  for (let b = 0; b < Q; b++)
    for (let g = 0; g < Q; g++)
      for (let r = 0; r < Q; r++) {
        sample(t, GRID, r / (Q - 1), g / (Q - 1), b / (Q - 1), v)
        d[i++] = v[0] * 255 + 0.5
        d[i++] = v[1] * 255 + 0.5
        d[i++] = v[2] * 255 + 0.5
      }
  cache.set(data, d)
  return d
}

const LEVEL = Uint8Array.from({ length: 256 }, (_, v) => Math.round((v * (Q - 1)) / 255))

export function applyLut(px: Uint8ClampedArray, lut: Lut): void {
  const d = dense(lut.data)
  const a = Math.max(0, Math.min(1, lut.amount))
  const full = a >= 1
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue
    const o = (LEVEL[px[i]] + LEVEL[px[i + 1]] * Q + LEVEL[px[i + 2]] * Q * Q) * 3
    if (full) {
      px[i] = d[o]
      px[i + 1] = d[o + 1]
      px[i + 2] = d[o + 2]
    } else {
      px[i] += (d[o] - px[i]) * a
      px[i + 1] += (d[o + 1] - px[i + 1]) * a
      px[i + 2] += (d[o + 2] - px[i + 2]) * a
    }
  }
}

export function lutFromText(text: string, name: string, amount = 1): Lut {
  const { size, table } = parseCube(text)
  return { name, amount, data: toGrid(size, table) }
}
