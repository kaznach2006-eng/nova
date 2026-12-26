// Доли музыки: темп и моменты ударов, чтобы ставить на них склейки. Считается по самому файлу,
// один раз за запуск; в документе хранится только то, какие доли показывать (Layer.beats).
import { mediaPath } from '../../../shared/media'
import { speedOf, type Layer, type NovaDocument } from './document'
import { layerOut } from './scenes'
import { decodeWhole } from './sound'
import { peaksOf } from './waveform'

export interface Rhythm {
  bpm: number
  beats: Float32Array // секунды источника, каждая доля
  pos: Uint8Array // место доли в такте, 0..3; 0 — сильная
  clear: boolean // доли идут ровно одна за другой; иначе ударов толком нет, метки примерные
  steady: boolean // темп не плавает: доли стоят ровной сеткой
}

const RATE = 11000
const HOP = 110 // 10 мс
const N = 512
const FPS = RATE / HOP
const MAX_SEC = 1200 // длиннее двадцати минут — это не песня
const LAG = 0.007 // всплеск спектра виден чуть раньше или позже самого удара (проверено на щелчках)

const cache = new Map<string, Promise<Rhythm | null>>()
const done = new Map<string, Rhythm>()
const keyOf = (l: Layer): string => `${l.audioTrack ?? 0}:${l.src}`

export const rhythmNow = (l: Layer): Rhythm | undefined => done.get(keyOf(l))

export function rhythmOf(l: Layer): Promise<Rhythm | null> {
  const key = keyOf(l)
  let p = cache.get(key)
  if (!p) {
    p = read(l.src as string, l.audioTrack ?? 0)
      .then(findRhythm)
      .catch(() => null)
    cache.set(key, p)
    void p.then((r) => r && done.set(key, r))
  }
  return p
}

async function read(src: string, track: number): Promise<Float32Array> {
  const sec = Math.min(MAX_SEC, (await peaksOf(src, track))?.duration ?? 0)
  const path = mediaPath(src)
  if (path && sec && window.novaFiles) {
    const pcm = await window.novaFiles.audio(path, 0, sec, RATE, 1, 1, track)
    if (pcm) return new Float32Array(pcm)
  }
  return (await decodeWhole(src, RATE)).getChannelData(0).slice(0, MAX_SEC * RATE)
}

// Какие доли слоя показывать: секунды ролика. every — каждая какая, shift — сдвиг на доли.
export function beatTimes(l: Layer, duration: number): { t: number; strong: boolean }[] {
  const r = l.beats && rhythmNow(l)
  if (!r || !l.beats) return []
  const { every, shift = 0 } = l.beats
  const from = l.inPoint ?? 0
  const to = Math.min(duration, layerOut(l, duration))
  const out: { t: number; strong: boolean }[] = []
  for (let i = 0; i < r.beats.length; i++) {
    const n = (r.pos[i] + 8 - shift) % 4
    if (n % every) continue
    const t = (r.beats[i] - (l.trim ?? 0)) / speedOf(l) + (l.clipStart ?? 0)
    if (t >= from - 1e-3 && t <= to + 1e-3) out.push({ t: +t.toFixed(4), strong: n === 0 })
  }
  return out
}

// Обычный промежуток между соседними метками, секунды
export function markGap(times: number[]): number {
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0.05).sort((a, b) => a - b)
  return gaps[gaps.length >> 1] ?? 0
}

// Прочитать ритм всей музыки, у которой включены метки
export const loadRhythms = (doc: NovaDocument): Promise<unknown> =>
  Promise.all(doc.layers.filter((l) => l.beats && l.src).map(rhythmOf))

export function allBeats(doc: NovaDocument): number[] {
  return doc.layers
    .filter((l) => l.beats && !l.muted)
    .flatMap((l) => beatTimes(l, doc.duration).map((b) => b.t))
    .sort((a, b) => a - b)
}

// ---- анализ ----

// Спектр кадра (БПФ на месте, размер N)
const COS = new Float32Array(N / 2)
const SIN = new Float32Array(N / 2)
const HANN = new Float32Array(N)
const REV = new Uint16Array(N)
for (let i = 0; i < N / 2; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / N)
  SIN[i] = Math.sin((2 * Math.PI * i) / N)
}
for (let i = 0, bits = Math.log2(N); i < N; i++) {
  HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  for (let b = 0; b < bits; b++) if (i & (1 << b)) REV[i] |= 1 << (bits - 1 - b)
}
function fft(re: Float32Array, im: Float32Array): void {
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2
    const step = N / size
    for (let i = 0; i < N; i += size)
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j
        const b = a + half
        const tr = re[b] * COS[k] + im[b] * SIN[k]
        const ti = im[b] * COS[k] - re[b] * SIN[k]
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
  }
}

// Насколько резко прибавился звук в каждом кадре: весь спектр и отдельно низ (бочка)
async function onsets(pcm: Float32Array): Promise<{ all: Float32Array; low: Float32Array }> {
  const n = Math.floor(pcm.length / HOP)
  const all = new Float32Array(n)
  const low = new Float32Array(n)
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  let was = new Float32Array(N / 2)
  let now = new Float32Array(N / 2)
  const LOW = Math.round((160 * N) / RATE)
  for (let f = 0; f < n; f++) {
    if (f % 1500 === 1499) await new Promise((r) => setTimeout(r)) // окно не замирает на длинной песне
    const at = f * HOP - N / 2 // кадр стоит серединой на своей секунде
    for (let i = 0; i < N; i++) {
      re[REV[i]] = (pcm[at + i] ?? 0) * HANN[i]
      im[i] = 0
    }
    fft(re, im)
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k]
      const m = Math.log1p(20 * Math.sqrt(p))
      now[k] = m
      const d = m - was[k]
      if (d > 0 && f) {
        all[f] += d
        if (k <= LOW) low[f] += d
      }
    }
    ;[was, now] = [now, was]
  }
  return { all: sharpen(all), low: sharpen(low) }
}

// Убрать медленный ход, оставить всплески и привести к единичному размаху
function sharpen(x: Float32Array): Float32Array {
  const R = Math.round(FPS * 0.5)
  const acc = new Float64Array(x.length + 1)
  for (let i = 0; i < x.length; i++) acc[i + 1] = acc[i] + x[i]
  const out = new Float32Array(x.length)
  let sq = 0
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - R)
    const b = Math.min(x.length, i + R + 1)
    out[i] = Math.max(0, x[i] - (acc[b] - acc[a]) / (b - a))
    sq += out[i] * out[i]
  }
  const k = 1 / (Math.sqrt(sq / Math.max(1, x.length)) || 1)
  for (let i = 0; i < out.length; i++) out[i] *= k
  return out
}

const at = (x: Float32Array, i: number): number => {
  const a = Math.floor(i)
  return (x[a] ?? 0) * (1 - i + a) + (x[a + 1] ?? 0) * (i - a)
}

export async function findRhythm(pcm: Float32Array): Promise<Rhythm | null> {
  const { all, low } = await onsets(pcm)
  const n = all.length
  if (n < FPS * 4) return null // слишком коротко, чтобы услышать темп
  const env = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = (k: number): number => (all[k] ?? 0) + 0.5 * (low[k] ?? 0)
    env[i] = 0.25 * v(i - 1) + 0.5 * v(i) + 0.25 * v(i + 1)
  }

  // темп: на каких сдвигах музыка больше всего похожа сама на себя
  const maxLag = Math.round(FPS * 4.2)
  const ac = new Float32Array(maxLag + 2)
  for (let lag = 1; lag < ac.length; lag++) {
    let s = 0
    for (let i = lag; i < n; i++) s += env[i] * env[i - lag]
    ac[lag] = s / Math.max(1, n - lag)
  }
  let mean = 0
  for (let i = 20; i < ac.length; i++) mean += ac[i] / (ac.length - 20)
  let best = 0
  let period = 0
  for (let lag = (FPS * 60) / 190; lag <= (FPS * 60) / 62; lag += 0.25) {
    const bpm = (60 * FPS) / lag
    // сдвиг на одну, две и четыре доли: настоящая доля повторяется на всех трёх
    const comb = at(ac, lag) - mean + 0.7 * (at(ac, lag * 2) - mean) + 0.5 * (at(ac, lag * 4) - mean)
    const s = comb * Math.exp(-0.5 * (Math.log2(bpm / 118) / 0.75) ** 2)
    if (s > best) {
      best = s
      period = lag
    }
  }
  if (!period) return null

  // ровная сетка: сначала на самом ритмичном куске, потом уточняем по всей песне
  let grid = { score: -1, T: period, t0: 0 }
  const tryGrid = (T: number, t0: number, from: number, to: number): void => {
    let s = 0
    let c = 0
    for (let t = t0 - Math.floor((t0 - from) / T) * T; t < to; t += T) {
      s += at(env, t)
      c++
    }
    if (c && s / c > grid.score) grid = { score: s / c, T, t0 }
  }
  const part = Math.min(n, FPS * 40)
  let start = 0
  for (let i = 0, sum = 0, top = -1; i < n; i++) {
    sum += env[i] * env[i] - (i >= part ? env[i - part] * env[i - part] : 0)
    if (i >= part - 1 && sum > top) {
      top = sum
      start = i - part + 1
    }
  }
  const search = (from: number, to: number, T0: number, spanT: number, phase0: number, spanP: number, stepP: number): void => {
    const stepT = T0 / (to - from) // на всём куске такой шаг сдвигает дальнюю долю на один кадр
    for (let T = T0 - spanT; T <= T0 + spanT; T += stepT) for (let p = phase0 - spanP; p <= phase0 + spanP; p += stepP) tryGrid(T, p, from, to)
  }
  search(start, start + part, period, period * 0.03, start + period / 2, period / 2, 1)
  // кусок растёт вдвое: погрешность темпа на коротком не даёт промахнуться мимо доли на длинном
  for (let len = part; ; len = Math.min(n, len * 2)) {
    const from = Math.max(0, Math.min(n - len, Math.round(start + part / 2 - len / 2)))
    const g = { ...grid }
    grid.score = -1
    search(from, from + len, g.T, (2.5 * g.T) / len, g.t0, 3, 0.5)
    if (len >= n) {
      const f = { ...grid }
      search(0, n, f.T, 0, f.t0, 0.5, 0.1)
      break
    }
  }

  // то же самое, но темп может плавать: живая игра, замедления
  const free = follow(env, grid.T)
  let freeScore = 0
  for (const b of free) freeScore += env[b] / free.length
  const steady = grid.score >= freeScore * 0.72
  const frames: number[] = []
  if (steady) for (let t = grid.t0 - Math.floor(grid.t0 / grid.T) * grid.T; t < n; t += grid.T) frames.push(t)
  else frames.push(...free)
  if (frames.length < 8) return null

  const gaps = frames.slice(1).map((f, i) => f - frames[i])
  const uneven = gaps.slice(1).map((g, i) => Math.abs(g - gaps[i])).sort((a, b) => a - b)
  return {
    clear: uneven[uneven.length >> 1] < 1.5, // соседние доли расходятся не больше чем на кадр анализа
    bpm: +((60 * FPS) / (steady ? grid.T : (frames[frames.length - 1] - frames[0]) / (frames.length - 1))).toFixed(1),
    beats: Float32Array.from(frames, (f) => Math.max(0, f / FPS + LAG)),
    pos: barPositions(frames, low, all),
    steady
  }
}

// Доли с плавающим темпом (Ellis, 2007): цепочка самых сильных всплесков с почти равным шагом
function follow(env: Float32Array, T: number): number[] {
  const n = env.length
  const score = new Float32Array(n)
  const prev = new Int32Array(n).fill(-1)
  const a = Math.round(T / 2)
  const b = Math.round(T * 2)
  const cost = new Float32Array(b + 1)
  for (let d = a; d <= b; d++) cost[d] = 60 * Math.log(d / T) ** 2
  for (let i = 0; i < n; i++) {
    let top = -Infinity
    for (let d = a; d <= b && d <= i; d++) {
      const s = score[i - d] - cost[d]
      if (s > top) {
        top = s
        prev[i] = i - d
      }
    }
    if (top <= 0) prev[i] = -1
    score[i] = env[i] + Math.max(0, top)
  }
  let i = n - 1
  for (let k = Math.max(0, n - b); k < n; k++) if (score[k] > score[i]) i = k
  const out: number[] = []
  for (; i >= 0; i = prev[i]) out.push(i)
  return out.reverse()
}

// Где в такте стоит каждая доля: на сильной чаще бьёт бас. Счёт идёт 0-1-2-3 и сбивается, только
// когда против него набралось много ударов (в песне бывает лишняя или пропущенная доля).
function barPositions(frames: number[], low: Float32Array, all: Float32Array): Uint8Array {
  const n = frames.length
  const peak = (x: Float32Array, f: number): number => Math.max(at(x, f - 1), at(x, f), at(x, f + 1))
  const hit = frames.map((f) => peak(low, f) + 0.4 * peak(all, f))
  const mean = hit.reduce((a, b) => a + b, 0) / n || 1
  const proof = hit.map((h) => Math.min(2, h / mean) - 1)
  const SLIP = 9
  let score = [0, 0, 0, 0]
  const from: Uint8Array[] = []
  for (let i = 0; i < n; i++) {
    const back = new Uint8Array(4)
    const next = [0, 0, 0, 0]
    const top = score.indexOf(Math.max(...score))
    for (let p = 0; p < 4; p++) {
      const usual = (p + 3) % 4
      const slip = i > 0 && score[top] - SLIP > score[usual]
      back[p] = slip ? top : usual
      next[p] = (slip ? score[top] - SLIP : score[usual]) + (p ? 0 : proof[i])
    }
    from.push(back)
    score = next
  }
  const pos = new Uint8Array(n)
  let p = score.indexOf(Math.max(...score))
  for (let i = n - 1; i >= 0; i--) {
    pos[i] = p
    p = from[i][p]
  }
  return pos
}
