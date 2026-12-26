// Речь ролика → реплики субтитров. Звук берём с таймлайна, уже смонтированный: время слов сразу
// совпадает с роликом, какие бы клипы ни были вырезаны или ускорены.
import { bus } from './appBus'
import { captionLook, cueChars, makeCues, tighten } from './captions'
import type { Cue, NovaDocument } from './document'
import { mixAudio } from './encode'
import { flattenMedia } from './scenes'
import { tracksOf } from './tracks'
import { loadVideos } from './video'

// video — речь в самих клипах (музыка не мешает), video:N — только дорожка N их файлов (с 1),
// all — всё вместе, иначе id звуковой полосы
export type SpeechSource = 'video' | 'all' | (string & {})

export const speechReady = (): boolean => !!window.novaSpeech?.ready()

export async function speechSources(doc: NovaDocument): Promise<{ id: SpeechSource; name: string }[]> {
  const heard = flattenMedia(doc).filter((v) => v.volume > 0)
  const out: { id: SpeechSource; name: string }[] = []
  const clips = heard.filter((v) => v.layer.kind === 'video')
  if (clips.length) {
    out.push({ id: 'video', name: 'Звук видео' })
    // дорожка годится, если её слышно хотя бы в одном клипе
    const lists = await Promise.all(
      clips.map((v) => tracksOf(v.layer.src as string, (v.start - v.shift) * v.rate, (v.end - v.start) * v.rate))
    )
    const most = Math.max(...lists.map((x) => x.length))
    if (most > 1)
      for (let i = 0; i < most; i++)
        if (lists.some((x) => x.length > 1 && x[i])) out.push({ id: `video:${i + 1}`, name: `Видео, дорожка ${i + 1}` })
  }
  const strips = new Map(heard.filter((v) => v.layer.kind === 'audio').map((v) => [v.layer.id, v.layer.name]))
  for (const [id, name] of strips) out.push({ id, name })
  if (out.length > 1) out.push({ id: 'all', name: 'Всё вместе' })
  return out
}

// Один источник одним буфером
export async function speechSound(source: SpeechSource, rate: number, duration?: number): Promise<AudioBuffer | null> {
  const doc = bus.getDocument()
  await loadVideos(doc)
  const [kind, n] = source.split(':')
  return mixAudio(doc, Math.min(doc.duration, duration ?? Infinity), {
    rate,
    channels: 1,
    track: n ? Number(n) - 1 : undefined,
    pick: (v) => source === 'all' || (kind === 'video' ? v.layer.kind === 'video' : v.layer.id === source)
  })
}

// null — отменили; пустой список — речи не нашлось
export async function recognizeSpeech(
  source: SpeechSource,
  lang: string,
  onProgress: (part: number) => void = () => undefined
): Promise<Cue[] | null> {
  const api = window.novaSpeech
  if (!api?.ready()) throw new Error('распознавание речи не установлено')
  const sound = await speechSound(source, 16000)
  if (!sound) return []
  const pcm = sound.getChannelData(0)
  const words = await api.recognize(pcm.slice().buffer as ArrayBuffer, lang, onProgress)
  return words && makeCues(tighten(words, pcm, sound.sampleRate), cueChars(captionLook(bus.getDocument())))
}

// Проиграть кусочек источника, чтобы узнать его на слух: самые громкие секунды
let sample: { stop: () => void } | null = null
export const stopSample = (): void => sample?.stop()
export async function playSample(source: SpeechSource, seconds = 4): Promise<void> {
  stopSample()
  const buffer = await speechSound(source, 48000, 120)
  if (!buffer) return
  const pcm = buffer.getChannelData(0)
  const step = buffer.sampleRate / 10
  const loud: number[] = []
  for (let i = 0; i < pcm.length; i += step) {
    let sum = 0
    for (let j = i | 0; j < Math.min(pcm.length, i + step); j += 8) sum += pcm[j] * pcm[j]
    loud.push(sum)
  }
  const span = seconds * 10
  let now = loud.slice(0, span).reduce((a, b) => a + b, 0)
  let best = { sum: now, at: 0 }
  for (let i = span; i < loud.length; i++) {
    now += loud[i] - loud[i - span]
    if (now > best.sum) best = { sum: now, at: i - span + 1 }
  }
  const ac = new AudioContext()
  const node = ac.createBufferSource()
  node.buffer = buffer
  node.connect(ac.destination)
  await new Promise<void>((resolve) => {
    const done = (): void => {
      sample = null
      void ac.close()
      resolve()
    }
    node.onended = done
    sample = { stop: () => node.stop() }
    node.start(0, best.at / 10, seconds)
  })
}
