// Встроенный чат с нейросетью: пользователь вписывает ключ своей нейросети (DeepSeek, Qwen, OpenAI, Claude, Gemini,
// OpenRouter или любой совместимой с OpenAI), и она монтирует теми же инструментами nova_*, что и внешние программы по MCP.
// Ключи хранятся зашифрованными средствами системы (safeStorage) и в окно не уходят.
import { app, ipcMain, net, safeStorage, BrowserWindow } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { NOVA_GUIDE, noteClient, novaToolDefs, runNovaTool } from './mcpServer'

export interface ChatPreset {
  id: string
  name: string
  base: string // адрес OpenAI-совместимого API
  model: string // модель по умолчанию
  vision: boolean // видит ли картинки модель по умолчанию
  keyHint: string // где взять ключ
  needsKey: boolean
}

export const CHAT_PRESETS: ChatPreset[] = [
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', vision: false, keyHint: 'platform.deepseek.com → API keys', needsKey: true },
  { id: 'qwen', name: 'Qwen', base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', vision: false, keyHint: 'Alibaba Cloud Model Studio → API Key', needsKey: true },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', vision: true, keyHint: 'platform.openai.com → API keys', needsKey: true },
  { id: 'claude', name: 'Claude', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5', vision: true, keyHint: 'console.anthropic.com → API Keys', needsKey: true },
  { id: 'gemini', name: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', vision: true, keyHint: 'aistudio.google.com → Get API key', needsKey: true },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat', vision: false, keyHint: 'openrouter.ai → Keys (один ключ на сотни моделей)', needsKey: true },
  { id: 'custom', name: 'Другая', base: 'http://127.0.0.1:1234/v1', model: '', vision: false, keyHint: 'любой адрес, совместимый с OpenAI: LM Studio, Ollama, свой сервер', needsKey: false }
]

interface Saved {
  provider: string
  models: Record<string, string>
  bases: Record<string, string>
  vision: Record<string, boolean>
  keys: Record<string, string> // зашифрованные, base64
}

const FILE = (): string => join(app.getPath('userData'), 'nova-ai.json')
let saved: Saved = { provider: 'deepseek', models: {}, bases: {}, vision: {}, keys: {} }
let loaded = false

async function load(): Promise<Saved> {
  if (loaded) return saved
  loaded = true
  try {
    saved = { ...saved, ...JSON.parse(await readFile(FILE(), 'utf8')) }
  } catch {
    // файла ещё нет — настройки по умолчанию
  }
  return saved
}
const store = (): Promise<void> => writeFile(FILE(), JSON.stringify(saved, null, 2))

const secure = (): boolean => safeStorage.isEncryptionAvailable()
function seal(key: string): string {
  return secure() ? 'enc:' + safeStorage.encryptString(key).toString('base64') : 'raw:' + Buffer.from(key).toString('base64')
}
function unseal(v: string | undefined): string {
  if (!v) return ''
  try {
    if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'))
    if (v.startsWith('raw:')) return Buffer.from(v.slice(4), 'base64').toString()
  } catch {
    // ключ зашифрован на другом компьютере или другим пользователем Windows
  }
  return ''
}

interface Conf {
  preset: ChatPreset
  base: string
  model: string
  vision: boolean
  key: string
}
function conf(provider = saved.provider): Conf {
  const preset = CHAT_PRESETS.find((p) => p.id === provider) ?? CHAT_PRESETS[0]
  return {
    preset,
    base: (saved.bases[preset.id] || preset.base).replace(/\/+$/, ''),
    model: saved.models[preset.id] || preset.model,
    vision: saved.vision[preset.id] ?? preset.vision,
    key: unseal(saved.keys[preset.id])
  }
}

// ---------- запросы к нейросети ----------
function explain(status: number, body: string, base: string): string {
  let detail = ''
  try {
    const j = JSON.parse(body)
    detail = String(j.error?.message ?? j.message ?? j.error ?? '').slice(0, 300)
  } catch {
    detail = body.slice(0, 200)
  }
  const host = base.replace(/^https?:\/\//, '').split('/')[0]
  if (status === 401 || status === 403) return `Ключ не подошёл (${host}). Проверь, что он скопирован целиком и подходит к выбранной нейросети.`
  if (status === 402) return 'На счёте нейросети нет денег: пополни баланс у поставщика.'
  if (status === 404) return `Не найдено: проверь название модели. ${detail}`
  if (status === 429) return `Слишком много запросов или кончился лимит: подожди минуту. ${detail}`
  if (status >= 500) return `Сервер нейросети сейчас не отвечает (${status}). Попробуй позже.`
  return `Нейросеть ответила ошибкой ${status}: ${detail}`
}

async function api(c: Conf, path: string, body: unknown | null, signal?: AbortSignal): Promise<any> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (c.key) headers.authorization = `Bearer ${c.key}`
  if (c.preset.id === 'claude' && c.key) {
    headers['x-api-key'] = c.key
    headers['anthropic-version'] = '2023-06-01' // нужен родному списку моделей Anthropic
  }
  if (c.preset.id === 'openrouter') {
    headers['x-title'] = 'Nova'
  }
  let res: Response
  try {
    res = await net.fetch(c.base + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal })
  } catch (e) {
    if (signal?.aborted) throw new Error('остановлено')
    throw new Error(`Нет связи с ${c.base.replace(/^https?:\/\//, '').split('/')[0]}: ${e instanceof Error ? e.message : e}`)
  }
  const text = await res.text()
  if (!res.ok) throw new Error(explain(res.status, text, c.base))
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Нейросеть прислала непонятный ответ')
  }
}

// ---------- разговор ----------
type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: any; tool_calls?: any[]; tool_call_id?: string }
let history: Msg[] = []
let running: AbortController | null = null

const MAX_STEPS = 30 // шагов с инструментами на одну просьбу
const MAX_TOOL_TEXT = 8000 // длинный ответ инструмента режем: каждая строка истории стоит денег
const MAX_HISTORY = 60

function trimHistory(): void {
  if (history.length <= MAX_HISTORY) return
  // режем с начала, но только по границе просьбы пользователя: ответы инструментов без вызова сломают запрос
  let cut = history.length - MAX_HISTORY
  while (cut < history.length && history[cut].role !== 'user') cut++
  history = history.slice(cut)
}

// После остановки или сбоя у последнего вызова инструментов могут не хватать ответов — без них следующий запрос отклонят
function repairHistory(): void {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i]
    if (h.role !== 'assistant' || !h.tool_calls?.length) continue
    const have = new Set(history.slice(i + 1).filter((x) => x.role === 'tool').map((x) => x.tool_call_id))
    const missing = h.tool_calls.filter((t) => !have.has(t.id)).map((t) => ({ role: 'tool' as const, tool_call_id: t.id, content: 'Отменено пользователем.' }))
    let at = i + 1
    while (at < history.length && history[at].role === 'tool') at++
    history.splice(at, 0, ...missing)
    return
  }
}

function systemPrompt(): string {
  return `${NOVA_GUIDE}\n\nТы встроен прямо в окно Nova: пользователь пишет тебе в чат справа и сразу видит, что ты меняешь. Пиши по-русски, коротко и по делу, без markdown-таблиц. Когда закончил — одной-двумя фразами скажи, что сделано.`
}

function send(win: BrowserWindow | null, ev: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send('nova:chat-event', ev)
}

const short = (v: unknown, n = 140): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

async function converse(getWin: () => BrowserWindow | null, text: string): Promise<void> {
  const c = conf()
  if (c.preset.needsKey && !c.key) throw new Error('Сначала впиши ключ нейросети в настройках чата.')
  if (!c.model) throw new Error('Не выбрана модель: впиши её название в настройках чата.')
  const tools = novaToolDefs().map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }))
  // кадры прошлых просьб модель уже видела — дальше они только дорожают в каждом запросе
  for (const h of history) if (h.role === 'user' && Array.isArray(h.content)) h.content = '[кадр, показанный раньше]'
  history.push({ role: 'user', content: text })
  trimHistory()
  const ctl = new AbortController()
  running = ctl
  const tag = `chat:${c.preset.id}`
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const out = await api(c, '/chat/completions', { model: c.model, messages: [{ role: 'system', content: systemPrompt() }, ...history], tools, tool_choice: 'auto' }, ctl.signal)
      const m = out?.choices?.[0]?.message
      if (!m) throw new Error('Нейросеть вернула пустой ответ')
      if (out.usage) send(getWin(), { kind: 'usage', prompt: out.usage.prompt_tokens ?? 0, completion: out.usage.completion_tokens ?? 0 })
      const calls: any[] = Array.isArray(m.tool_calls) ? m.tool_calls.filter((t: any) => t?.function?.name) : []
      // в историю — только то, что поймёт любая модель; рассуждения (reasoning_content) не храним
      history.push({ role: 'assistant', content: m.content ?? (calls.length ? null : ''), ...(calls.length ? { tool_calls: calls } : {}) })
      if (typeof m.content === 'string' && m.content.trim()) send(getWin(), { kind: 'text', text: m.content.trim() })
      if (!calls.length) return
      const frames: string[] = []
      for (const call of calls) {
        if (ctl.signal.aborted) throw new Error('остановлено')
        let args: Record<string, any> = {}
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {}
        } catch {
          args = {}
        }
        send(getWin(), { kind: 'tool', id: call.id, name: call.function.name, args: short(args), state: 'run' })
        noteClient(tag, `Чат Nova · ${c.preset.name}`, c.model)
        const res = await runNovaTool(getWin, call.function.name, args)
        send(getWin(), { kind: 'tool', id: call.id, name: call.function.name, args: short(args), state: res.error ? 'err' : 'ok', result: short(res.text, 200) })
        let body = res.text.length > MAX_TOOL_TEXT ? res.text.slice(0, MAX_TOOL_TEXT) + '\n…(обрезано)' : res.text
        if (res.image) {
          if (c.vision) frames.push(res.image)
          else body += '\n[кадр не показан: эта модель не видит картинки; опирайся на nova_get_document]'
        }
        history.push({ role: 'tool', tool_call_id: call.id, content: body })
      }
      if (frames.length) {
        // старые кадры заменяем словами: картинки дорогие, нужна только последняя
        for (const h of history) if (h.role === 'user' && Array.isArray(h.content)) h.content = '[кадр, показанный раньше]'
        history.push({ role: 'user', content: [{ type: 'text', text: 'Кадры, которые вернул инструмент:' }, ...frames.slice(-4).map((url) => ({ type: 'image_url', image_url: { url } }))] })
      }
    }
    send(getWin(), { kind: 'text', text: `Остановился после ${MAX_STEPS} шагов. Напиши «дальше», если нужно продолжить.` })
  } finally {
    repairHistory()
    if (running === ctl) running = null
  }
}

export function startAiChat(getWin: () => BrowserWindow | null): void {
  ipcMain.handle('nova:chat-settings', async () => {
    await load()
    return {
      provider: saved.provider,
      secure: secure(),
      presets: CHAT_PRESETS.map((p) => {
        const c = conf(p.id)
        return { ...p, base: c.base, model: c.model, vision: c.vision, hasKey: !!c.key }
      })
    }
  })
  ipcMain.handle('nova:chat-save', async (_e, a: { provider: string; key?: string; model?: string; base?: string; vision?: boolean }) => {
    await load()
    if (!CHAT_PRESETS.some((p) => p.id === a.provider)) throw new Error('нет такой нейросети')
    saved.provider = a.provider
    if (typeof a.key === 'string') {
      const k = a.key.trim()
      if (k) saved.keys[a.provider] = seal(k)
      else delete saved.keys[a.provider]
    }
    if (typeof a.model === 'string') saved.models[a.provider] = a.model.trim()
    if (typeof a.base === 'string' && a.base.trim()) saved.bases[a.provider] = a.base.trim()
    if (typeof a.vision === 'boolean') saved.vision[a.provider] = a.vision
    await store()
    return true
  })
  // Проверка ключа: список моделей отдают все совместимые с OpenAI поставщики
  ipcMain.handle('nova:chat-models', async (_e, a: { provider: string; key?: string; base?: string }) => {
    await load()
    const c = conf(a.provider)
    if (a.key?.trim()) c.key = a.key.trim()
    if (a.base?.trim()) c.base = a.base.trim().replace(/\/+$/, '')
    if (c.preset.needsKey && !c.key) throw new Error('Впиши ключ')
    const out = await api(c, '/models', null).catch((e: Error) => {
      if (e.message.startsWith('Не найдено')) throw new Error('Этот сервис не показывает список моделей. Сохрани настройки и напиши в чат: ключ проверится на первом сообщении.')
      throw e
    })
    const ids: string[] = (out?.data ?? out?.models ?? []).map((m: any) => String(m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean)
    return ids.sort()
  })
  ipcMain.handle('nova:chat-send', async (_e, a: { text: string }) => {
    await load()
    if (running) throw new Error('Нейросеть ещё работает над прошлой просьбой')
    const text = String(a?.text ?? '').trim()
    if (!text) return false
    try {
      await converse(getWin, text)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      send(getWin(), msg === 'остановлено' ? { kind: 'text', text: 'Остановлено.' } : { kind: 'error', text: msg })
    }
    send(getWin(), { kind: 'done' })
    return true
  })
  ipcMain.handle('nova:chat-stop', () => {
    running?.abort()
    return true
  })
  ipcMain.handle('nova:chat-reset', () => {
    running?.abort()
    history = []
    return true
  })
}
