// Офлайн-экспорт композиции в MP4 (H.264) через WebCodecs VideoEncoder + встроенный муксер.
// Не в реальном времени: каждый кадр рендерится точно на свой момент t, видео-слои перематываются
// и ожидаются (seekVideos), поэтому результат детерминирован и без пропусков кадров.
import { fxChain } from './voicefx'
import { NovaDocument } from './document'
import { renderDocument } from './renderer'
import { loadImages } from './images'
import { holdVideos, loadVideos, seekVideos } from './video'
import { hasSound } from './audio'
import { ShotReader } from './shots'
import { limitPeaks } from './limiter'
import { matchLoudness } from './loudness'
import { soundSlice } from './sound'
import { duckCurve, levelAt, loadDuck } from './duck'
import { flattenMedia, type MediaInstance } from './scenes'
import { scaleDocument } from './exportSettings'
import { createEnhancer } from './enhance'
import { createYuvConverter, type YuvConverter } from './yuv'
import { muxMp4, Mp4Sample, Mp4Audio } from './mp4'

// Уровни H.264: [байт уровня, макроблоков в секунду, макроблоков в кадре, битрейт для High, бит/с].
// Берём наименьший уровень, в который помещается ролик, — так файл откроет больше устройств.
const LEVELS: [string, number, number, number][] = [
  ['1f', 108000, 3600, 17.5e6],
  ['28', 245760, 8192, 25e6],
  ['2a', 522240, 8704, 62.5e6],
  ['32', 589824, 22080, 168e6],
  ['33', 983040, 36864, 300e6],
  ['34', 2073600, 36864, 300e6],
  ['3c', 4177920, 139264, 300e6] // 6.0 — ради 4K при 120 к/с
]
// Профили от лучшего сжатия к простому: High, Main, Baseline
const PROFILES = ['6400', '4d40', '4200']

export function mp4Supported(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'
}

async function pickCodec(width: number, height: number, fps: number, bitrate: number): Promise<string | null> {
  const mb = Math.ceil(width / 16) * Math.ceil(height / 16)
  const fits = LEVELS.filter(([, mbps, fs, br]) => mb <= fs && mb * fps <= mbps && bitrate <= br)
  for (const profile of PROFILES) {
    for (const [level] of fits) {
      const codec = `avc1.${profile}${level}`
      try {
        const s = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate, framerate: fps })
        if (s.supported) return codec
      } catch {
        /* перебираем дальше */
      }
    }
  }
  return null
}

export interface Mp4Options {
  width?: number // размер кадра на выходе (по умолчанию — как у документа)
  height?: number
  fps?: number
  bitrate?: number
  sharpen?: number // 0..1, адаптивная резкость после рендера
  loud?: boolean // довести общую громкость до уровня площадок
  audio?: boolean // подмешивать звук video-слоёв (по умолчанию да)
  from?: number // кусок ролика, секунды (по умолчанию весь)
  to?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

const SR = 48000 // частота дискретизации аудио-микса

// Кусок ролика для экспорта: [начало, конец] внутри длины, не короче кадра
export function spanOf(doc: NovaDocument, o: Pick<Mp4Options, 'from' | 'to' | 'fps'>): [number, number] {
  const a = Math.max(0, Math.min(doc.duration, o.from ?? 0))
  const b = Math.min(doc.duration, Math.max(a + 1 / (o.fps ?? 30), o.to ?? doc.duration))
  return [Math.min(a, b), b]
}

// Микс до конца куска, без того, что раньше его начала
async function mixSpan(doc: NovaDocument, o: Mp4Options): Promise<AudioBuffer | null> {
  const [a, b] = spanOf(doc, o)
  const mixed = await mixAudio(doc, b, { loud: o.loud })
  if (!mixed || a <= 0) return mixed
  const skip = Math.min(mixed.length - 1, Math.round(a * mixed.sampleRate))
  const out = new AudioBuffer({ length: Math.max(1, mixed.length - skip), numberOfChannels: mixed.numberOfChannels, sampleRate: mixed.sampleRate })
  for (let c = 0; c < mixed.numberOfChannels; c++) out.copyToChannel(mixed.getChannelData(c).subarray(skip), c)
  return out
}
const CH = 2

interface MixOptions {
  rate?: number
  channels?: number
  loud?: boolean
  pick?: (v: MediaInstance) => boolean // какие дорожки слушать
  track?: number // звуковая дорожка файлов вместо выбранной в слоях
}

// Офлайн-микс звука всех слышимых видео (в т.ч. внутри вложенных сцен) в один стерео-буфер.
// Источники без звука пропускает.
export async function mixAudio(doc: NovaDocument, duration: number, o: MixOptions = {}): Promise<AudioBuffer | null> {
  const rate = o.rate ?? SR
  if (typeof OfflineAudioContext === 'undefined') return null
  const length = Math.max(1, Math.ceil(duration * rate))
  const octx = new OfflineAudioContext(o.channels ?? CH, length, rate)
  const whole = new Map<string, AudioBuffer | null>() // куски одной записи декодируем один раз
  let placed = 0
  await loadDuck(doc)
  const media = flattenMedia(doc)
  const duck = duckCurve(doc, media)
  for (const v of media) {
    if (v.volume <= 0 || (o.pick && !o.pick(v))) continue
    const winStart = Math.max(0, v.start, v.shift)
    const wanted = Math.min(duration, v.end)
    if (wanted <= winStart) continue
    const from = (winStart - v.shift) * v.rate
    const slice = await soundSlice(v.layer.src as string, from, (wanted - winStart) * v.rate, v.rate, rate, whole, o.track ?? v.layer.audioTrack)
    if (!slice) continue
    const winEnd = Math.min(wanted, winStart + (slice.buffer.duration - slice.offset) / slice.rate) // источник может быть короче
    if (winEnd <= winStart) continue
    const src = octx.createBufferSource()
    src.buffer = slice.buffer
    src.playbackRate.value = slice.rate
    const g = octx.createGain()
    if (!v.fades.length && !v.levels.length && !v.layer.duck) {
      g.gain.value = v.volume
    } else {
      // проявления/угасания и кросс-фейды стыков — кривой громкости по всему окну (шаг 10 мс)
      const n = Math.max(2, Math.ceil((winEnd - winStart) * 100))
      const curve = new Float32Array(n)
      for (let i = 0; i < n; i++) curve[i] = levelAt(v, duck, winStart + ((winEnd - winStart) * i) / (n - 1))
      g.gain.setValueCurveAtTime(curve, winStart, winEnd - winStart)
    }
    if (v.layer.voiceFx) {
      const fx = fxChain(octx, v.layer.voiceFx)
      src.connect(fx.input)
      fx.output.connect(g)
    } else src.connect(g)
    g.connect(octx.destination)
    src.start(winStart, slice.offset, (winEnd - winStart) * slice.rate)
    placed++
  }
  if (placed === 0) return null
  const mixed = await octx.startRendering()
  if (o.loud) matchLoudness(mixed)
  limitPeaks(mixed)
  return mixed
}

// Закодировать стерео-AudioBuffer в AAC-LC (mp4a.40.2) кадрами по 1024 сэмпла.
async function encodeAac(buffer: AudioBuffer): Promise<Mp4Audio | null> {
  if (typeof AudioEncoder === 'undefined') return null
  const sr = buffer.sampleRate
  const ch = Math.min(2, buffer.numberOfChannels)
  const samples: Uint8Array[] = []
  let asc: Uint8Array | null = null
  let encErr: unknown = null
  const enc = new AudioEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !asc) {
        const d = meta.decoderConfig.description
        asc = d instanceof Uint8Array ? d.slice() : new Uint8Array(d as ArrayBuffer).slice()
      }
      const buf = new Uint8Array(chunk.byteLength)
      chunk.copyTo(buf)
      samples.push(buf)
    },
    error: (e) => {
      encErr = e
    }
  })
  enc.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: ch, bitrate: 192000 })

  const block = 1024
  const total = buffer.length
  const ch0 = buffer.getChannelData(0)
  const ch1 = ch > 1 ? buffer.getChannelData(1) : ch0
  for (let off = 0; off < total; off += block) {
    const n = Math.min(block, total - off)
    const data = new Float32Array(n * ch) // f32-planar
    data.set(ch0.subarray(off, off + n), 0)
    if (ch > 1) data.set(ch1.subarray(off, off + n), n)
    const ad = new AudioData({
      format: 'f32-planar',
      sampleRate: sr,
      numberOfFrames: n,
      numberOfChannels: ch,
      timestamp: Math.round((off / sr) * 1e6),
      data
    })
    enc.encode(ad)
    ad.close()
  }
  await enc.flush()
  enc.close()
  if (encErr) throw encErr
  if (!asc || samples.length === 0) return null
  return { samples, asc, sampleRate: sr, channels: ch }
}

export interface Mp4Result {
  blob: Blob
  audio: boolean // попала ли аудиодорожка в файл
}

// Отрисовать ролик кадр за кадром в выходном размере и отдать каждый готовый кадр в emit.
// Общая часть обоих движков: WebCodecs и ffmpeg получают один и тот же кадр.
async function renderFrames(
  source: NovaDocument,
  width: number,
  height: number,
  opts: Mp4Options,
  emit: (image: HTMLCanvasElement, yuv: YuvConverter | null, i: number) => Promise<void>
): Promise<{ doc: NovaDocument; yuv: boolean }> {
  const fps = opts.fps ?? 30
  // композиция пересчитана под выходной размер — рендерим сразу в нём, а не растягиваем кадр
  const doc = scaleDocument(source, width, height)
  await loadImages(doc)
  await loadVideos(doc)
  const off = document.createElement('canvas')
  off.width = width
  off.height = height
  const octx = off.getContext('2d')
  if (!octx) throw new Error('нет 2D-контекста для экспорта')
  octx.imageSmoothingQuality = 'high'
  const sharpen = opts.sharpen ?? 0
  const enhancer = sharpen > 0 ? createEnhancer(width, height) : null
  const yuv = createYuvConverter(width, height) // кадр в BT.709; без него кодер пишет BT.601
  const [from, to] = spanOf(source, opts)
  const total = Math.max(1, Math.round((to - from) * fps))
  let told = 0
  const shots = new ShotReader(doc, fps)
  try {
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new DOMException('Экспорт отменён', 'AbortError')
      const t = from + i / fps
      await shots.step(t)
      await seekVideos(doc, t, 15000, shots.frames) // остальные видео — перемоткой
      renderDocument(octx, { ...doc, time: t }, null, true, shots.frames)
      await emit(enhancer ? enhancer.apply(off, sharpen) : off, yuv, i)
      // интерфейсу хватает десяти обновлений в секунду; заодно даём ему обработать «Отменить»
      if (performance.now() - told > 100 || i === total - 1) {
        told = performance.now()
        opts.onProgress?.(i + 1, total)
        await new Promise((r) => setTimeout(r))
      }
    }
  } finally {
    shots.dispose()
    enhancer?.dispose()
    yuv?.dispose()
    off.width = off.height = 0 // 8K-холст — 130 МБ: отдаём память сразу
  }
  return { doc, yuv: !!yuv }
}

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2) // кодеры требуют чётные размеры

// Экспорт через ffmpeg (NVENC): файл пишется сразу на диск. Путь уже выбран в pickFile().
export async function exportNative(
  source: NovaDocument,
  codec: 'h264' | 'hevc',
  opts: Mp4Options = {}
): Promise<{ size: number; audio: boolean }> {
  const free = holdVideos()
  try {
    return await encodeNative(source, codec, opts)
  } finally {
    free()
  }
}

async function encodeNative(source: NovaDocument, codec: 'h264' | 'hevc', opts: Mp4Options): Promise<{ size: number; audio: boolean }> {
  const api = window.novaExport
  if (!api) throw new Error('экспорт через ffmpeg доступен только в приложении')
  const width = even(opts.width ?? source.width)
  const height = even(opts.height ?? source.height)
  const fps = opts.fps ?? 30
  let audio: NativeAudio | undefined
  await loadVideos(source)
  if (opts.audio !== false && hasSound(source)) {
    const mixed = await mixSpan(source, opts)
    if (mixed) audio = interleave(mixed)
  }
  try {
    await api.start({ width, height, fps, bitrate: opts.bitrate ?? 10_000_000, codec, audio })
    await renderFrames(source, width, height, opts, async (image, yuv) => {
      if (!yuv) throw new Error(`видеокарта не тянет кадр ${width}×${height}`)
      await api.write(yuv.bytes(image))
    })
    return { size: await api.finish(), audio: !!audio }
  } catch (err) {
    await api.abort()
    throw err
  }
}

interface NativeAudio {
  pcm: ArrayBuffer
  sampleRate: number
  channels: number
}

function interleave(buffer: AudioBuffer): NativeAudio {
  const channels = buffer.numberOfChannels
  const out = new Float32Array(buffer.length * channels)
  for (let c = 0; c < channels; c++) {
    const src = buffer.getChannelData(c)
    for (let i = 0; i < src.length; i++) out[i * channels + c] = src[i]
  }
  return { pcm: out.buffer, sampleRate: buffer.sampleRate, channels }
}

// Экспорт встроенным кодером Chromium. Возвращает MP4 (H.264 + при наличии слышимого видео — AAC-звук).
export async function exportMp4(source: NovaDocument, opts: Mp4Options = {}): Promise<Mp4Result> {
  const free = holdVideos()
  try {
    return await encodeMp4(source, opts)
  } finally {
    free()
  }
}

async function encodeMp4(source: NovaDocument, opts: Mp4Options): Promise<Mp4Result> {
  if (!mp4Supported()) throw new Error('WebCodecs VideoEncoder недоступен в этой среде')
  const fps = opts.fps ?? 30
  const width = even(opts.width ?? source.width)
  const height = even(opts.height ?? source.height)
  const bitrate = opts.bitrate ?? 10_000_000
  const codec = await pickCodec(width, height, fps, bitrate)
  if (!codec) throw new Error('H.264 (avc1) не поддерживается этим VideoEncoder')

  const samples: Mp4Sample[] = []
  let avcC: Uint8Array | null = null
  let failure: unknown = null // ошибка кодера приходит вне нашего стека — запоминаем и бросаем сами

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !avcC) {
        const d = meta.decoderConfig.description
        avcC = d instanceof Uint8Array ? d.slice() : new Uint8Array(d as ArrayBuffer).slice()
      }
      const buf = new Uint8Array(chunk.byteLength)
      chunk.copyTo(buf)
      samples.push({ data: buf, key: chunk.type === 'key' })
    },
    error: (e) => {
      failure = e
    }
  })

  encoder.configure({
    codec,
    width,
    height,
    bitrate,
    framerate: fps,
    latencyMode: 'quality',
    // length-prefixed AVCC-поток (а не Annex-B) — именно он нужен контейнеру MP4
    avc: { format: 'avc' }
  })

  const usPerFrame = 1_000_000 / fps
  const gop = Math.max(1, Math.round(fps)) // ключевой кадр раз в секунду
  let rendered: { doc: NovaDocument; yuv: boolean }
  try {
    rendered = await renderFrames(source, width, height, opts, async (image, yuv, i) => {
      if (failure) throw failure
      const timing = { timestamp: Math.round(i * usPerFrame), duration: Math.round(usPerFrame) }
      const frame = yuv ? yuv.frame(image, timing) : new VideoFrame(image, timing)
      encoder.encode(frame, { keyFrame: i % gop === 0 })
      frame.close()
      // не захлёбываться очередью кодера на длинных роликах
      while (encoder.encodeQueueSize > 4 && !failure) await new Promise((r) => setTimeout(r, 4))
    })
    await encoder.flush()
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }
  if (failure) throw failure
  if (!avcC) throw new Error('кодер не вернул avcC-описание — невозможно собрать MP4')

  // Звук: офлайн-микс слышимых видео-слоёв → AAC → вторая дорожка.
  const { doc, yuv } = rendered
  let audio: Mp4Audio | null = null
  if (opts.audio !== false && hasSound(doc)) {
    try {
      const mixed = await mixSpan(doc, opts)
      if (mixed) audio = await encodeAac(mixed)
    } catch {
      audio = null // звук не удалось собрать — отдаём видео без него
    }
  }

  return { blob: muxMp4(samples, avcC, width, height, fps, audio, yuv ? 1 : 6), audio: !!audio }
}
