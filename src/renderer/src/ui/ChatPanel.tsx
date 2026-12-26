// Чат с нейросетью прямо в Nova: вписал ключ своей нейросети — и пишешь ей, что смонтировать.
// Сам разговор идёт в main-процессе (src/main/aiChat.ts), здесь только окно и настройки.
import { useEffect, useRef, useState } from 'react'
import type { ChatEvent, ChatPresetInfo, ChatSettings } from '../../../preload/ai'
import { Icon } from './Icon'

type Line =
  | { kind: 'user'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'tool'; id: string; name: string; args: string; state: 'run' | 'ok' | 'err'; result?: string }

const IDEAS = ['Что сейчас в проекте?', 'Поставь титр «Первый лидерский срок» на 3 секунды', 'Сделай переходы между всеми клипами', 'Подбери музыку из библиотеки и подрежь под длину ролика']

// Подписи для самых частых инструментов; остальные показываем по имени
const TOOL_NAMES: Record<string, string> = {
  nova_help: 'читает правила',
  nova_get_document: 'смотрит проект',
  nova_frames: 'смотрит кадры',
  nova_title: 'титр',
  nova_doodle: 'пометка',
  nova_transform: 'положение',
  nova_undo: 'отмена'
}
const toolLabel = (n: string): string => TOOL_NAMES[n] ?? n.replace(/^nova_/, '').replace(/_/g, ' ')

function Settings(props: { settings: ChatSettings; onSaved: () => void; onCancel?: () => void }): JSX.Element {
  const [provider, setProvider] = useState(props.settings.provider)
  const preset = props.settings.presets.find((p) => p.id === provider) ?? props.settings.presets[0]
  const [key, setKey] = useState('')
  const [model, setModel] = useState(preset.model)
  const [base, setBase] = useState(preset.base)
  const [vision, setVision] = useState(preset.vision)
  const [models, setModels] = useState<string[]>([])
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = (p: ChatPresetInfo): void => {
    setProvider(p.id)
    setKey('')
    setModel(p.model)
    setBase(p.base)
    setVision(p.vision)
    setModels([])
    setCheck(null)
  }
  const probe = async (): Promise<void> => {
    setBusy(true)
    setCheck(null)
    try {
      const list = await window.novaAi!.chatModels({ provider, key: key || undefined, base })
      setModels(list)
      setCheck({ ok: true, text: list.length ? `Ключ работает. Моделей доступно: ${list.length}` : 'Ключ работает' })
    } catch (e) {
      setCheck({ ok: false, text: String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })
    }
    setBusy(false)
  }
  const save = async (): Promise<void> => {
    await window.novaAi!.chatSave({ provider, key: key || undefined, model, base, vision })
    props.onSaved()
  }
  const ready = (!preset.needsKey || preset.hasKey || key.trim()) && model.trim()
  return (
    <div className="chat-set">
      <div className="chat-set-row">
        <span className="chat-label">Сервис</span>
        <div className="chat-providers" role="radiogroup" aria-label="Нейросеть">
          {props.settings.presets.map((p) => (
            <button key={p.id} type="button" role="radio" className="spd-chip" aria-checked={p.id === provider} aria-pressed={p.id === provider} onClick={() => pick(p)}>
              {p.name}
              {p.hasKey && <span className="chat-has" aria-label="ключ сохранён" />}
            </button>
          ))}
        </div>
      </div>
      <label className="chat-set-row">
        <span className="chat-label">Ключ{preset.needsKey ? '' : ' (если нужен)'}</span>
        <input
          className="chat-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          placeholder={preset.hasKey ? 'Сохранён. Впиши новый, чтобы заменить' : 'Вставь ключ'}
          onChange={(e) => {
            setKey(e.target.value)
            setCheck(null)
          }}
        />
        <span className="chat-hint">Где взять: {preset.keyHint}</span>
      </label>
      <label className="chat-set-row">
        <span className="chat-label">Модель</span>
        <input className="chat-input" list="chat-models" spellCheck={false} value={model} placeholder="название модели" onChange={(e) => setModel(e.target.value)} />
        <datalist id="chat-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      {provider === 'custom' && (
        <label className="chat-set-row">
          <span className="chat-label">Адрес</span>
          <input className="chat-input" spellCheck={false} value={base} onChange={(e) => setBase(e.target.value)} />
        </label>
      )}
      <label className="chat-check">
        <input type="checkbox" checked={vision} onChange={(e) => setVision(e.target.checked)} />
        Модель видит картинки (проверяет результат по кадрам)
      </label>
      {check && (
        <p className={`chat-probe ${check.ok ? 'ok' : 'bad'}`} role="status">
          {check.text}
        </p>
      )}
      <div className="chat-set-acts">
        <button type="button" className="btn" disabled={busy || (preset.needsKey && !preset.hasKey && !key.trim())} onClick={() => void probe()}>
          {busy ? 'Проверяю…' : 'Проверить ключ'}
        </button>
        <span className="spacer" />
        {props.onCancel && (
          <button type="button" className="btn" onClick={props.onCancel}>
            Отмена
          </button>
        )}
        <button type="button" className="btn primary" disabled={!ready} onClick={() => void save()}>
          Сохранить
        </button>
      </div>
      <p className="chat-note">
        {props.settings.secure ? 'Ключ хранится зашифрованным на этом компьютере и никуда, кроме выбранной нейросети, не отправляется.' : 'Ключ хранится на этом компьютере и отправляется только выбранной нейросети.'} Запросы
        оплачиваются по тарифу нейросети.
      </p>
    </div>
  )
}

export function ChatPanel(props: { onClose: () => void; onConnect: () => void }): JSX.Element {
  const [settings, setSettings] = useState<ChatSettings | null>(null)
  const [editing, setEditing] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [tokens, setTokens] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const reload = (): void => {
    void window.novaAi?.chatSettings().then(setSettings)
  }
  useEffect(reload, [])
  useEffect(() => {
    if (!window.novaAi) return
    return window.novaAi.onChat((e: ChatEvent) => {
      if (e.kind === 'done') return setBusy(false)
      if (e.kind === 'usage') return setTokens((t) => t + e.prompt + e.completion)
      if (e.kind === 'tool') {
        setLines((ls) => {
          const at = ls.findIndex((l) => l.kind === 'tool' && l.id === e.id)
          if (at < 0) return [...ls, e]
          const next = ls.slice()
          next[at] = e
          return next
        })
        return
      }
      setLines((ls) => [...ls, e])
    })
  }, [])
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight })
  }, [lines])

  const preset = settings?.presets.find((p) => p.id === settings.provider)
  const configured = !!preset && (!preset.needsKey || preset.hasKey) && !!preset.model
  const send = (text = draft): void => {
    const t = text.trim()
    if (!t || busy || !window.novaAi) return
    setLines((ls) => [...ls, { kind: 'user', text: t }])
    setDraft('')
    setBusy(true)
    void window.novaAi.chatSend(t).catch((e) => {
      setLines((ls) => [...ls, { kind: 'error', text: String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }])
      setBusy(false)
    })
  }
  const reset = (): void => {
    void window.novaAi?.chatReset()
    setLines([])
    setTokens(0)
    setBusy(false)
  }

  return (
    <aside className="chat" aria-label="Чат с нейросетью">
      <header className="chat-head">
        <div className="chat-title">
          <Icon name="ai" size={14} />
          <span>Нейросеть</span>
          {configured && !editing && (
            <span className="chat-model" title={preset!.model}>
              {preset!.name} · {preset!.model}
            </span>
          )}
        </div>
        {configured && !editing && (
          <>
            <button className="btn icon-btn" onClick={reset} title="Новый разговор: нейросеть забудет прошлые просьбы" disabled={!lines.length}>
              <Icon name="new-chat" size={15} />
            </button>
            <button className="btn icon-btn" onClick={() => setEditing(true)} title="Нейросеть, ключ, модель">
              <Icon name="gear" size={15} />
            </button>
          </>
        )}
        <button className="btn icon-btn" onClick={props.onClose} title="Закрыть чат">
          <Icon name="close" size={14} />
        </button>
      </header>

      {!window.novaAi ? (
        <p className="chat-note pad">Чат работает только в приложении Nova.</p>
      ) : !settings ? null : editing || !configured ? (
        <div className="chat-body">
          <p className="chat-intro">
            {configured ? '' : 'Впиши ключ своей нейросети, и она будет монтировать здесь: резать, ставить титры, музыку и переходы. '}
            Уже пользуешься Claude Code, Codex или Qwen Code?{' '}
            <button type="button" className="chat-link" onClick={props.onConnect}>
              Подключи программу
            </button>
            , ключ тогда не нужен.
          </p>
          <Settings
            settings={settings}
            onSaved={() => {
              setEditing(false)
              reload()
            }}
            onCancel={configured ? () => setEditing(false) : undefined}
          />
        </div>
      ) : (
        <>
          <div className="chat-list" ref={list} aria-live="polite">
            {!lines.length && (
              <div className="chat-empty">
                <p>Напиши, что сделать с роликом. Каждое действие можно отменить через Ctrl+Z.</p>
                {IDEAS.map((t) => (
                  <button key={t} type="button" className="chat-idea" onClick={() => send(t)}>
                    {t}
                  </button>
                ))}
              </div>
            )}
            {lines.map((l, k) =>
              l.kind === 'tool' ? (
                <div key={l.id + k} className={`chat-tool ${l.state}`} title={l.result ? `${l.args}\n→ ${l.result}` : l.args}>
                  <span className="chat-tool-dot" />
                  <span className="chat-tool-name">{toolLabel(l.name)}</span>
                  <span className="chat-tool-args">{l.state === 'err' ? l.result : l.args === '{}' ? '' : l.args}</span>
                </div>
              ) : (
                <p key={k} className={`chat-msg ${l.kind}`}>
                  {l.text}
                </p>
              )
            )}
            {busy && <div className="chat-wait">думает…</div>}
          </div>
          <footer className="chat-foot">
            <textarea
              ref={input}
              className="chat-input chat-draft"
              rows={2}
              value={draft}
              placeholder="Например: обрежь первый клип до 4 секунд"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation() // горячие клавиши редактора не должны срабатывать во время набора
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
            />
            <div className="chat-foot-row">
              <span className="chat-tokens">{tokens ? `потрачено токенов: ${tokens.toLocaleString('ru-RU')}` : 'Enter — отправить, Shift+Enter — новая строка'}</span>
              {busy ? (
                <button type="button" className="btn" onClick={() => void window.novaAi?.chatStop()}>
                  Остановить
                </button>
              ) : (
                <button type="button" className="btn primary" disabled={!draft.trim()} onClick={() => send()}>
                  Отправить
                </button>
              )}
            </div>
          </footer>
        </>
      )}
    </aside>
  )
}
