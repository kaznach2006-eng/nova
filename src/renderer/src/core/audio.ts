// Звук видео и музыки через Web Audio: предпросмотр (в колонки) и микс в экспорт.
// Из одного <video> можно создать MediaElementAudioSourceNode лишь ОДИН раз — поэтому
// узлы кэшируются по элементу. Каждое видео: source → gain → (колонки + при записи — recordDest).
import { NovaDocument } from './document'
import { duckCurve, levelAt } from './duck'
import { flattenMedia } from './scenes'
import { onVideoDrop, videoElement } from './video'
import { fxChain, type VoiceFx } from './voicefx'

let actx: AudioContext | null = null
const nodes = new Map<HTMLVideoElement, { src: MediaElementAudioSourceNode; gain: GainNode; fx?: VoiceFx }>()
let recordDest: MediaStreamAudioDestinationNode | null = null
// запись закрыли (далеко от плейхеда) — её звуковая цепочка больше не нужна
onVideoDrop((el) => {
  const n = nodes.get(el)
  if (!n) return
  n.src.disconnect()
  n.gain.disconnect()
  nodes.delete(el)
})
let recording = false

function ctx(): AudioContext {
  if (!actx) actx = new AudioContext()
  return actx
}

// Узел для элемента: создаём один раз, сразу подключаем к колонкам (и к записи, если она идёт)
function nodeFor(v: HTMLVideoElement): { src: MediaElementAudioSourceNode; gain: GainNode; fx?: VoiceFx } | null {
  const have = nodes.get(v)
  if (have) return have
  try {
    const c = ctx()
    const src = c.createMediaElementSource(v)
    const gain = c.createGain()
    gain.gain.value = 0
    src.connect(gain)
    gain.connect(c.destination)
    if (recording && recordDest) gain.connect(recordDest)
    // звук идёт через WebAudio: у элемента снимаем mute, уровень регулирует GainNode
    v.muted = false
    v.volume = 1
    const node = { src, gain }
    nodes.set(v, node)
    return node
  } catch {
    return null // элемент уже привязан к другому графу
  }
}

// Какая из звуковых дорожек файла звучит (в типах DOM audioTracks нет: его включает ключ в main/index.ts)
function useTrack(el: HTMLVideoElement, n: number): void {
  const list = (el as unknown as { audioTracks?: ArrayLike<{ enabled: boolean }> }).audioTracks
  if (!list || list.length < 2) return
  const on = n < list.length ? n : 0
  for (let i = 0; i < list.length; i++) if (list[i].enabled !== (i === on)) list[i].enabled = i === on
}

// Выставить громкость всех видео на момент t: вне своего окна — тишина, на стыках — кросс-фейд.
// Зовётся на каждом кадре плейбека (короткая сглаживающая постоянная убирает щелчки).
// Пока пишется озвучка без наушников, ролик играет молча: иначе его звук попал бы в микрофон
let hushed = false
export function hushPlayback(v: boolean): void {
  hushed = v
}

export function applyAudio(doc: NovaDocument, t: number): void {
  const c = ctx()
  const live = new Set<GainNode>()
  const media = flattenMedia(doc)
  const duck = duckCurve(doc, media)
  for (const v of media) {
    const el = videoElement(v.key)
    if (!el) continue
    const node = nodeFor(el)
    if (!node) continue
    live.add(node.gain)
    useTrack(el, v.layer.audioTrack ?? 0)
    // эффект голоса сменился — перепаять цепочку между источником и громкостью
    if (node.fx !== v.layer.voiceFx) {
      node.src.disconnect()
      if (v.layer.voiceFx) {
        const fx = fxChain(c, v.layer.voiceFx)
        node.src.connect(fx.input)
        fx.output.connect(node.gain)
      } else node.src.connect(node.gain)
      node.fx = v.layer.voiceFx
    }
    node.gain.gain.setTargetAtTime(hushed ? 0 : levelAt(v, duck, t), c.currentTime, 0.012)
  }
  for (const n of nodes.values()) if (!live.has(n.gain)) n.gain.gain.setTargetAtTime(0, c.currentTime, 0.012)
}

// Есть ли в документе хоть что-то слышимое (для решения — добавлять ли аудио-дорожку).
export function hasSound(doc: NovaDocument): boolean {
  return flattenMedia(doc).some((v) => v.volume > 0 && !!videoElement(v.key))
}

// Возобновить контекст (после жеста пользователя — старт плейбека/экспорта).
export function resumeAudio(): void {
  if (actx && actx.state === 'suspended') void actx.resume()
}

// Начать запись: вернуть аудио-дорожку с миксом всех видео (или null, если звука нет).
export function beginAudioRecord(doc: NovaDocument): MediaStreamTrack | null {
  if (!hasSound(doc)) return null
  applyAudio(doc, 0)
  const c = ctx()
  if (!recordDest) recordDest = c.createMediaStreamDestination()
  recording = true
  for (const node of nodes.values()) node.gain.connect(recordDest) // повторное подключение безвредно
  return recordDest.stream.getAudioTracks()[0] ?? null
}

// Завершить запись: отключить микс от записывающего приёмника (колонки не трогаем).
export function endAudioRecord(): void {
  recording = false
  if (!recordDest) return
  for (const node of nodes.values()) {
    try {
      node.gain.disconnect(recordDest)
    } catch {
      // уже отключён
    }
  }
}
