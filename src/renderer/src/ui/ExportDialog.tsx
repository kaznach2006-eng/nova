// Окно экспорта: профиль площадки, размер, частота, качество, резкость и честный предпросмотр 1:1.
import { useEffect, useRef, useState, type JSX } from 'react'
import type { NovaDocument } from '../core/document'
import {
  EXPORT_PROFILES,
  FPS_OPTIONS,
  QUALITY_INFO,
  SHORT_SIDES,
  exportBitrate,
  exportPlan,
  exportSize,
  scaleDocument,
  type ExportPlan,
  type ExportSettings
} from '../core/exportSettings'
import { chaptersOf } from '../core/chapters'
import { createEnhancer } from '../core/enhance'
import { renderDocument } from '../core/renderer'
import { Icon } from './Icon'

const PW = 440
const PH = 220
const STORE = 'nova.export'

function loadSettings(): ExportSettings {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '') as Partial<ExportSettings>
    if (s.shortSide && s.fps && s.quality) return { ...EXPORT_PROFILES[0].settings, ...s }
  } catch {
    /* настроек ещё нет */
  }
  return EXPORT_PROFILES[0].settings
}

const same = (a: ExportSettings, b: ExportSettings): boolean =>
  a.shortSide === b.shortSide && a.fps === b.fps && a.quality === b.quality && a.sharpen === b.sharpen && a.loud === b.loud

function formatSize(bytes: number): string {
  const mb = bytes / 1024 / 1024
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} ГБ` : `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} МБ`
}
function formatTime(sec: number): string {
  const s = Math.max(1, Math.round(sec))
  return s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин ${String(s % 60).padStart(2, '0')} с`
}

// Самый детальный участок кадра: на ровном небе разницу «до/после» не увидеть
function findDetail(full: HTMLCanvasElement): { x: number; y: number } {
  const w = 160
  const h = Math.max(1, Math.round((160 * full.height) / full.width))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const x = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  x.drawImage(full, 0, 0, w, h)
  const d = x.getImageData(0, 0, w, h).data
  const lum = (i: number, j: number): number => d[(j * w + i) * 4] + 2 * d[(j * w + i) * 4 + 1] + d[(j * w + i) * 4 + 2]
  // окно предпросмотра в масштабе уменьшенного кадра; оцениваем только правую половину, где виден результат
  const bw = Math.min(w, Math.round((PW / full.width) * w))
  const bh = Math.min(h, Math.round((PH / full.height) * h))
  let best = -1
  let at = { x: (full.width - PW) / 2, y: (full.height - PH) / 2 }
  for (let j = 0; j + bh <= h; j += 4) {
    for (let i = 0; i + bw <= w; i += 4) {
      let e = 0
      for (let b = j; b < j + bh - 1; b += 2) {
        for (let a = i + (bw >> 1); a < i + bw - 1; a += 2) {
          e += Math.abs(lum(a, b) - lum(a + 1, b)) + Math.abs(lum(a, b) - lum(a, b + 1))
        }
      }
      if (e > best) {
        best = e
        at = { x: (i / w) * full.width, y: (j / h) * full.height }
      }
    }
  }
  return { x: Math.round(at.x), y: Math.round(at.y) }
}

// Ряд взаимоисключающих кнопок
function Choice<T extends string | number>(props: {
  label: string
  value: T
  options: { value: T; name: string; off?: string }[] // off — почему вариант недоступен
  disabled: boolean
  onChange: (v: T) => void
}): JSX.Element {
  return (
    <div className="exp-row">
      <span className="exp-label">{props.label}</span>
      <div className="exp-choice" role="group" aria-label={props.label}>
        {props.options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={o.value === props.value ? 'on' : ''}
            aria-pressed={o.value === props.value}
            disabled={props.disabled || !!o.off}
            title={o.off}
            onClick={() => props.onChange(o.value)}
          >
            {o.name}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ExportDialog(props: {
  doc: NovaDocument
  progress: { done: number; total: number; startedAt: number; label?: string } | null
  onExport: (s: ExportSettings, size: { width: number; height: number; bitrate: number }, plan: ExportPlan, span?: [number, number], gif?: boolean) => void
  onExportAll?: (s: ExportSettings, size: { width: number; height: number; bitrate: number }, plan: ExportPlan) => void // все сцены в папку
  onCancel: () => void
  onWebm: () => void
  onClose: () => void
}): JSX.Element {
  const { doc, progress } = props
  const [s, setS] = useState<ExportSettings>(loadSettings)
  const ref = useRef<HTMLDialogElement>(null)
  const view = useRef<HTMLCanvasElement>(null)
  const busy = progress !== null
  const chapters = chaptersOf(doc)
  const [copied, setCopied] = useState(false)
  // кусок ролика: по умолчанию между первыми двумя метками, иначе от плейхеда до конца
  const marks = [...(doc.marks ?? [])].map((m) => m.t).sort((a, b) => a - b)
  const [part, setPart] = useState(false)
  const [span, setSpan] = useState<[number, number]>(() =>
    marks.length >= 2 ? [marks[0], marks[1]] : [doc.time < doc.duration - 0.5 ? doc.time : 0, doc.duration]
  )
  const spanOk = span[1] - span[0] >= 0.1
  const length = part ? Math.max(0, span[1] - span[0]) : doc.duration
  const sec = (v: number): string => (Math.round(v * 100) / 100).toString().replace('.', ',')
  const num = (v: string): number => Math.max(0, Math.min(doc.duration, parseFloat(v.replace(',', '.')) || 0))
  const { width, height } = exportSize(doc, s.shortSide)
  const [caps, setCaps] = useState<{ h264: string | null; hevc: string | null } | null>(null)
  const [ready, setReady] = useState(!window.novaExport) // пока не знаем возможности ffmpeg, не сохраняем
  useEffect(() => {
    window.novaExport
      ?.probe()
      .then(setCaps)
      .catch(() => undefined)
      .finally(() => setReady(true))
  }, [])
  const plan = exportPlan(width, height, caps)
  const bitrate = exportBitrate(width, height, s.fps, s.quality, 'codec' in plan ? plan.codec : 'hevc')
  const hardware = 'codec' in plan && plan.engine === 'native' && !!caps?.[plan.codec]?.endsWith('_nvenc')
  const profile = EXPORT_PROFILES.find((p) => same(p.settings, s))

  useEffect(() => {
    ref.current?.showModal()
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(s))
    } catch {
      /* no-op */
    }
  }, [s])

  // Участок кадра пиксель в пиксель: слева — без обработки, справа — с ней
  useEffect(() => {
    const out = view.current?.getContext('2d')
    if (!out || busy) return
    const full = document.createElement('canvas')
    full.width = width
    full.height = height
    const c = full.getContext('2d') as CanvasRenderingContext2D
    c.imageSmoothingQuality = 'high'
    renderDocument(c, scaleDocument(doc, width, height), null, true)
    const { x: sx, y: sy } = findDetail(full)
    out.clearRect(0, 0, PW, PH)
    out.drawImage(full, sx, sy, PW, PH, 0, 0, PW, PH)
    if (s.sharpen > 0) {
      const en = createEnhancer(width, height)
      if (en) {
        out.drawImage(en.apply(full, s.sharpen), sx + PW / 2, sy, PW / 2, PH, PW / 2, 0, PW / 2, PH)
        en.dispose()
      }
    }
  }, [doc, width, height, s.sharpen, busy])

  const pct = progress ? Math.round((progress.done / progress.total) * 100) : 0
  const elapsed = progress ? (performance.now() - progress.startedAt) / 1000 : 0
  const left = progress && progress.done > 15 ? (elapsed / progress.done) * (progress.total - progress.done) : null

  return (
    <dialog
      ref={ref}
      className="exp"
      aria-labelledby="exp-title"
      onCancel={(e) => {
        e.preventDefault() // Esc: во время рендера не теряем работу, иначе просто закрываем
        if (!busy) props.onClose()
      }}
    >
      <header className="exp-head">
        <h2 id="exp-title">Экспорт видео</h2>
        <button className="exp-close" onClick={props.onClose} disabled={busy} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>

      <div className="exp-profiles">
        {EXPORT_PROFILES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={p === profile ? 'on' : ''}
            aria-pressed={p === profile}
            disabled={busy}
            onClick={() => setS(p.settings)}
          >
            {p.name}
          </button>
        ))}
      </div>
      <p className="exp-note">
        {profile ? profile.note : 'Свои настройки.'}
        {profile?.id === 'tiktok' && doc.width > doc.height && ' Холст горизонтальный: для TikTok выбери 9:16 в свойствах документа.'}
        {s.fps > 60 && ' 120 кадров пригодятся для просмотра с диска: YouTube показывает не больше 60.'}
        {'codec' in plan && plan.codec === 'hevc' && ' 8K пишется в HEVC: старые плееры такой файл могут не открыть.'}
      </p>

      <div className="exp-view">
        <canvas ref={view} width={PW} height={PH} />
        {s.sharpen > 0 && (
          <>
            <span className="exp-tag l">до</span>
            <span className="exp-tag r">после</span>
          </>
        )}
      </div>

      <Choice
        label="Размер"
        value={s.shortSide}
        disabled={busy}
        options={SHORT_SIDES.map((v) => {
          const z = exportSize(doc, v)
          const p = exportPlan(z.width, z.height, caps)
          return { value: v, name: v === 2160 ? '4K' : v === 4320 ? '8K' : `${v}p`, off: 'error' in p ? p.error : undefined }
        })}
        onChange={(shortSide) => setS((v) => ({ ...v, shortSide }))}
      />
      <Choice
        label="Кадров в секунду"
        value={s.fps}
        disabled={busy}
        options={FPS_OPTIONS.map((v) => ({ value: v, name: String(v) }))}
        onChange={(fps) => setS((v) => ({ ...v, fps }))}
      />
      <Choice
        label="Качество"
        value={s.quality}
        disabled={busy}
        options={QUALITY_INFO.map((q) => ({ value: q.id, name: q.name }))}
        onChange={(quality) => setS((v) => ({ ...v, quality }))}
      />
      <label className="exp-row">
        <span className="exp-label">Резкость</span>
        <input
          type="range"
          className="slider"
          min={0}
          max={1}
          step={0.05}
          disabled={busy}
          value={s.sharpen}
          style={{ ['--pct' as string]: `${s.sharpen * 100}%` }}
          onChange={(e) => {
            const sharpen = parseFloat(e.target.value)
            setS((v) => ({ ...v, sharpen }))
          }}
        />
        <span className="exp-val">{s.sharpen > 0 ? `${Math.round(s.sharpen * 100)}%` : 'выкл.'}</span>
      </label>

      <Choice
        label="Громкость"
        value={s.loud ? 'even' : 'raw'}
        disabled={busy}
        options={[
          { value: 'even', name: 'Как у площадок' },
          { value: 'raw', name: 'Как в монтаже' }
        ]}
        onChange={(v) => setS((p) => ({ ...p, loud: v === 'even' }))}
      />

      <Choice
        label="Что сохранить"
        value={part ? 'part' : 'all'}
        disabled={busy}
        options={[
          { value: 'all', name: `Весь ролик · ${sec(doc.duration)} с` },
          { value: 'part', name: 'Кусок' }
        ]}
        onChange={(v) => setPart(v === 'part')}
      />
      {part && (
        <div className="exp-row exp-span">
          <span className="exp-label" />
          <label>
            с{' '}
            <input type="text" inputMode="decimal" disabled={busy} defaultValue={sec(span[0])} onBlur={(e) => setSpan(([, b]) => [num(e.target.value), b])} aria-label="Начало куска, секунды" />
          </label>
          <label>
            по{' '}
            <input type="text" inputMode="decimal" disabled={busy} defaultValue={sec(span[1])} onBlur={(e) => setSpan(([a]) => [a, num(e.target.value)])} aria-label="Конец куска, секунды" />{' '}
            с
          </label>
          <span className="exp-val">{spanOk ? `${sec(length)} с` : 'конец раньше начала'}</span>
        </div>
      )}

      {chapters.list.length > 0 && (
        <div className="exp-row exp-chapters">
          <span className="exp-label">Главы YouTube</span>
          <button
            type="button"
            className="btn"
            title={`${chapters.text}\n\nГлавы берутся из меток с подписью. Вставь список в описание ролика`}
            onClick={() => void navigator.clipboard.writeText(chapters.text).then(() => setCopied(true))}
          >
            {copied ? 'Скопировано' : `Скопировать список (${chapters.list.length})`}
          </button>
          {chapters.problem && <span className="exp-warn">{chapters.problem}</span>}
        </div>
      )}

      <footer className="exp-foot">
        {progress ? (
          <>
            <div className="exp-progress">
              <div className="exp-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ transform: `scaleX(${pct / 100})` }} />
              </div>
              <span>
                {progress.label && <>{progress.label} · </>}
                {pct}%{left !== null && `, осталось около ${formatTime(left)}`}
              </span>
            </div>
            <button className="btn" onClick={props.onCancel}>
              Отменить
            </button>
          </>
        ) : (
          <>
            <span className="exp-sum">
              {width}×{height}, {Math.round(bitrate / 1e6)} Мбит/с, до {formatSize((bitrate * length) / 8)}
              <br />
              {!ready ? 'Проверяю кодеры…' : 'error' in plan ? `Не получится: ${plan.error}` : hardware ? 'Кодирует видеокарта' : 'Кодирует процессор'}
            </span>
            <button className="btn" onClick={props.onWebm} title="Запись в реальном времени, размер как у холста">
              WebM
            </button>
            <button
              className="btn"
              disabled={!ready || 'error' in plan || plan.engine !== 'native' || (part && !spanOk)}
              onClick={() => props.onExport(s, { width, height, bitrate }, plan, part ? span : undefined, true)}
              title="Анимация GIF без звука: 15 кадров в секунду, до 640 px по ширине — для превью в Discord и Telegram. Длинное лучше сохранять «Куском»"
            >
              GIF
            </button>
            {(doc.scenes?.length ?? 0) > 1 && props.onExportAll && (
              <button
                className="btn"
                disabled={!ready || 'error' in plan || plan.engine !== 'native' || part}
                onClick={() => props.onExportAll?.(s, { width, height, bitrate }, plan)}
                title="Каждая сцена проекта — отдельным MP4 с этими настройками. Выберешь папку, файлы назовутся по сценам"
              >
                Все сцены ({doc.scenes?.length})
              </button>
            )}
            <button className="btn primary" autoFocus disabled={!ready || 'error' in plan || (part && !spanOk)} onClick={() => props.onExport(s, { width, height, bitrate }, plan, part ? span : undefined)}>
              Сохранить MP4
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
