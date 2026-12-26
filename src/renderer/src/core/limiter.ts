// Защита от хрипа: когда музыка, голос и звук видео складываются громче предела, плавно прижимаем
// только эти места, остальное не трогаем. Меняет буфер на месте.
const CEILING = 0.97
const BLOCK = 0.005 // секунды
const RELEASE = 0.12 // как быстро громкость возвращается после пика

export function limitPeaks(buffer: AudioBuffer): void {
  const size = Math.round(buffer.sampleRate * BLOCK)
  const n = Math.ceil(buffer.length / size)
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
  const need = new Float32Array(n).fill(1)
  let hot = false
  for (const pcm of chans) {
    for (let b = 0; b < n; b++) {
      let peak = 0
      for (let i = b * size, e = Math.min(pcm.length, i + size); i < e; i++) peak = Math.max(peak, Math.abs(pcm[i]))
      if (peak > CEILING) {
        need[b] = Math.min(need[b], CEILING / peak)
        hot = true
      }
    }
  }
  if (!hot) return
  // на границах блоков громкость не выше, чем нужно обоим соседям, — внутри блока идём по прямой
  const edge = new Float32Array(n + 1)
  for (let b = 0; b <= n; b++) edge[b] = Math.min(need[Math.max(0, b - 1)], need[Math.min(n - 1, b)])
  const up = BLOCK / RELEASE
  for (let b = 1; b <= n; b++) edge[b] = Math.min(edge[b], edge[b - 1] + up)
  for (let b = n - 1; b >= 0; b--) edge[b] = Math.min(edge[b], edge[b + 1] + up * 6) // заранее, но быстрее
  for (const pcm of chans) {
    for (let i = 0; i < pcm.length; i++) {
      const b = (i / size) | 0
      const k = (i - b * size) / size
      pcm[i] *= edge[b] + (edge[b + 1] - edge[b]) * k
    }
  }
}
