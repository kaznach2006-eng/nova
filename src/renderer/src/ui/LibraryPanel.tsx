// Библиотека: эффекты, музыка и накладки из папки. Клик — послушать, «+» или двойной клик — в ролик.
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { addFromLibrary, addOnCuts, addOnMarks, hitOf, LIBRARY_DRAG, libraryRoot, loadLibrary, pickLibrary, searchLibrary, SHORT_SEC, type LibraryFile } from '../core/library'
import { peaksOf, type Peaks } from '../core/waveform'
import { Icon } from './Icon'

const SHOW = 200 // больше строк сразу не рисуем: дальше сужают поиском
const REST = 'Без раздела'

const dragStart = (file: LibraryFile) => (e: React.DragEvent): void => {
  e.dataTransfer.setData(LIBRARY_DRAG, file.src)
  e.dataTransfer.effectAllowed = 'copy'
}

const lengthText = (sec: number): string =>
  sec < 60 ? `${sec.toFixed(1)} с` : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

// true с момента, когда элемент впервые показался в списке: громкость считаем только для видимого
function useSeen(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (setSeen(true), io.disconnect()))
    io.observe(ref.current)
    return () => io.disconnect()
  }, [ref])
  return seen
}

function SoundRow(props: { file: LibraryFile; playing: boolean; onPlay: () => void; onAdd: () => void; onCuts?: () => void; onMarks?: () => void }): JSX.Element {
  const { file, playing } = props
  const row = useRef<HTMLLIElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const seen = useSeen(row)
  const [peaks, setPeaks] = useState<Peaks | null>(null)
  useEffect(() => {
    let alive = true
    if (seen) void peaksOf(file.src).then((p) => alive && setPeaks(p))
    return () => {
      alive = false
    }
  }, [seen, file.src])
  useEffect(() => {
    const c = canvas.current
    const g = c?.getContext('2d')
    if (!c || !g || !peaks) return
    const dpr = window.devicePixelRatio || 1
    const [w, h] = [c.clientWidth, c.clientHeight]
    c.width = w * dpr
    c.height = h * dpr
    g.scale(dpr, dpr)
    let max = 0
    for (const v of peaks.data) if (v > max) max = v
    const hit = peaks.duration <= SHORT_SEC ? (hitOf(peaks.data, peaks.duration) / peaks.duration) * w : -1
    const css = getComputedStyle(c)
    for (let x = 0; x < w; x += 2) {
      let v = 0
      const to = ((x + 2) / w) * peaks.data.length
      for (let i = Math.floor((x / w) * peaks.data.length); i < to; i++) v = Math.max(v, peaks.data[i] ?? 0)
      const bar = Math.max(1, (v / (max || 1)) * h)
      // место удара отмечено: оно и встанет в бегунок
      g.fillStyle = hit >= x && hit < x + 2 ? css.getPropertyValue('--accent') : css.color
      g.fillRect(x, (h - bar) / 2, 1, bar)
    }
  }, [peaks])
  return (
    <li ref={row} className={`lib-row ${playing ? 'on' : ''}`} onDoubleClick={props.onAdd} draggable onDragStart={dragStart(file)}>
      <button type="button" className="lib-play" onClick={props.onPlay} title={`${file.name}\nКлик — послушать, перетащи на таймлайн — поставить`} aria-pressed={playing}>
        <Icon name={playing ? 'pause' : 'play'} size={12} />
        <span className="lib-name">{file.name}</span>
        <span className="lib-len">{peaks ? lengthText(peaks.duration) : ''}</span>
        <canvas ref={canvas} aria-hidden="true" />
      </button>
      {props.onMarks && (
        <button type="button" className="lib-add" onClick={props.onMarks} title="На все метки: удар звука ровно в каждую метку шкалы" aria-label={`На все метки: ${file.name}`}>
          <Icon name="flag" size={13} />
        </button>
      )}
      {props.onCuts && (
        <button type="button" className="lib-add" onClick={props.onCuts} title="На все склейки: удар звука ровно в каждый стык клипов" aria-label={`На все склейки: ${file.name}`}>
          <Icon name="razor" size={13} />
        </button>
      )}
      <button type="button" className="lib-add" onClick={props.onAdd} title="Поставить в ролик" aria-label={`Поставить в ролик: ${file.name}`}>
        <Icon name="plus" size={13} />
      </button>
    </li>
  )
}

function Picture({ file, onAdd }: { file: LibraryFile; onAdd: () => void }): JSX.Element {
  const box = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const seen = useSeen(box)
  const rest = (): void => {
    const v = video.current
    if (!v) return
    v.pause()
    v.currentTime = (v.duration || 0) / 2 // у засветки середина самая наглядная
  }
  return (
    <li draggable onDragStart={dragStart(file)}>
      <button
        ref={box}
        type="button"
        className="lib-card"
        title={`${file.name}\nКлик — поставить в ролик, или перетащи на таймлайн`}
        onClick={onAdd}
        onPointerEnter={() => {
          if (!video.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
          video.current.currentTime = 0
          void video.current.play().catch(() => undefined)
        }}
        onPointerLeave={rest}
      >
        {seen && file.kind === 'video' && <video ref={video} src={file.src} muted loop playsInline preload="metadata" onLoadedMetadata={rest} />}
        {seen && file.kind === 'image' && <img src={file.src} alt="" />}
        {!seen && <span className="lib-blank" />}
        <span>{file.name}</span>
      </button>
    </li>
  )
}

export function LibraryPanel(props: {
  at: () => number // куда ставить: выбранный стык или бегунок
  onAdded: (id: string) => void
  onError: (text: string) => void
  onClose: () => void
  cuts: number // сколько склеек в монтаже: есть — у звуков кнопка «на все склейки»
  marks: number // меток на шкале: есть — кнопка «на все метки»
}): JSX.Element {
  const [files, setFiles] = useState<LibraryFile[] | null | undefined>(undefined)
  const [root, setRoot] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  const load = async (fresh: boolean): Promise<void> => {
    setFiles(await loadLibrary(fresh))
    setRoot(await libraryRoot())
  }
  const stop = (): void => {
    audio.current?.pause()
    audio.current = null
    setPlaying(null)
  }
  useEffect(() => {
    void load(true) // папку могли пополнить, пока панель была закрыта
    return () => audio.current?.pause()
  }, [])

  const groups = useMemo(() => [...new Set((files ?? []).map((f) => f.group || REST))], [files])
  const found = useMemo(() => {
    const own = group && !query ? (files ?? []).filter((f) => (f.group || REST) === group) : files ?? []
    return searchLibrary(own, query)
  }, [files, group, query])
  const sounds = found.filter((f) => f.kind === 'audio').slice(0, SHOW)
  const pictures = found.filter((f) => f.kind !== 'audio').slice(0, SHOW)

  const play = (f: LibraryFile): void => {
    const same = playing === f.src
    stop()
    if (same) return
    const a = new Audio(f.src)
    audio.current = a
    a.onended = () => setPlaying((p) => (p === f.src ? null : p))
    setPlaying(f.src)
    void a.play().catch(() => {
      if (audio.current !== a) return // уже включили другой звук
      stop()
      props.onError(`«${f.name}» не проигрывается`)
    })
  }
  const add = (f: LibraryFile): void => {
    stop()
    addFromLibrary(f, props.at()).then(props.onAdded, (e: Error) => props.onError(e.message))
  }
  const onMarks = (f: LibraryFile): void => {
    stop()
    addOnMarks(f).then(
      (ids) => props.onAdded(ids[ids.length - 1]),
      (e: Error) => props.onError(e.message)
    )
  }
  const onCuts = (f: LibraryFile): void => {
    stop()
    addOnCuts(f).then(
      (ids) => props.onAdded(ids[ids.length - 1]),
      (e: Error) => props.onError(e.message)
    )
  }
  const choose = async (): Promise<void> => {
    if (await pickLibrary()) {
      setGroup(null)
      await load(false)
    }
  }

  return (
    <aside className="library" aria-label="Библиотека">
      <div className="lib-head">
        <span>Библиотека</span>
        <button type="button" className="lib-icon" onClick={() => void choose()} title={`Папка: ${root}`} aria-label="Выбрать папку">
          <Icon name="folder" size={15} />
        </button>
        <button type="button" className="lib-icon" onClick={props.onClose} title="Закрыть" aria-label="Закрыть библиотеку">
          <Icon name="close" size={13} />
        </button>
      </div>
      {!files?.length ? (
        files !== undefined && (
          <div className="lib-empty">
            <p>{files ? 'В папке пока нет звуков и видео.' : 'Папки с эффектами пока нет.'}</p>
            <p>Сложи звуки, музыку и накладки в одну папку. Каждая подпапка станет разделом.</p>
            <button type="button" className="btn" onClick={() => void choose()}>
              Выбрать папку
            </button>
          </div>
        )
      ) : (
        <>
          <input
            type="search"
            className="lib-search"
            placeholder="Найти звук или накладку"
            aria-label="Поиск по библиотеке"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {!query && groups.length > 1 && (
            <select className="lib-group" aria-label="Раздел" value={group ?? ''} onChange={(e) => setGroup(e.target.value || null)}>
              <option value="">Все разделы ({files.length})</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g} ({files.filter((f) => (f.group || REST) === g).length})
                </option>
              ))}
            </select>
          )}
          <div className="lib-list">
            {pictures.length > 0 && (
              <ul className="lib-cards">
                {pictures.map((f) => (
                  <Picture key={f.src} file={f} onAdd={() => add(f)} />
                ))}
              </ul>
            )}
            <ul>
              {sounds.map((f) => (
                <SoundRow
                  key={f.src}
                  file={f}
                  playing={playing === f.src}
                  onPlay={() => play(f)}
                  onAdd={() => add(f)}
                  onCuts={props.cuts > 0 ? () => onCuts(f) : undefined}
                  onMarks={props.marks > 0 ? () => onMarks(f) : undefined}
                />
              ))}
            </ul>
            {!found.length && <p className="lib-none">Ничего не нашлось.</p>}
            {found.length > sounds.length + pictures.length && <p className="lib-none">Показана часть, уточни поиск.</p>}
          </div>
        </>
      )}
    </aside>
  )
}
