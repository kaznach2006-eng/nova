// Настройки экспорта: размеры, битрейт, готовые профили площадок и масштабирование документа.
import { NovaDocument, Layer, AnimProp } from './document'

export type Quality = 'standard' | 'high' | 'max'

export interface ExportSettings {
  shortSide: number // короткая сторона кадра: 720 … 4320
  fps: number
  quality: Quality
  sharpen: number // 0..1, адаптивная резкость после рендера
  loud: boolean // довести громкость до уровня площадок (−14 LUFS)
}

export const SHORT_SIDES = [720, 1080, 1440, 2160, 4320]
export const FPS_OPTIONS = [24, 30, 60, 120]

export const QUALITY_INFO: { id: Quality; name: string; bpp: number }[] = [
  { id: 'standard', name: 'Обычное', bpp: 0.1 },
  { id: 'high', name: 'Высокое', bpp: 0.18 },
  { id: 'max', name: 'Максимум', bpp: 0.3 }
]

export interface ExportProfile {
  id: string
  name: string
  note: string
  settings: ExportSettings
}

export const EXPORT_PROFILES: ExportProfile[] = [
  {
    id: 'tiktok',
    name: 'TikTok, Shorts',
    note: 'Площадка сожмёт ролик ещё раз, поэтому битрейт взят с запасом.',
    settings: { shortSide: 1080, fps: 60, quality: 'high', sharpen: 0.35, loud: true }
  },
  {
    id: 'youtube',
    name: 'YouTube',
    note: 'Кадр 1440p: роликам крупнее 1080p YouTube обычно отводит больше битрейта.',
    settings: { shortSide: 1440, fps: 60, quality: 'high', sharpen: 0.25, loud: true }
  },
  {
    id: 'compact',
    name: 'Лёгкий файл',
    note: 'Для Discord и мессенджеров: меньше весит, качество скромнее.',
    settings: { shortSide: 720, fps: 30, quality: 'standard', sharpen: 0, loud: true }
  }
]

// Размер кадра на выходе: пропорции документа, обе стороны чётные (требование H.264)
export function exportSize(doc: NovaDocument, shortSide: number): { width: number; height: number; scale: number } {
  const scale = shortSide / Math.min(doc.width, doc.height)
  const even = (n: number): number => Math.max(2, Math.round((n * scale) / 2) * 2)
  return { width: even(doc.width), height: even(doc.height), scale }
}

export function exportBitrate(
  width: number,
  height: number,
  fps: number,
  quality: Quality,
  codec: VideoCodec = 'h264'
): number {
  const bpp = QUALITY_INFO.find((q) => q.id === quality)?.bpp ?? 0.18
  // HEVC при том же качестве обходится заметно меньшим битрейтом
  const [k, cap] = codec === 'hevc' ? [0.6, 240e6] : [1, 120e6]
  return Math.round(Math.min(cap, Math.max(2e6, width * height * fps * bpp * k)))
}

export type VideoCodec = 'h264' | 'hevc'

// Чем кодировать такой кадр: ffmpeg (NVENC) или встроенным кодером. error — почему нельзя.
export type ExportPlan = { engine: 'native' | 'builtin'; codec: VideoCodec } | { error: string }

export function exportPlan(
  width: number,
  height: number,
  caps: { h264: string | null; hevc: string | null } | null
): ExportPlan {
  const side = Math.max(width, height)
  if (side > 8192) return { error: `кадр ${width}×${height} больше предела в 8192 пикселя` }
  // H.264 открывается где угодно, поэтому HEVC — только когда кадр в H.264 уже не помещается
  if (side <= 4096) return { engine: caps?.h264 ? 'native' : 'builtin', codec: 'h264' }
  if (caps?.hevc) return { engine: 'native', codec: 'hevc' }
  return { error: 'для 8K нужен ffmpeg с кодером HEVC' }
}

// Та же композиция в другом размере. Увеличиваем сами слои, а не готовый кадр: текст и фигуры
// остаются чёткими, а видео берёт пиксели прямо из исходника.
export function scaleDocument(doc: NovaDocument, width: number, height: number): NovaDocument {
  const kx = width / doc.width
  const ky = height / doc.height
  const k = Math.min(kx, ky)
  if (Math.abs(kx - 1) < 1e-6 && Math.abs(ky - 1) < 1e-6) return doc
  // во сколько раз меняется значение свойства (остальные свойства безразмерные)
  const factor = (l: Layer, p: AnimProp): number => {
    if (p === 'z') return k
    if (p === 'x') return kx
    if (p === 'y') return ky
    if (p === 'blur') return k // радиус ctx.filter задан в пикселях кадра
    if (p === 'scale') return l.kind === 'scene' || l.kind === 'camera' ? 1 : k // кадр вложенной сцены уже вырос сам, а у камеры это приближение
    return 1
  }
  const one = (l: Layer): Layer => {
    const out: Layer = {
      ...l,
      x: l.x * kx,
      y: l.y * ky,
      scale: l.scale * factor(l, 'scale'),
      blur: l.blur ? l.blur * k : l.blur,
      shadowBlur: l.shadowBlur ? l.shadowBlur * k : l.shadowBlur,
      shadowX: l.shadowX ? l.shadowX * k : l.shadowX,
      shadowY: l.shadowY ? l.shadowY * k : l.shadowY,
      z: l.z ? l.z * k : l.z,
      wiggle: l.wiggle && { ...l.wiggle, move: (l.wiggle.move ?? 0) * k },
      bind: l.bind && { ...l.bind, x: l.bind.x * kx, y: l.bind.y * ky, z: (l.bind.z ?? 0) * k, scale: l.bind.scale * k }
    }
    if (l.kind === 'scene') {
      if (l.radius) out.radius = l.radius * k // у сцены растёт сам кадр, а не масштаб
      out.width = width
      out.height = height
    }
    if (l.keys) {
      const keys: NonNullable<Layer['keys']> = {}
      for (const p of Object.keys(l.keys) as AnimProp[]) {
        const f = factor(l, p)
        keys[p] = f === 1 ? l.keys[p] : l.keys[p]?.map((key) => ({ ...key, v: key.v * f }))
      }
      out.keys = keys
    }
    return out
  }
  return {
    ...doc,
    width,
    height,
    layers: doc.layers.map(one),
    scenes: doc.scenes?.map((s) => ({ ...s, layers: s.layers.map(one) }))
  }
}
