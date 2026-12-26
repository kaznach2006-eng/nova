// Обновления с GitHub Releases: проверка при запуске и раз в 4 часа, скачивание в фоне,
// установка — по кнопке «Перезапустить» или сама при выходе. В dev-запуске выключено.
import { app, ipcMain, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'

export interface UpdateState {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error' | 'dev'
  version?: string
  percent?: number
  error?: string
}

let last: UpdateState = { state: app.isPackaged ? 'idle' : 'dev' }

export function startUpdater(win: () => BrowserWindow | null): void {
  const send = (s: UpdateState): void => {
    last = s
    win()?.webContents.send('nova:update', s)
  }
  ipcMain.handle('nova:update-state', () => last)
  ipcMain.handle('nova:update-check', async () => {
    if (!app.isPackaged) return last
    await autoUpdater.checkForUpdates().catch((e: unknown) => send({ state: 'error', error: e instanceof Error ? e.message : String(e) }))
    return last
  })
  ipcMain.handle('nova:update-install', () => {
    if (last.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(false, true))
  })
  if (!app.isPackaged) return

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => send({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => send({ state: 'none' }))
  autoUpdater.on('update-available', (i) => send({ state: 'available', version: i.version }))
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', version: last.version, percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => send({ state: 'ready', version: i.version }))
  // нет сети или GitHub недоступен — тихо: попробуем в следующий раз
  autoUpdater.on('error', (e) => send({ state: 'error', version: last.version, error: e?.message ?? String(e) }))

  const check = (): void => void autoUpdater.checkForUpdates().catch(() => undefined)
  setTimeout(check, 8000)
  setInterval(check, 4 * 3600 * 1000)
}
