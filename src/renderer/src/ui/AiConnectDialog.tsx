// Окно «Подключить нейросеть»: любая нейросеть с поддержкой MCP управляет Nova теми же командами,
// что и кнопки. Для каждой программы — что вставить и куда, с кнопкой «Скопировать».
import { useEffect, useRef, useState } from 'react'
import type { AiInfo } from '../../../preload/ai'
import { Icon } from './Icon'

// Подключённой считаем программу, которая обращалась к Nova за последние две минуты
const LIVE_MS = 120_000

export function useAiStatus(every = 5000): AiInfo | null {
  const [info, setInfo] = useState<AiInfo | null>(null)
  useEffect(() => {
    if (!window.novaAi) return
    let alive = true
    const tick = (): void => {
      void window.novaAi!.info().then((i) => alive && setInfo(i)).catch(() => undefined)
    }
    tick()
    const t = setInterval(tick, every)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [every])
  return info
}

export const liveClients = (info: AiInfo | null): AiInfo['clients'] => (info?.clients ?? []).filter((c) => Date.now() - c.seen < LIVE_MS)

// Программы представляются техническими именами: codex-mcp-client, claude-code, gemini-cli-mcp-client…
const KNOWN: [RegExp, string][] = [
  [/codex/i, 'Codex'],
  [/claude-?code/i, 'Claude Code'],
  [/claude/i, 'Claude'],
  [/qwen/i, 'Qwen Code'],
  [/gemini/i, 'Gemini CLI'],
  [/opencode/i, 'OpenCode'],
  [/cherry/i, 'Cherry Studio'],
  [/cline|roo/i, 'Cline'],
  [/cursor/i, 'Cursor'],
  [/lm.?studio/i, 'LM Studio'],
  [/inspector/i, 'MCP Inspector']
]
export const clientName = (raw: string): string => KNOWN.find(([re]) => re.test(raw))?.[1] ?? raw

interface Step {
  text: string
  code?: string // что скопировать
}
interface Recipe {
  id: string
  name: string
  about: string
  steps: (i: AiInfo) => Step[]
}

const json = (v: unknown): string => JSON.stringify(v, null, 2)
// Кто запускает переходник: установленная Nova сама (как Node), из исходников — node
const node = (i: AiInfo): { command: string; args: string[]; env?: Record<string, string> } =>
  i.runner ? { command: i.runner, args: [i.stdio], env: { ELECTRON_RUN_AS_NODE: '1' } } : { command: 'node', args: [i.stdio] }
const nodeLine = (i: AiInfo): string => (i.runner ? `set ELECTRON_RUN_AS_NODE=1 && "${i.runner}" "${i.stdio}"` : `node "${i.stdio}"`)
const needNode = (i: AiInfo): string => (i.runner ? '' : ' Нужен Node.js (nodejs.org).')

const RECIPES: Recipe[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    about: 'Claude в терминале или в приложении Claude (вкладка Code)',
    steps: (i) => [
      { text: 'Выполни один раз в терминале:', code: `claude mcp add --transport http --scope user nova ${i.url}` },
      { text: 'Перезапусти Claude Code и пиши ему, что смонтировать: он увидит инструменты nova_*.' }
    ]
  },
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    about: 'Обычный чат Claude в приложении для компьютера',
    steps: (i) => [
      { text: 'Открой файл %APPDATA%\\Claude\\claude_desktop_config.json (Настройки → Разработчик → Изменить конфиг) и вставь:', code: json({ mcpServers: { nova: node(i) } }) },
      { text: 'Если в файле уже есть mcpServers — добавь только строку nova внутрь. Перезапусти Claude.' + needNode(i) }
    ]
  },
  {
    id: 'codex',
    name: 'Codex',
    about: 'Codex от OpenAI: терминал, приложение и расширение для редактора берут одни настройки',
    steps: (i) => [
      { text: 'Добавь в конец файла %USERPROFILE%\\.codex\\config.toml (если файла нет — создай):', code: `[mcp_servers.nova]\nurl = "${i.url}"\ntool_timeout_sec = 1800` },
      { text: 'tool_timeout_sec нужен для долгих задач: 3D-сцена и вырезание персонажа идут минутами, а Codex по умолчанию ждёт минуту. Перезапусти Codex.' }
    ]
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    about: 'Qwen от Alibaba в терминале (npm i -g @qwen-code/qwen-code)',
    steps: (i) => [
      { text: 'Выполни один раз в терминале:', code: `qwen mcp add -s user -t http --timeout 1800000 nova ${i.url}` },
      { text: 'Проверить: qwen mcp list — у nova должно быть «Connected». Потом запусти qwen и пиши, что смонтировать.' }
    ]
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    about: 'Своей программы с MCP у DeepSeek нет: ключ DeepSeek вписывают в OpenCode или Cherry Studio',
    steps: (i) => [
      { text: 'OpenCode (opencode.ai): в файл opencode.json (папка проекта или %USERPROFILE%\\.config\\opencode\\) добавь:', code: json({ $schema: 'https://opencode.ai/config.json', mcp: { nova: { type: 'remote', url: i.url, enabled: true } } }) },
      { text: 'Модель DeepSeek выбирается там же: opencode auth login → DeepSeek → ключ с platform.deepseek.com.' },
      { text: 'Cherry Studio: Настройки → MCP → Добавить сервер → тип «Streamable HTTP», адрес:', code: i.url }
    ]
  },
  {
    id: 'other',
    name: 'Другая',
    about: 'Cline, Cursor, LM Studio, Gemini CLI и любая программа с поддержкой MCP',
    steps: (i) => [
      { text: 'Если программа принимает адрес (Streamable HTTP, «http», «remote»):', code: i.url },
      { text: 'Если она запускает сервер сама (stdio) — команда и её аргумент:', code: nodeLine(i) },
      { text: 'Тот же stdio в виде настроек mcpServers (подходит для Cline, Cursor, LM Studio):', code: json({ mcpServers: { nova: node(i) } }) },
      { text: (i.runner ? '' : 'Для stdio нужен Node.js (nodejs.org). ') + 'Nova должна быть открыта, пока нейросеть работает.' }
    ]
  }
]

function Copy(props: { text: string }): JSX.Element {
  const [done, setDone] = useState(false)
  return (
    <div className="ai-code">
      <pre>{props.text}</pre>
      <button
        type="button"
        className="spd-chip ai-copy"
        onClick={() => {
          void navigator.clipboard.writeText(props.text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
      >
        {done ? 'Скопировано' : 'Скопировать'}
      </button>
    </div>
  )
}

function ago(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 10) return 'сейчас'
  if (s < 60) return `${s} с назад`
  return `${Math.round(s / 60)} мин назад`
}

export function AiConnectDialog(props: { onClose: () => void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const info = useAiStatus(2000)
  const [tab, setTab] = useState(() => localStorage.getItem('nova.aiTab') ?? 'claude-code')
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const recipe = RECIPES.find((r) => r.id === tab) ?? RECIPES[0]
  const pick = (id: string): void => {
    setTab(id)
    localStorage.setItem('nova.aiTab', id)
  }
  const live = liveClients(info)
  return (
    <dialog
      ref={ref}
      className="exp cap-dlg ai-dlg"
      aria-labelledby="ai-title"
      onCancel={(e) => {
        e.preventDefault()
        props.onClose()
      }}
    >
      <header className="exp-head">
        <h2 id="ai-title">Подключить нейросеть</h2>
        <button className="exp-close" onClick={props.onClose} aria-label="Закрыть">
          <Icon name="close" size={14} />
        </button>
      </header>
      <p className="exp-note">
        Нейросеть монтирует в Nova теми же командами, что и кнопки{info ? ` — их ${info.tools}` : ''}: режет, ставит титры, музыку, переходы. Подключается любая с поддержкой MCP. Выбери свою и сделай шаги один раз.
      </p>
      {!info ? (
        <p className="exp-note">Это окно работает только в приложении Nova.</p>
      ) : (
        <>
          <div className="ai-live" role="status">
            <span className={`ai-dot ${live.length ? 'on' : ''}`} />
            {live.length ? (
              <span>
                Подключены:{' '}
                {live.map((c, k) => (
                  <span key={k} className="ai-client">
                    {clientName(c.name)}
                    {c.version ? ` ${c.version}` : ''} — команд {c.calls}, {ago(Date.now() - c.seen)}
                  </span>
                ))}
              </span>
            ) : (
              <span>Пока никто не подключён. После шагов ниже открой нейросеть — здесь появится её имя.</span>
            )}
          </div>
          <div className="fit-row fit-modes ai-tabs" role="tablist" aria-label="Нейросеть">
            {RECIPES.map((r) => (
              <button key={r.id} type="button" role="tab" className="spd-chip" aria-selected={r.id === recipe.id} aria-pressed={r.id === recipe.id} onClick={() => pick(r.id)}>
                {r.name}
              </button>
            ))}
          </div>
          <p className="ai-about">{recipe.about}</p>
          <ol className="ai-steps">
            {recipe.steps(info).map((s, k) => (
              <li key={recipe.id + k}>
                <span>{s.text}</span>
                {s.code && <Copy text={s.code} />}
              </li>
            ))}
          </ol>
        </>
      )}
      <footer className="exp-foot">
        <span className="exp-sum">Команды принимаются только от программ на этом компьютере</span>
        <button className="btn primary" onClick={props.onClose}>
          Готово
        </button>
      </footer>
    </dialog>
  )
}
