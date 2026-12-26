// Эмодзи-реакции поверх ролика (как стикеры в TikTok): цветной смайл текстом, выскакивает с отскоком
// и чуть качается, через 2 с исчезает. Всё — обычный текстовый слой с ключами: можно править.
import { bus } from './appBus'
import { overlaySpan } from './importMedia'

export const EMOJI = [
  '😂', '🤣', '😭', '💀', '😱', '😳', '🤯', '😎',
  '🥶', '😡', '🤡', '😈', '👀', '🫡', '🙏', '👏',
  '👍', '👎', '💪', '🤝', '❤️', '💔', '🔥', '💯',
  '⚡', '💥', '💣', '🚨', '⚠️', '❌', '✅', '❓',
  '❗', '🎉', '🏆', '👑', '💸', '💰', '🚗', '🚓'
]
const FONT = "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif"
const LIFE = 2 // секунд на экране, если не задано иначе

export interface EmojiOpts {
  x?: number
  y?: number
  size?: number // доля меньшей стороны кадра (0.22)
  t?: number // секунда появления (плейхед)
  length?: number
}

export function addEmoji(char: string, o: EmojiOpts = {}): string {
  const text = [...char.trim()].slice(0, 8).join('')
  if (!text) throw new Error('пустой эмодзи')
  const doc = bus.getDocument()
  const t = Math.max(0, o.t ?? doc.time)
  const span = overlaySpan(t, Math.max(0.3, o.length ?? LIFE))
  const t0 = span.inPoint ?? t
  bus.beginTransaction()
  try {
    bus.apply({
      type: 'layer.add',
      payload: {
        kind: 'text',
        text,
        name: `Эмодзи ${text}`,
        color: '#ffffff',
        fontFamily: FONT,
        fontSize: Math.round(Math.min(doc.width, doc.height) * Math.max(0.05, Math.min(0.8, o.size ?? 0.22))),
        x: o.x ?? doc.width * 0.72,
        y: o.y ?? doc.height * 0.4,
        fadeOut: 0.15,
        ...span
      }
    })
    const id = bus.getDocument().layers.at(-1)?.id as string
    // выскок: 0 → 118% за 0,12 с → 100%; лёгкий наклон туда-обратно
    const keys: [Parameters<typeof key>[1], number, number][] = [
      ['scale', 0, 0],
      ['scale', 0.12, 1.18],
      ['scale', 0.24, 1],
      ['rotation', 0, -14],
      ['rotation', 0.18, 8],
      ['rotation', 0.34, 0]
    ]
    for (const [prop, dt, v] of keys) key(id, prop, t0 + dt, v)
    bus.apply({ type: 'key.ease', payload: { id, prop: 'scale', ease: 'out' } })
    return id
  } finally {
    bus.endTransaction()
  }
}

function key(id: string, prop: 'scale' | 'rotation', t: number, v: number): void {
  bus.apply({ type: 'key.set', payload: { id, prop, t: +t.toFixed(3), v } })
}
