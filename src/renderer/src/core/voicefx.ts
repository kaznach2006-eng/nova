// Эффекты голоса: рация, телефон, мегафон, эхо, зал. Одна и та же цепочка узлов Web Audio для просмотра
// (AudioContext) и экспорта (OfflineAudioContext) — что слышно в монтаже, то и в ролике.
export type VoiceFx = 'radio' | 'phone' | 'megaphone' | 'echo' | 'hall'

export const VOICE_FX: { id: VoiceFx; name: string; title: string }[] = [
  { id: 'radio', name: 'Рация', title: 'Узкая полоса, хрип, сжатие — как переговоры по рации' },
  { id: 'phone', name: 'Телефон', title: 'Звонок: полоса 300–3400 Гц' },
  { id: 'megaphone', name: 'Мегафон', title: 'Громкоговоритель: середина и перегруз' },
  { id: 'echo', name: 'Эхо', title: 'Повторы через четверть секунды' },
  { id: 'hall', name: 'Зал', title: 'Большое помещение: гулкий хвост' }
]

function band(c: BaseAudioContext, type: BiquadFilterType, f: number, q = 0.7, gain = 0): BiquadFilterNode {
  const n = c.createBiquadFilter()
  n.type = type
  n.frequency.value = f
  n.Q.value = q
  n.gain.value = gain
  return n
}

function drive(c: BaseAudioContext, k: number): WaveShaperNode {
  const n = c.createWaveShaper()
  const curve = new Float32Array(1024)
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x))
  }
  n.curve = curve
  n.oversample = '2x'
  return n
}

const impulses = new WeakMap<BaseAudioContext, AudioBuffer>()
function hallImpulse(c: BaseAudioContext): AudioBuffer {
  let b = impulses.get(c)
  if (b) return b
  const len = Math.round(c.sampleRate * 2.4)
  b = c.createBuffer(2, len, c.sampleRate)
  let seed = 7
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1 // одинаковый хвост при каждом экспорте
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let e = 0
    for (let i = 0; i < len; i++) {
      d[i] = rnd() * Math.pow(1 - i / len, 3.2)
      e += d[i] * d[i]
    }
    // хвост по энергии равен исходному звуку — громкость эха задаёт wet, а не длина импульса
    const k = 1 / Math.sqrt(e)
    for (let i = 0; i < len; i++) d[i] *= k
  }
  impulses.set(c, b)
  return b
}

const chain = (nodes: AudioNode[]): void => nodes.slice(1).forEach((n, i) => nodes[i].connect(n))

// Цепочка эффекта: в input подаём звук, из output забираем
export function fxChain(c: BaseAudioContext, fx: VoiceFx): { input: AudioNode; output: AudioNode } {
  const input = c.createGain()
  const output = c.createGain()
  if (fx === 'radio' || fx === 'phone' || fx === 'megaphone') {
    const comp = c.createDynamicsCompressor()
    comp.threshold.value = -28
    comp.ratio.value = 6
    const nodes: AudioNode[] =
      fx === 'radio'
        ? [input, band(c, 'highpass', 450, 0.9), band(c, 'lowpass', 2800, 0.9), band(c, 'peaking', 1600, 1.2, 7), drive(c, 6), comp]
        : fx === 'phone'
          ? [input, band(c, 'highpass', 320, 0.8), band(c, 'lowpass', 3400, 0.8), band(c, 'peaking', 1800, 1, 4), drive(c, 2), comp]
          : [input, band(c, 'highpass', 600, 0.8), band(c, 'lowpass', 4200, 0.8), band(c, 'peaking', 2000, 0.9, 9), drive(c, 14), comp]
    chain([...nodes, output])
    output.gain.value = fx === 'megaphone' ? 0.7 : 0.9
  } else if (fx === 'echo') {
    const delay = c.createDelay(1)
    delay.delayTime.value = 0.26
    const fb = c.createGain()
    fb.gain.value = 0.38
    const wet = c.createGain()
    wet.gain.value = 0.5
    input.connect(output)
    input.connect(delay)
    delay.connect(fb)
    fb.connect(delay)
    delay.connect(wet)
    wet.connect(output)
  } else {
    const conv = c.createConvolver()
    conv.normalize = false // своя нормировка в hallImpulse: встроенная почти глушит длинный хвост
    conv.buffer = hallImpulse(c)
    const wet = c.createGain()
    wet.gain.value = 0.55
    input.connect(output)
    input.connect(conv)
    conv.connect(wet)
    wet.connect(output)
  }
  return { input, output }
}
