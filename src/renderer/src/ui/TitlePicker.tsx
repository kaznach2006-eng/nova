// Карточки стилей титра и выбор главного слова.
import { useEffect, useRef, useState } from 'react'
import { bus } from '../core/appBus'
import type { Layer, NovaDocument } from '../core/document'
import { fontsReady } from '../core/fonts'
import { drawStage, hasHero, loadShots, needsShots, STAGE_IDS, STAGES, stageFit, type StageId } from '../core/stage'
import { shotsAt } from '../core/stageShots'
import { drawTitle, hotWords, TITLE_IDS, TITLES, titleSize, titleTime, wordsOf, type TitleId } from '../core/titles'

const [W, H] = [78, 56]

function sample(style: TitleId): Layer {
  const { text, hot } = TITLES[style].sample
  const l: Layer = {
    id: style, kind: 'text', name: '', x: 0, y: 0, scale: 1, rotation: 0, opacity: 1,
    text, title: { style, hot: [hot] }, fontSize: 100, wrap: 330
  } as Layer
  return l
}

function paint(c: HTMLCanvasElement, style: TitleId, age: number): void {
  const g = c.getContext('2d')
  if (!g) return
  const l = { ...sample(style), _age: age }
  const { w, h } = titleSize(l)
  const k = Math.min((W - 14) / w, (H - 16) / h)
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, c.width, c.height)
  g.setTransform((c.width / W) * k, 0, 0, (c.height / H) * k, c.width / 2, c.height / 2)
  drawTitle(g, l)
}

function Card(props: { style: TitleId; on: boolean; onPick: () => void }): JSX.Element {
  const { style } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const raf = useRef(0)
  const rest = (): void => {
    cancelAnimationFrame(raf.current)
    if (canvas.current) paint(canvas.current, style, 3)
  }
  useEffect(() => {
    let alive = true
    const c = canvas.current
    if (c) {
      c.width = W * Math.max(2, window.devicePixelRatio)
      c.height = H * Math.max(2, window.devicePixelRatio)
    }
    void fontsReady.then(() => alive && rest())
    return () => {
      alive = false
      cancelAnimationFrame(raf.current)
    }
  }, [style])
  // под курсором карточка показывает, как титр собирается
  const play = (): void => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    cancelAnimationFrame(raf.current)
    const from = performance.now()
    const span = titleTime(sample(style)) + 0.2
    const tick = (): void => {
      const age = (performance.now() - from) / 1000
      if (age > span || !canvas.current) return rest()
      paint(canvas.current, style, age)
      raf.current = requestAnimationFrame(tick)
    }
    tick()
  }
  return (
    <button type="button" className="title-card" title={TITLES[style].hint} aria-pressed={props.on} onClick={props.onPick} onPointerEnter={play} onPointerLeave={rest}>
      <canvas ref={canvas} aria-hidden="true" />
      <span>{TITLES[style].name}</span>
    </button>
  )
}

// Сцена под титром: настоящий титр слоя на настоящих кадрах ролика, в миниатюре
const [SW, SH] = [168, 224]
const scratch = document.createElement('canvas')
function StageCard(props: { layer: Layer; kind: StageId; shots: string[]; onPick: () => void }): JSX.Element {
  const { layer: l, kind, shots } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const style = l.title?.style ?? 'poster'
  useEffect(() => {
    let alive = true
    const t = TITLES[style]
    const made: Layer = {
      ...l, x: SW / 2, scale: 1, rotation: 0, opacity: 1, inPoint: undefined, outPoint: undefined, keys: undefined,
      fontSize: SW * t.size, wrap: SW * t.wide, align: hasHero({ kind }) && style !== 'bars' && style !== 'log' ? 'center' : t.align,
      stage: { kind, shots }, _age: 60
    }
    made.y = SH * 0.36
    if (hasHero(made.stage)) Object.assign(made, stageFit(made, { width: SW, height: SH } as NovaDocument))
    void Promise.all([fontsReady, ...loadShots([made])]).then(() => {
      const g = alive && canvas.current?.getContext('2d')
      if (!g) return
      g.clearRect(0, 0, SW, SH)
      if (kind === 'frame' || kind === 'glow') {
        g.fillStyle = '#39405a'
        g.fillRect(0, 0, SW, SH)
        const img = new Image()
        img.onload = () => {
          if (!alive) return
          const k = Math.max(SW / img.width, SH / img.height)
          g.drawImage(img, (SW - img.width * k) / 2, (SH - img.height * k) / 2, img.width * k, img.height * k)
          finish(g)
        }
        if (shots[0]) img.src = shots[0]
        else finish(g)
      } else finish(g)
    })
    const finish = (g: CanvasRenderingContext2D): void => {
      scratch.width = SW
      scratch.height = SH
      drawStage(g, scratch.getContext('2d') as CanvasRenderingContext2D, SW, SH, made, 60, 120)
      g.save()
      g.translate(made.x, made.y)
      drawTitle(g, made)
      g.restore()
    }
    return () => {
      alive = false
    }
  }, [kind, shots, style, l.text, l.color, l.accent, l.title?.hot])
  return (
    <button type="button" className="title-card stage-card" title={STAGES[kind].hint} aria-pressed={l.stage?.kind === kind} onClick={props.onPick}>
      <canvas ref={canvas} width={SW} height={SH} aria-hidden="true" />
      <span>{STAGES[kind].name}</span>
    </button>
  )
}

const NO_SHOTS: string[] = []
export function StagePicker(props: { layer: Layer; onPreview: () => void }): JSX.Element {
  const l = props.layer
  const [found, setFound] = useState<string[]>(NO_SHOTS)
  const own = l.stage?.shots
  useEffect(() => {
    if (own) return
    let alive = true
    void shotsAt(bus.getDocument(), l.inPoint ?? 0).then((s) => alive && setFound(s))
    return () => {
      alive = false
    }
  }, [l.id, l.inPoint, own])
  const shots = own ?? found
  const pick = async (kind: StageId | null): Promise<void> => {
    if (kind && kind === l.stage?.kind) return props.onPreview()
    const need = needsShots(kind)
    const set = need && !own ? await shotsAt(bus.getDocument(), l.inPoint ?? 0) : undefined
    bus.dispatch({ type: 'layer.stage', payload: { id: l.id, kind, shots: set } })
    if (kind) props.onPreview()
  }
  const retake = async (): Promise<void> => {
    const doc = bus.getDocument()
    const set = await shotsAt(doc, doc.time)
    if (set.length && l.stage) bus.dispatch({ type: 'layer.stage', payload: { id: l.id, kind: l.stage.kind, shots: set } })
  }
  return (
    <>
      <div className="sep">Сцена под титром</div>
      <div className="title-grid stage-grid" role="group" aria-label="Сцена под титром">
        {STAGE_IDS.map((kind) => (
          <StageCard key={kind} layer={l} kind={kind} shots={shots} onPick={() => void pick(kind)} />
        ))}
      </div>
      <div className="fit-row">
        <button type="button" className="spd-chip" aria-pressed={!l.stage} title="Титр стоит прямо поверх видео" onClick={() => void pick(null)}>
          Без сцены
        </button>
        {needsShots(l.stage?.kind) && (
          <button type="button" className="spd-chip" title="Поставить в карточку тот кадр ролика, на котором сейчас бегунок" onClick={() => void retake()}>
            Кадр с бегунка
          </button>
        )}
      </div>
    </>
  )
}

export function TitlePicker(props: { layer: Layer; onPreview: () => void }): JSX.Element {
  const l = props.layer
  const now = l.title?.style
  const words = wordsOf(l.text ?? '')
  const hot = hotWords(l)
  const pick = (style: TitleId | null): void => {
    if (style === (now ?? null)) return props.onPreview()
    bus.dispatch({ type: 'layer.title', payload: { id: l.id, style } })
    if (style) props.onPreview()
  }
  const toggle = (i: number): void => {
    if (!now) return
    const next = hot.includes(i) ? hot.filter((x) => x !== i) : [...hot, i].sort((a, b) => a - b)
    bus.dispatch({ type: 'layer.title', payload: { id: l.id, style: now, hot: next } })
  }
  return (
    <>
      {now && words.length > 1 && (
        <div className="hot-words" role="group" aria-label="Главное слово" title="Клик по слову выделяет его в стиле титра">
          <span className="hot-name">Главное слово</span>
          {words.map((w, i) => (
            <button key={i} type="button" className="hot-word" aria-pressed={hot.includes(i)} onClick={() => toggle(i)}>
              {w}
            </button>
          ))}
        </div>
      )}
      <div className="title-grid" role="group" aria-label="Стиль титра">
        {TITLE_IDS.map((id) => (
          <Card key={id} style={id} on={now === id} onPick={() => pick(id)} />
        ))}
      </div>
      <button type="button" className="spd-chip title-plain" aria-pressed={!now} title="Обычный текст: шрифт, обводка и появление настраиваются вручную" onClick={() => pick(null)}>
        Без стиля
      </button>
    </>
  )
}
