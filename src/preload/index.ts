// Preload — мост между renderer и main. Через contextBridge даём рендереру безопасный API:
// принимать запросы MCP (из main) и отвечать на них. Доступа к Node из UI при этом нет.
import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import { nativeExport } from './nativeExport'
import { novaFiles } from './files'
import { novaFrames } from './frames'
import { novaSpeech } from './speech'
import { novaLibrary } from './library'
import { novaReverse } from './reverse'
import { novaRamp } from './ramp'
import { novaScene3d } from './scene3d'
import { novaAi } from './ai'
import { novaCutout } from './cutout'
import { novaStill } from './still'
import { novaVoice } from './voice'
import { novaEnhance } from './enhance'
import { novaPresets } from './presets'
import { FFMPEG } from './ffmpeg'

type Invoke = { id: number; method: string; params: Record<string, unknown> }
type Result = { id: number; ok: boolean; result?: unknown; error?: string }

contextBridge.exposeInMainWorld('novaExport', nativeExport)
contextBridge.exposeInMainWorld('novaFiles', novaFiles)
contextBridge.exposeInMainWorld('novaFrames', novaFrames)
contextBridge.exposeInMainWorld('novaSpeech', novaSpeech)
contextBridge.exposeInMainWorld('novaLibrary', novaLibrary)
contextBridge.exposeInMainWorld('novaReverse', novaReverse)
contextBridge.exposeInMainWorld('novaRamp', novaRamp)
contextBridge.exposeInMainWorld('novaScene3d', novaScene3d)
contextBridge.exposeInMainWorld('novaAi', novaAi)
contextBridge.exposeInMainWorld('novaCutout', novaCutout)
contextBridge.exposeInMainWorld('novaStill', novaStill)
contextBridge.exposeInMainWorld('novaVoice', novaVoice)
contextBridge.exposeInMainWorld('novaEnhance', novaEnhance)
contextBridge.exposeInMainWorld('novaPresets', novaPresets)
// версия и какой ffmpeg нашёлся — для вкладки «Что установлено»
contextBridge.exposeInMainWorld('novaApp', {
  info: async (): Promise<{ version: string; packaged: boolean; ffmpeg: string }> => ({
    ...((await ipcRenderer.invoke('nova:app-info')) as { version: string; packaged: boolean }),
    ffmpeg: FFMPEG
  }),
  // обновления: состояние, проверка вручную, «Перезапустить и обновить»
  updateState: (): Promise<unknown> => ipcRenderer.invoke('nova:update-state'),
  checkUpdate: (): Promise<unknown> => ipcRenderer.invoke('nova:update-check'),
  installUpdate: (): Promise<unknown> => ipcRenderer.invoke('nova:update-install'),
  onUpdate(cb: (s: unknown) => void): () => void {
    const h = (_e: IpcRendererEvent, s: unknown): void => cb(s)
    ipcRenderer.on('nova:update', h)
    return () => ipcRenderer.removeListener('nova:update', h)
  }
})

contextBridge.exposeInMainWorld('novaBridge', {
  // подписка на запросы от main (MCP-сервера). Логический обработчик один:
  // снимаем прежние, чтобы HMR/повторный монтаж не копили слушателей и не множили исполнение команд.
  onInvoke(cb: (msg: Invoke) => void): void {
    ipcRenderer.removeAllListeners('nova:invoke')
    ipcRenderer.on('nova:invoke', (_e: IpcRendererEvent, msg: Invoke) => cb(msg))
  },
  // ответ обратно в main
  sendResult(res: Result): void {
    ipcRenderer.send('nova:result', res)
  }
})
