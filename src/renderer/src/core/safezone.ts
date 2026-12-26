// «Безопасные зоны»: где кадр закроет интерфейс площадки. Только подсказка на холсте — в экспорт не попадает.
// Вертикаль: объединение TikTok, Shorts и Reels (сверху вкладки и поиск, снизу ник и подпись, справа кнопки).
// Горизонталь и квадрат: классическая рамка 5% от краёв — за ней титры могут обрезаться на телевизорах и превью.

export function drawSafeZones(ctx: CanvasRenderingContext2D, w: number, h: number, px: number): void {
  ctx.save()
  const font = Math.max(11 * px, Math.round(w * 0.018))
  ctx.font = `600 ${font}px Inter, system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  const label = (text: string, x: number, y: number, align: CanvasTextAlign): void => {
    ctx.textAlign = align
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    const tw = ctx.measureText(text).width
    const bx = align === 'center' ? x - tw / 2 : align === 'right' ? x - tw : x
    ctx.fillRect(bx - font * 0.4, y - font * 0.7, tw + font * 0.8, font * 1.4)
    ctx.fillStyle = '#fca5a5'
    ctx.fillText(text, x, y)
  }
  if (h > w * 1.2) {
    const top = h * 0.085
    const bottom = h * 0.23
    const right = w * 0.13
    const rTop = h * 0.4
    const rBot = h - bottom
    ctx.fillStyle = 'rgba(239,68,68,0.2)'
    ctx.fillRect(0, 0, w, top)
    ctx.fillRect(0, h - bottom, w, bottom)
    ctx.fillRect(w - right, rTop, right, rBot - rTop)
    ctx.strokeStyle = 'rgba(248,113,113,0.85)'
    ctx.lineWidth = 1.5 * px
    ctx.setLineDash([8 * px, 6 * px])
    ctx.beginPath()
    ctx.moveTo(0, top)
    ctx.lineTo(w, top)
    ctx.moveTo(0, h - bottom)
    ctx.lineTo(w - right, h - bottom)
    ctx.lineTo(w - right, rTop)
    ctx.lineTo(w, rTop)
    ctx.stroke()
    label('вкладки и поиск', w / 2, top / 2, 'center')
    label('ник, подпись, музыка', (w - right) / 2, h - bottom / 2, 'center')
    ctx.save()
    ctx.translate(w - right / 2, (rTop + rBot) / 2)
    ctx.rotate(-Math.PI / 2)
    label('кнопки', 0, 0, 'center')
    ctx.restore()
  } else {
    const m = Math.min(w, h) * 0.05
    ctx.strokeStyle = 'rgba(248,113,113,0.85)'
    ctx.lineWidth = 1.5 * px
    ctx.setLineDash([8 * px, 6 * px])
    ctx.strokeRect(m, m, w - 2 * m, h - 2 * m)
    label('титры — внутри рамки', w / 2, m + font, 'center')
  }
  ctx.restore()
}
