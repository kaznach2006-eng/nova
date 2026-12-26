// «Толчки на метки»: на каждой метке шкалы внутри клипа кадр резко приближается и плавно возвращается —
// удар камерой, как в монтаже под TikTok. Результат — ключи масштаба, их видно на шкале и можно поправить.
import { bus } from './appBus'
import { sampleProp } from './anim'
import { layerOut } from './scenes'

export async function punchOnMarks(id: string, strength = 0.12, at?: number[]): Promise<{ hits: number }> {
  const doc = bus.getDocument()
  const l = doc.layers.find((x) => x.id === id)
  if (!l || (l.kind !== 'video' && l.kind !== 'image' && l.kind !== 'scene')) throw new Error('толчки — для клипа с картинкой')
  const from = l.inPoint ?? 0
  const to = layerOut(l, doc.duration)
  const times = (at ?? (doc.marks ?? []).map((m) => m.t)).filter((t) => t > from + 0.05 && t < to - 0.1).sort((a, b) => a - b)
  if (!times.length) throw new Error(at ? 'нет точек внутри клипа' : 'на клипе нет меток: поставь M на ударах или нажми «Найти громкие моменты»')
  const s = Math.max(0.03, Math.min(0.4, strength))
  // толчки ближе 0,25 с друг к другу сливаются в один
  const hits: number[] = []
  for (const t of times) if (!hits.length || t - hits[hits.length - 1] >= 0.25) hits.push(t)
  const hadKeys = !!l.keys?.scale?.length
  bus.beginTransaction()
  try {
    for (let i = 0; i < hits.length; i++) {
      const t = hits[i]
      const next = hits[i + 1] ?? Infinity
      const back = Math.min(t + 0.45, next - 0.04, to) // вернуться до следующего удара
      const base = (x: number): number => sampleProp(l, 'scale', x)
      const put = (x: number, v: number): void => {
        bus.apply({ type: 'key.set', payload: { id, prop: 'scale', t: +x.toFixed(3), v: +v.toFixed(5) } })
      }
      put(Math.max(from, t - 0.03), base(t - 0.03))
      put(t + 0.05, base(t + 0.05) * (1 + s))
      put(back, base(back))
    }
    if (!hadKeys) bus.apply({ type: 'key.ease', payload: { id, prop: 'scale', ease: 'out' } })
  } finally {
    bus.endTransaction()
  }
  return { hits: hits.length }
}
