// Готовые образы (пресеты эффектов): один клик — цельный «look».
// Общий источник для UI и MCP. Пресет задаёт полный набор цвето-эффектов и тоновые кривые;
// применение сбрасывает цвето-поля в значения пресета (blur/тень/маску не трогает).
import { ColorCurves } from './document'

export interface EffectPreset {
  id: string // слуг для MCP
  name: string // подпись в UI
  brightness?: number
  contrast?: number
  saturate?: number
  grayscale?: number
  sepia?: number
  hue?: number
  invert?: number
  curves?: ColorCurves
}

export const PRESETS: EffectPreset[] = [
  { id: 'neutral', name: 'Сброс' },
  {
    id: 'cinematic',
    name: 'Кино',
    contrast: 1.08,
    saturate: 1.05,
    curves: {
      rgb: [[0, 0], [60, 42], [195, 214], [255, 255]],
      r: [[0, 18], [128, 150], [255, 255]],
      b: [[0, 0], [128, 112], [255, 236]]
    }
  },
  {
    id: 'warm',
    name: 'Тёплый',
    brightness: 1.03,
    saturate: 1.08,
    curves: {
      r: [[0, 16], [128, 150], [255, 255]],
      b: [[0, 0], [128, 116], [255, 238]]
    }
  },
  {
    id: 'cold',
    name: 'Холодный',
    contrast: 1.05,
    saturate: 1.04,
    curves: {
      b: [[0, 16], [128, 150], [255, 255]],
      r: [[0, 0], [128, 116], [255, 240]]
    }
  },
  {
    id: 'vintage',
    name: 'Винтаж',
    contrast: 0.92,
    saturate: 0.82,
    sepia: 0.35,
    curves: { rgb: [[0, 28], [128, 128], [255, 232]] }
  },
  {
    id: 'pop',
    name: 'Поп',
    brightness: 1.03,
    contrast: 1.12,
    saturate: 1.35
  },
  {
    id: 'bw',
    name: 'Ч/Б',
    grayscale: 1,
    contrast: 1.2,
    curves: { rgb: [[0, 0], [64, 44], [192, 212], [255, 255]] }
  },
  {
    id: 'noir',
    name: 'Нуар',
    grayscale: 1,
    brightness: 0.96,
    contrast: 1.4,
    curves: { rgb: [[0, 0], [48, 22], [128, 128], [208, 238], [255, 255]] }
  }
]

export function presetById(id: string): EffectPreset | undefined {
  return PRESETS.find((p) => p.id === id)
}
