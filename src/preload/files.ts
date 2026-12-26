// Файлы проекта и медиа: окно просит, диск трогаем здесь. Пути выбирает пользователь в системных окнах.
import { ipcRenderer, webUtils } from 'electron'
import { existsSync, writeFileSync } from 'fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, statfs, utimes, writeFile } from 'fs/promises'
import { createHash } from 'crypto'
import { dirname, extname, join, resolve } from 'path'
import { baseName, mediaUrl } from '../shared/media'
import { countTracks, frameRate, readAudio, readPeaks } from './ffmpeg'

// Сначала рядом, потом подменой: сбой во время записи не испортит прежний файл
async function writeSafe(path: string, text: string): Promise<void> {
  const tmp = path + '.tmp'
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, path)
}

let autosaveFile: Promise<string> | null = null
let autosaveReady = '' // тот же путь, когда уже известен: при закрытии окна ждать некогда
const autosavePath = (): Promise<string> =>
  (autosaveFile ??= ipcRenderer.invoke('nova:user-data').then(async (dir: string) => {
    await mkdir(dir, { recursive: true })
    return (autosaveReady = join(dir, 'autosave.nova'))
  }))

export const MEDIA_FOLDER = 'Медиа' // сюда складывает файлы сборка проекта в папку
const gb = (n: number): string => (n > 1e9 ? `${(n / 1e9).toFixed(1)} ГБ` : `${Math.max(1, Math.round(n / 1e6))} МБ`).replace('.', ',')
const same = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

// Версии проекта: при каждом сохранении копия ложится в userData/versions/<проект>, последние 30.
// Одинаковые подряд не копим. Сам проект от этого не меняется.
const KEEP = 30
async function versionsDir(path: string): Promise<string> {
  const root = (await ipcRenderer.invoke('nova:user-data')) as string
  return join(root, 'versions', createHash('sha1').update(path.toLowerCase()).digest('hex').slice(0, 12))
}
async function listVersions(path: string): Promise<{ file: string; at: number; size: number }[]> {
  const dir = await versionsDir(path)
  const names = await readdir(dir).catch(() => [] as string[])
  const out = await Promise.all(
    names
      .filter((n) => /^\d+\.nova$/.test(n))
      .map(async (n) => ({ file: join(dir, n), at: Number(n.slice(0, -5)), size: (await stat(join(dir, n))).size }))
  )
  return out.sort((a, b) => b.at - a.at)
}
async function keepVersion(path: string, text: string): Promise<void> {
  try {
    const dir = await versionsDir(path)
    await mkdir(dir, { recursive: true })
    const all = await listVersions(path)
    if (all[0] && all[0].size === Buffer.byteLength(text) && (await readFile(all[0].file, 'utf8')) === text) return
    await writeFile(join(dir, `${Date.now()}.nova`), text, 'utf8')
    for (const old of all.slice(KEEP - 1)) await rm(old.file, { force: true })
  } catch {
    // версия — запасная копия: если не записалась, сохранение проекта всё равно удалось
  }
}

export const novaFiles = {
  // ссылка на перетащенный или выбранный файл; null — у файла нет места на диске
  link: (file: File): string | null => {
    const path = webUtils.getPathForFile(file)
    return path ? mediaUrl(path) : null
  },
  pathOf: (file: File): string => webUtils.getPathForFile(file),

  saveAs: async (text: string, name: string): Promise<string | null> => {
    const path = (await ipcRenderer.invoke('nova:save-project-path', name)) as string | null
    if (path) await writeSafe(path, text)
    if (path) await keepVersion(path, text)
    return path
  },
  save: async (text: string, path: string): Promise<void> => {
    await writeSafe(path, text)
    await keepVersion(path, text)
  },
  versions: listVersions,
  open: async (): Promise<{ path: string; text: string } | null> => {
    const path = (await ipcRenderer.invoke('nova:open-project-path')) as string | null
    return path ? { path, text: await readFile(path, 'utf8') } : null
  },
  read: async (path: string): Promise<string> => readFile(path, 'utf8'),
  exists: (paths: string[]): boolean[] => paths.map((p) => existsSync(p)),

  // Какие из файлов не на месте. Для пропавших ищем файл с тем же именем рядом с проектом и в folder.
  locate: (paths: string[], folders: string[]): Record<string, string | null> => {
    const out: Record<string, string | null> = {}
    for (const p of paths) {
      const near = folders.flatMap((f) => [join(f, baseName(p)), join(f, MEDIA_FOLDER, baseName(p))])
      out[p] = [p, ...near].find((c) => existsSync(c)) ?? null
    }
    return out
  },
  // Место для собранного проекта: в выбранной папке заводим свою, с именем проекта
  collectTo: async (name: string): Promise<string | null> => {
    const path = (await ipcRenderer.invoke('nova:save-project-path', name)) as string | null
    if (!path) return null
    const own = baseName(path).replace(/\.nova$/i, '')
    return baseName(dirname(path)) === own ? path : join(dirname(path), own, `${own}.nova`)
  },
  // Копировать файлы в folder/Медиа. need — без которых проект не играет: их пропажа — ошибка, остальные пропускаем.
  // Уже скопированное раньше не копируется снова, чужой файл с тем же именем не затирается.
  collect: async (paths: string[], need: string[], folder: string, onProgress: (part: number) => void): Promise<{ map: Record<string, string>; bytes: number }> => {
    const dir = join(folder, MEDIA_FOLDER)
    const map: Record<string, string> = {}
    const jobs: { from: string; to: string; size: number; time: Date }[] = []
    const taken = new Set<string>()
    let bytes = 0
    for (const p of paths) {
      const s = await stat(p).catch(() => null)
      if (!s) {
        if (need.includes(p)) throw new Error(`нет файла «${baseName(p)}»`)
        continue
      }
      bytes += s.size
      if (same(dirname(p), dir)) {
        map[p] = p
        taken.add(baseName(p).toLowerCase())
        continue
      }
      const ext = extname(p)
      const stem = baseName(p).slice(0, -ext.length || undefined)
      for (let n = 1; ; n++) {
        const name = n === 1 ? stem + ext : `${stem} ${n}${ext}`
        if (taken.has(name.toLowerCase())) continue
        const to = join(dir, name)
        const old = await stat(to).catch(() => null)
        const ready = !!old && old.size === s.size && Math.abs(old.mtimeMs - s.mtimeMs) < 2000
        if (old && !ready) continue
        taken.add(name.toLowerCase())
        map[p] = to
        if (!ready) jobs.push({ from: p, to, size: s.size, time: s.mtime })
        break
      }
    }
    await mkdir(dir, { recursive: true })
    const total = jobs.reduce((n, j) => n + j.size, 0)
    const disk = await statfs(dir)
    const free = disk.bavail * disk.bsize
    if (total + 2e8 > free) throw new Error(`не хватает места: нужно ${gb(total)}, свободно ${gb(free)}`)
    let done = 0
    for (const j of jobs) {
      const part = j.to + '.part'
      const timer = setInterval(() => void stat(part).then((s) => onProgress(Math.min(0.99, (done + s.size) / total))).catch(() => {}), 400)
      try {
        await copyFile(j.from, part)
        await utimes(part, j.time, j.time)
        await rename(part, j.to)
      } catch (e) {
        await rm(part, { force: true })
        throw e
      } finally {
        clearInterval(timer)
      }
      done += j.size
      onProgress(done / total)
    }
    return { map, bytes }
  },
  folderOf: (path: string): string => dirname(path),
  findFile: async (name: string): Promise<string | null> =>
    (await ipcRenderer.invoke('nova:find-media', name)) as string | null,

  // Копия на случай сбоя. meta — путь открытого проекта, чтобы «Сохранить» после возврата писало туда же
  autosave: async (text: string | null, project: string | null): Promise<void> => {
    const path = await autosavePath()
    if (text === null) await rm(path, { force: true })
    else await writeSafe(path, JSON.stringify({ project, text }))
  },
  autosaveNow: (text: string, project: string | null): void => {
    if (autosaveReady) writeFileSync(autosaveReady, JSON.stringify({ project, text }), 'utf8')
  },
  readAutosave: async (): Promise<{ project: string | null; text: string; at: number } | null> => {
    try {
      const path = await autosavePath()
      const { project, text } = JSON.parse(await readFile(path, 'utf8'))
      return { project, text, at: (await stat(path)).mtimeMs }
    } catch {
      return null
    }
  },

  // есть ли что терять при закрытии окна
  unsaved: (v: boolean): void => ipcRenderer.send('nova:unsaved', v),

  audio: readAudio,
  audioTracks: countTracks,
  frameRate,
  peaks: readPeaks
}

export type NovaFilesApi = typeof novaFiles
