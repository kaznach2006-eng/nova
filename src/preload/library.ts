// Библиотека монтажёра: обычная папка на диске. Подпапка первого уровня — раздел. Только чтение.
import { ipcRenderer } from 'electron'
import { readdir } from 'fs/promises'
import { join } from 'path'
import { extOf, MEDIA_TYPES, mediaUrl } from '../shared/media'

export interface LibraryFile {
  src: string
  name: string // имя файла без расширения
  group: string // раздел; пусто — файл лежит в корне
  kind: 'audio' | 'video' | 'image'
}

const MAX_FILES = 4000
const MAX_DEPTH = 5

async function walk(dir: string, group: string, depth: number, out: LibraryFile[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }))
  for (const e of entries) {
    if (out.length >= MAX_FILES) return
    if (e.name.startsWith('.')) continue
    const path = join(dir, e.name)
    if (e.isDirectory()) {
      // закрытая для чтения подпапка не должна прятать остальные
      if (depth < MAX_DEPTH) await walk(path, group || e.name, depth + 1, out).catch(() => undefined)
      continue
    }
    const type = MEDIA_TYPES[extOf(e.name)]
    if (!type) continue
    const kind = type.split('/')[0] as LibraryFile['kind']
    out.push({ src: mediaUrl(path), name: e.name.replace(/\.[^.]+$/, ''), group, kind })
  }
}

export const novaLibrary = {
  // null — папки нет
  list: async (root: string): Promise<LibraryFile[] | null> => {
    const out: LibraryFile[] = []
    try {
      await walk(root, '', 0, out)
    } catch {
      return null
    }
    return out
  },
  defaultRoot: (): Promise<string> => ipcRenderer.invoke('nova:library-root'),
  pick: (current: string): Promise<string | null> => ipcRenderer.invoke('nova:library-pick', current)
}

export type NovaLibraryApi = typeof novaLibrary
