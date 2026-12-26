// Пульт под кадром: время, играть, повтор и скорость, масштаб кадра
import { Icon } from './Icon'

// 1:05,30 — минуты, секунды, сотые
const clock = (t: number): string => {
  const c = Math.max(0, Math.round((t || 0) * 100))
  return `${Math.floor(c / 6000)}:${String(Math.floor(c / 100) % 60).padStart(2, '0')},${String(c % 100).padStart(2, '0')}`
}

export function Pult(p: {
  time: number
  duration: number
  playing: boolean
  onPlaying: (v: boolean) => void
  onSeek: (t: number) => void
  onStep: (dir: 1 | -1) => void // на кадр записи под плейхедом
  loop: boolean
  onLoop: (v: boolean) => void
  speed: number
  onSpeed: (v: number) => void
  zoom: number
  fit: boolean
  onZoom: (by: number) => void
  onFit: () => void
  onFull: () => void
  safe: boolean
  onSafe: () => void
  safeHint: string
}): JSX.Element {
  const go = (t: number): void => {
    p.onPlaying(false)
    p.onSeek(Math.max(0, Math.min(p.duration, t)))
  }
  const step = (dir: 1 | -1): void => {
    p.onPlaying(false)
    p.onStep(dir)
  }
  return (
    <div className="pult" role="group" aria-label="Просмотр">
      <div className="pult-side">
        <span className="tcode">
          {clock(p.time)} <i>/ {clock(p.duration)}</i>
        </span>
      </div>
      <div className="pult-mid">
        <button className="pbtn to-start" onClick={() => go(0)} title="В начало (Home)" aria-label="В начало">
          <Icon name="to-start" size={16} />
        </button>
        <button className="pbtn" onClick={() => step(-1)} title="Кадр назад (←)" aria-label="Кадр назад">
          <Icon name="frame-back" size={16} />
        </button>
        <button className="pbtn play" onClick={() => p.onPlaying(!p.playing)} title="Играть и остановить (пробел)" aria-label={p.playing ? 'Пауза' : 'Играть'}>
          <Icon name={p.playing ? 'pause' : 'play'} size={17} />
        </button>
        <button className="pbtn" onClick={() => step(1)} title="Кадр вперёд (→)" aria-label="Кадр вперёд">
          <Icon name="frame-next" size={16} />
        </button>
        <button className="pbtn loop-btn" onClick={() => p.onLoop(!p.loop)} aria-pressed={p.loop} title={p.loop ? 'Повтор включён' : 'Повтор выключен'} aria-label="Повтор">
          <Icon name="loop" size={16} />
        </button>
      </div>
      <div className="pult-side end">
        <select className="speed-select" value={p.speed} onChange={(e) => p.onSpeed(parseFloat(e.target.value) || 1)} title="Скорость просмотра, на ролик не влияет" aria-label="Скорость просмотра">
          {[0.25, 0.5, 1, 2, 4].map((s) => (
            <option key={s} value={s}>
              {String(s).replace('.', ',')}×
            </option>
          ))}
        </select>
        <button className="pbtn safe-btn" aria-pressed={p.safe} title={p.safeHint} onClick={p.onSafe}>
          Зоны
        </button>
        <button className="pbtn zoom-step" title="Отдалить кадр (Ctrl+колесо)" aria-label="Отдалить кадр" onClick={() => p.onZoom(1 / 1.25)}>
          <Icon name="minus" size={14} />
        </button>
        <button className="pbtn zoom-val" title="Показать 1:1" onClick={p.onFull}>
          {Math.round(p.zoom * 100)}%
        </button>
        <button className="pbtn zoom-step" title="Приблизить кадр (Ctrl+колесо)" aria-label="Приблизить кадр" onClick={() => p.onZoom(1.25)}>
          <Icon name="plus" size={14} />
        </button>
        <button className="pbtn" aria-pressed={p.fit} title="Вписать кадр в окно" aria-label="Вписать кадр в окно" onClick={p.onFit}>
          <Icon name="fit" size={15} />
        </button>
      </div>
    </div>
  )
}
