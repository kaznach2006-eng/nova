// Кадры видео для экспорта: идут подряд из ffmpeg вместо перемотки <video> на каждом кадре.
// Чего ffmpeg не прочёл (файл внутри проекта, HDR, нет ffmpeg) — остаётся на перемотке.
import { mediaPath } from '../../../shared/media'
import type { NovaDocument } from './document'
import { flattenMedia, type MediaInstance } from './scenes'
import { videoElement } from './video'

interface Shot {
  v: MediaInstance
  id: number | null // открытый читатель
  frame: VideoFrame | null // что сейчас на экране
  ended: boolean
  color: VideoColorSpaceInit
  alpha: boolean
  width: number
  height: number
}

export class ShotReader {
  private shots = new Map<string, Shot>()
  // кадры на текущий момент: ключ экземпляра → картинка
  readonly frames = new Map<string, VideoFrame>()

  constructor(
    doc: NovaDocument,
    private fps: number
  ) {
    if (!window.novaFrames) return
    for (const v of flattenMedia(doc)) {
      if (v.layer.kind !== 'video' || !mediaPath(v.layer.src)) continue
      const el = videoElement(v.key)
      const color = el && colorOf(el)
      if (!el || !color) continue
      const even = (n: number): number => Math.max(2, n - (n % 2))
      const [width, height] = [even(el.videoWidth), even(el.videoHeight)]
      this.shots.set(v.key, { v, id: null, frame: null, ended: false, color, alpha: !!v.cut, width, height })
    }
  }

  // Перейти к кадру на секунде t. Зовётся подряд, с шагом ровно 1/fps.
  async step(t: number): Promise<void> {
    await Promise.all([...this.shots].map(([key, s]) => this.stepOne(key, s, t)))
  }

  private async stepOne(key: string, s: Shot, t: number): Promise<void> {
    if (t > s.v.end + 1e-4) {
      this.drop(key)
      return
    }
    if (t < s.v.start - 1e-4 || t < s.v.shift) return // ещё не начался
    const api = window.novaFrames!
    if (s.ended) return // исходник короче клипа: стоит последний кадр
    // миллисекунда запаса — чтобы погрешность дробей не сдвинула кадр
    const path = mediaPath(s.v.layer.src) as string
    s.id ??= api.open(path, (t - s.v.shift + 0.001) * s.v.rate, s.v.rate, this.fps, s.width, s.height, s.alpha)
    const data = await api.next(s.id)
    if (!data) {
      s.ended = true
      api.close(s.id)
      if (!s.frame) this.shots.delete(key) // не прочёл ни кадра — вернёмся к перемотке
      return
    }
    s.frame?.close()
    s.frame = new VideoFrame(data as Uint8Array<ArrayBuffer>, {
      format: s.alpha ? 'I420A' : 'NV12',
      codedWidth: s.width,
      codedHeight: s.height,
      timestamp: 0,
      colorSpace: s.color
    })
    this.frames.set(key, s.frame)
  }

  private drop(key: string): void {
    const s = this.shots.get(key)
    if (!s) return
    if (s.id !== null) window.novaFrames?.close(s.id)
    s.frame?.close()
    this.frames.delete(key)
    this.shots.delete(key)
  }

  dispose(): void {
    for (const key of [...this.shots.keys()]) this.drop(key)
  }
}

// Цвета берём у самого <video>: Chromium уже решил, как понимать файл без пометок. null — HDR.
function colorOf(el: HTMLVideoElement): VideoColorSpaceInit | null {
  try {
    const f = new VideoFrame(el, { timestamp: 0 })
    const c = f.colorSpace.toJSON()
    f.close()
    // в типах DOM этих значений пока нет, а Chromium их отдаёт
    if (['pq', 'hlg'].includes(String(c.transfer)) || c.matrix === 'rgb') return null
    return c
  } catch {
    return null
  }
}
