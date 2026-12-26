// Вкладка «Что установлено» в окне справки: что из возможностей Nova работает на этом компьютере и чего не хватает.
// Нужна знакомым, поставившим Nova установщиком: монтаж работает сразу, а распознавание речи, вырезание и 3D — своими программами.
import { useEffect, useState } from 'react'
import { libraryRoot, loadLibrary } from '../core/library'

interface Row {
  name: string
  ok: boolean | null // null — ещё проверяется
  detail: string
  need?: string // что поставить, если нет
}

export function SystemCheck(): JSX.Element {
  const [rows, setRows] = useState<Row[]>([])
  const [version, setVersion] = useState('')
  useEffect(() => {
    let alive = true
    void (async () => {
      const info = await window.novaApp?.info().catch(() => null)
      const caps = await window.novaExport?.probe().catch(() => null)
      const root = await libraryRoot().catch(() => '')
      const lib = await loadLibrary(true).catch(() => null)
      if (!alive) return
      setVersion(info ? `${info.version}${info.packaged ? '' : ' (из исходников)'}` : '')
      const own = !!info?.ffmpeg && /resources[\\/]ffmpeg/i.test(info.ffmpeg)
      setRows([
        {
          name: 'Экспорт видео',
          ok: !!caps?.h264,
          detail: caps?.h264
            ? [
                'ffmpeg' + (!info ? '' : own ? ' из установки Nova' : info.ffmpeg === 'ffmpeg' ? ' из PATH' : ` ${info.ffmpeg}`),
                `кодер ${caps.h264 === 'h264_nvenc' ? 'видеокарты NVIDIA' : 'процессора'}`,
                ...(caps.hevc ? ['8K через HEVC'] : [])
              ].join(', ')
            : 'ffmpeg не найден или не кодирует H.264',
          need: 'ffmpeg (ffmpeg.org) в C:\\ffmpeg\\bin или в PATH'
        },
        {
          name: 'Библиотека звуков и засветок',
          ok: !!lib?.length,
          detail: lib?.length ? `${lib.length} файлов в ${root}` : `папка ${root || 'Видео\\Nova'} пуста или её нет`,
          need: 'положить звуки, музыку и засветки в папку по разделам (подпапка = раздел) или выбрать свою в панели «Библиотека»'
        },
        {
          name: 'Автосубтитры',
          ok: !!window.novaSpeech?.ready(),
          detail: window.novaSpeech?.ready() ? 'Whisper найден' : 'распознавания речи нет',
          need: 'Whisper в папке %USERPROFILE%\\whisper (Python-окружение и модель large-v3)'
        },
        {
          name: 'Вырезание персонажа',
          ok: !!window.novaCutout?.ready(),
          detail: window.novaCutout?.ready() ? 'нейросеть SAM 2 найдена' : 'нейросети для вырезания нет',
          need: 'окружение SAM 2 в папке %USERPROFILE%\\cutout'
        },
        {
          name: '3D-сцены',
          ok: !!window.novaScene3d?.ready(),
          detail: window.novaScene3d?.ready() ? 'Blender найден' : 'Blender не найден',
          need: 'Blender (blender.org) в Program Files; для «Двора на Ранчо» ещё файл Видео\\Nova\\3D\\street.blend'
        }
      ])
    })()
    return () => {
      alive = false
    }
  }, [])
  return (
    <div className="sys">
      {version && (
        <p className="sys-version">
          Nova {version} <UpdateCheck />
        </p>
      )}
      {!rows.length && <p className="exp-note">Проверяю…</p>}
      <ul className="sys-list">
        {rows.map((r) => (
          <li key={r.name} className={r.ok ? 'ok' : 'no'}>
            <span className="sys-dot" aria-hidden="true" />
            <div>
              <div className="sys-name">
                {r.name} <span className="sys-state">{r.ok ? 'работает' : 'нет'}</span>
              </div>
              <div className="sys-detail">{r.detail}</div>
              {!r.ok && r.need && <div className="sys-need">Нужно: {r.need}</div>}
            </div>
          </li>
        ))}
      </ul>
      <p className="exp-note">Монтаж, титры, эффекты, переходы, звук, чат и подключение нейросетей работают без дополнительных программ.</p>
    </div>
  )
}

// «Проверить обновления»: то же, что Nova делает сама при запуске и раз в 4 часа
function UpdateCheck(): JSX.Element | null {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  if (!window.novaApp?.checkUpdate) return null
  const say = (s: { state: string; version?: string; percent?: number; error?: string }): string =>
    ({
      dev: 'обновления приходят только в установленную Nova',
      none: 'это последняя версия',
      checking: 'проверяю…',
      available: `нашлась ${s.version}, скачиваю`,
      downloading: `скачиваю ${s.version}: ${s.percent ?? 0}%`,
      ready: `${s.version} скачана — кнопка «Обновить» в шапке`,
      error: 'не удалось проверить: нет сети или GitHub недоступен',
      idle: ''
    })[s.state] ?? ''
  return (
    <>
      <button
        type="button"
        className="btn sm"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void window.novaApp!.checkUpdate()
            .then((s) => setText(say(s)))
            .finally(() => setBusy(false))
        }}
      >
        {busy ? 'Проверяю…' : 'Проверить обновления'}
      </button>
      {text && <span className="sys-upd">{text}</span>}
    </>
  )
}
