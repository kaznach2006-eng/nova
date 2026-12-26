// Шрифты титров. Первые лежат рядом с программой (открытая лицензия, src/fonts/licenses), остальные есть в любой Windows.
import { forgetLayouts } from './textDraw'

const files = import.meta.glob('../fonts/*.ttf', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

const OWN: { family: string; file: string; weight?: string; italic?: string; sort: string }[] = [
  { family: 'Sofia Sans Extra Condensed', file: 'SofiaSansExtraCondensed', weight: '1 1000', sort: 'sans-serif' },
  { family: 'Oswald', file: 'Oswald', weight: '200 700', sort: 'sans-serif' },
  { family: 'Unbounded', file: 'Unbounded', weight: '200 900', sort: 'sans-serif' },
  { family: 'Montserrat', file: 'Montserrat', weight: '100 900', sort: 'sans-serif' },
  { family: 'Manrope', file: 'Manrope', weight: '200 800', sort: 'sans-serif' },
  { family: 'Playfair Display', file: 'Playfair', weight: '400 900', italic: 'PlayfairItalic', sort: 'serif' },
  { family: 'Cormorant', file: 'Cormorant', weight: '300 700', italic: 'CormorantItalic', sort: 'serif' },
  { family: 'Yeseva One', file: 'YesevaOne', sort: 'serif' },
  { family: 'Caveat', file: 'Caveat', weight: '400 700', sort: 'cursive' },
  { family: 'Marck Script', file: 'MarckScript', sort: 'cursive' },
  { family: 'Tektur', file: 'Tektur', weight: '400 900', sort: 'sans-serif' },
  { family: 'JetBrains Mono', file: 'JetBrainsMono', weight: '100 800', sort: 'monospace' },
  { family: 'Press Start 2P', file: 'PressStart2P', sort: 'monospace' },
  { family: 'Rubik Dirt', file: 'RubikDirt', sort: 'sans-serif' },
  { family: 'Rubik Wet Paint', file: 'RubikWetPaint', sort: 'sans-serif' },
  { family: 'Shantell Sans', file: 'ShantellSans', weight: '300 800', sort: 'cursive' }
]

// Кадр нельзя рисовать раньше: буквы встали бы запасным шрифтом, и в файл ушёл бы он
export const fontsReady: Promise<void> = Promise.all(
  OWN.flatMap((f) =>
    [f.file, f.italic].map(async (file, i) => {
      const src = file && files[`../fonts/${file}.ttf`]
      if (!src) return
      const face = new FontFace(f.family, `url("${src}")`, { weight: f.weight ?? '400', style: i ? 'italic' : 'normal' })
      document.fonts.add(face)
      await face.load().catch(() => console.error(`шрифт ${f.family} не загрузился`))
    })
  )
).then(forgetLayouts)

export const FONT_FAMILIES = [
  ...OWN.map((f) => ({ label: f.family, value: `"${f.family}", ${f.sort}` })),
  { label: 'Segoe UI', value: 'Segoe UI, sans-serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Arial Black', value: '"Arial Black", sans-serif' },
  { label: 'Bahnschrift', value: 'Bahnschrift, sans-serif' },
  { label: 'Impact', value: 'Impact, sans-serif' },
  { label: 'Trebuchet MS', value: '"Trebuchet MS", sans-serif' },
  { label: 'Verdana', value: 'Verdana, sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", serif' },
  { label: 'Segoe Print', value: '"Segoe Print", cursive' },
  { label: 'Comic Sans MS', value: '"Comic Sans MS", cursive' },
  { label: 'Courier New', value: '"Courier New", monospace' }
]
export const DEFAULT_FONT = 'Segoe UI, sans-serif'
