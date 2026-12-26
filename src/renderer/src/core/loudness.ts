// Громкость готового ролика по ITU-R BS.1770 (LUFS) и подгонка под уровень площадок.
export const TARGET_LUFS = -14
const MAX_GAIN = 12 // дБ: тихую запись не вытягиваем вместе с шумом
const MAX_SQUEEZE = 6 // дБ: сколько пиков отдаём ограничителю, дальше звук становится плоским

type Biquad = [number, number, number, number, number] // b0 b1 b2 a1 a2

// Коэффициенты считаем от частоты, чтобы замер был верным не только на 48 кГц
function kWeighting(rate: number): [Biquad, Biquad] {
  const shelf = ((): Biquad => {
    const K = Math.tan((Math.PI * 1681.974450955533) / rate)
    const Q = 0.7071752369554196
    const Vh = Math.pow(10, 3.999843853973347 / 20)
    const Vb = Math.pow(Vh, 0.4996667741545416)
    const a = 1 + K / Q + K * K
    return [(Vh + (Vb * K) / Q + K * K) / a, (2 * (K * K - Vh)) / a, (Vh - (Vb * K) / Q + K * K) / a, (2 * (K * K - 1)) / a, (1 - K / Q + K * K) / a]
  })()
  const K = Math.tan((Math.PI * 38.13547087602444) / rate)
  const Q = 0.5003270373238773
  const a = 1 + K / Q + K * K
  return [shelf, [1, -2, 1, (2 * (K * K - 1)) / a, (1 - K / Q + K * K) / a]]
}

export function measureLufs(buffer: AudioBuffer): number {
  const hop = Math.round(buffer.sampleRate * 0.1)
  const hops = Math.floor(buffer.length / hop)
  const power = new Float64Array(Math.max(0, hops))
  const [s, h] = kWeighting(buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c)
    let s1 = 0, s2 = 0, h1 = 0, h2 = 0
    for (let b = 0; b < hops; b++) {
      let sum = 0
      for (let i = b * hop, e = i + hop; i < e; i++) {
        const v = s[0] * x[i] + s1
        s1 = s[1] * x[i] - s[3] * v + s2
        s2 = s[2] * x[i] - s[4] * v
        const w = h[0] * v + h1
        h1 = h[1] * v - h[3] * w + h2
        h2 = h[2] * v - h[4] * w
        sum += w * w
      }
      power[b] += sum / hop
    }
  }
  // окна по 400 мс с шагом 100 мс; тишина и места на 10 дБ тише среднего не считаются
  const win: number[] = []
  for (let b = 0; b + 4 <= hops; b++) win.push((power[b] + power[b + 1] + power[b + 2] + power[b + 3]) / 4)
  const db = (p: number): number => -0.691 + 10 * Math.log10(p)
  const mean = (a: number[]): number => a.reduce((p, q) => p + q, 0) / a.length
  const loud = win.filter((p) => p > 0 && db(p) > -70)
  if (!loud.length) return -Infinity
  const gate = db(mean(loud)) - 10
  return db(mean(loud.filter((p) => db(p) > gate)))
}

// Довести громкость до цели. Меняет буфер на месте, возвращает усиление в дБ.
export function matchLoudness(buffer: AudioBuffer, target = TARGET_LUFS): number {
  const now = measureLufs(buffer)
  if (!Number.isFinite(now)) return 0
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
  let peak = 0
  for (const x of chans) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]))
  const room = -20 * Math.log10(Math.max(1e-6, peak)) + MAX_SQUEEZE
  const gain = Math.min(target - now, MAX_GAIN, Math.max(0, room))
  if (Math.abs(gain) < 0.3) return 0
  const k = Math.pow(10, gain / 20)
  for (const x of chans) for (let i = 0; i < x.length; i++) x[i] *= k
  return gain
}
