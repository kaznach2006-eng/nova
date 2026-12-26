import { startUpdater } from './updater'
import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { join } from 'path'
import { startNovaMcp } from './mcpServer'
import { startAiChat } from './aiChat'
import { handleMedia, registerMediaScheme } from './media'
import { MEDIA_TYPES, extOf } from '../shared/media'

registerMediaScheme()
// выбор звуковой дорожки у <video>: в записях экрана микрофон лежит отдельно от игры
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks')

// ссылка на главное окно — её отдаём MCP-серверу, чтобы он слал команды в рендерер
let mainWindow: BrowserWindow | null = null

// ---- системные окна выбора файла (окно приложения получает только готовый путь) ----
async function askSave(opts: SaveDialogOptions): Promise<string | null> {
  const r = mainWindow ? await dialog.showSaveDialog(mainWindow, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : r.filePath
}
async function askOpen(opts: OpenDialogOptions): Promise<string | null> {
  const r = mainWindow ? await dialog.showOpenDialog(mainWindow, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : r.filePaths[0] ?? null
}
const PROJECT_FILTER = [{ name: 'Проект Nova', extensions: ['nova'] }]

// Куда сохранить ролик: спрашиваем до рендера, чтобы ffmpeg писал сразу в нужное место
ipcMain.handle('nova:save-path', (_e, name: string) =>
  askSave({
    defaultPath: join(app.getPath('videos'), name),
    filters: name.toLowerCase().endsWith('.gif') ? [{ name: 'Анимация GIF', extensions: ['gif'] }] : [{ name: 'Видео MP4', extensions: ['mp4'] }]
  })
)
// Папка для пакетного экспорта (все сцены разом)
ipcMain.handle('nova:save-dir', () =>
  askOpen({ title: 'Папка для роликов', defaultPath: app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] })
)
ipcMain.handle('nova:save-project-path', (_e, name: string) =>
  askSave({ defaultPath: join(app.getPath('documents'), name), filters: PROJECT_FILTER })
)
ipcMain.handle('nova:open-project-path', () => askOpen({ properties: ['openFile'], filters: PROJECT_FILTER }))
ipcMain.handle('nova:find-media', (_e, name: string) =>
  askOpen({
    title: `Где теперь файл «${name}»?`,
    properties: ['openFile'],
    filters: [{ name: 'Медиа', extensions: [extOf(name), ...Object.keys(MEDIA_TYPES).filter((x) => x !== extOf(name))] }]
  })
)
ipcMain.handle('nova:user-data', () => app.getPath('userData'))
// записи голоса — это работа человека, а не кэш: кладём туда, где он их найдёт
ipcMain.handle('nova:voice-dir', () => join(app.getPath('videos'), 'Озвучка Nova'))
ipcMain.handle('nova:app-info', () => ({ version: app.getVersion(), packaged: app.isPackaged }))
// папка с эффектами и музыкой: по умолчанию «Видео/Nova», человек может выбрать свою
ipcMain.handle('nova:library-root', () => join(app.getPath('videos'), 'Nova'))
ipcMain.handle('nova:library-pick', (_e, current: string) =>
  askOpen({ title: 'Папка с эффектами и музыкой', defaultPath: current, properties: ['openDirectory'] })
)

// ---- закрытие с несохранённой работой ----
let unsaved = false
ipcMain.on('nova:unsaved', (_e, v: boolean) => {
  unsaved = v
})

// Создаём главное окно приложения
function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#121213', // --bg-app: чтобы не мигало белым при старте
    // шапка Nova стоит на месте системного заголовка, кнопки окна рисует Windows
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#121213', symbolColor: '#c4c4c9', height: 43 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      backgroundThrottling: false // свёрнутое окно не должно тормозить долгий экспорт
    }
  })

  mainWindow = win
  win.on('close', (e) => {
    if (!unsaved) return
    const answer = dialog.showMessageBoxSync(win, {
      type: 'question',
      message: 'Проект не сохранён',
      detail: 'Если закрыть сейчас, Nova предложит вернуть эту работу при следующем запуске.',
      buttons: ['Вернуться к проекту', 'Закрыть'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (answer === 0) e.preventDefault()
  })
  win.on('closed', () => {
    mainWindow = null
  })

  // В dev грузим renderer с vite-сервера, в проде — собранный html
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  handleMedia()
  // MCP-сервер поверх Command Bus: даёт нейросетям управлять Nova теми же командами, что и UI.
  // Запускаем до окна, чтобы его обработчики уже были, когда окно спросит, кто подключён
  startNovaMcp(() => mainWindow)
  // Встроенный чат: ключ любой нейросети, те же инструменты
  startAiChat(() => mainWindow)
  // Обновления с GitHub: скачиваются сами, ставятся при перезапуске
  startUpdater(() => mainWindow)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
