// Подключение нейросетей: адрес MCP-сервера Nova, путь к переходнику и кто сейчас подключён
import { ipcRenderer } from 'electron'

export interface AiClientInfo {
  name: string
  version: string
  since: number
  seen: number
  calls: number
}
export interface AiInfo {
  url: string
  port: number
  stdio: string // tools/mcp-stdio.cjs — для программ, которые запускают сервер сами
  runner: string | null // Nova.exe в установленной версии (запуск как Node через ELECTRON_RUN_AS_NODE), null — нужен node
  tools: number
  clients: AiClientInfo[]
}
export interface ChatPresetInfo {
  id: string
  name: string
  base: string
  model: string
  vision: boolean
  keyHint: string
  needsKey: boolean
  hasKey: boolean
}
export interface ChatSettings {
  provider: string
  secure: boolean // ключи шифруются средствами Windows
  presets: ChatPresetInfo[]
}
export type ChatEvent =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; args: string; state: 'run' | 'ok' | 'err'; result?: string }
  | { kind: 'usage'; prompt: number; completion: number }
  | { kind: 'error'; text: string }
  | { kind: 'done' }

export const novaAi = {
  info: (): Promise<AiInfo> => ipcRenderer.invoke('nova:ai-info'),
  chatSettings: (): Promise<ChatSettings> => ipcRenderer.invoke('nova:chat-settings'),
  chatSave: (a: { provider: string; key?: string; model?: string; base?: string; vision?: boolean }): Promise<boolean> => ipcRenderer.invoke('nova:chat-save', a),
  chatModels: (a: { provider: string; key?: string; base?: string }): Promise<string[]> => ipcRenderer.invoke('nova:chat-models', a),
  chatSend: (text: string): Promise<boolean> => ipcRenderer.invoke('nova:chat-send', { text }),
  chatStop: (): Promise<boolean> => ipcRenderer.invoke('nova:chat-stop'),
  chatReset: (): Promise<boolean> => ipcRenderer.invoke('nova:chat-reset'),
  onChat: (fn: (e: ChatEvent) => void): (() => void) => {
    const h = (_e: unknown, ev: ChatEvent): void => fn(ev)
    ipcRenderer.on('nova:chat-event', h)
    return () => ipcRenderer.removeListener('nova:chat-event', h)
  }
}
export type NovaAiApi = typeof novaAi
