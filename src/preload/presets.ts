// «Мои заготовки»: наборы слоёв (карточка с промокодом, заставка, подпись), которые вставляются в любой проект.
// Лежат в userData/presets/<имя>.json — по файлу на заготовку.
import { ipcRenderer } from 'electron'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'fs/promises'
import { join } from 'path'

const dir = async (): Promise<string> => join((await ipcRenderer.invoke('nova:user-data')) as string, 'presets')
const safe = (name: string): string => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().slice(0, 60) || 'Заготовка'

async function list(): Promise<{ name: string; at: number }[]> {
  const d = await dir()
  const names = (await readdir(d).catch(() => [] as string[])).filter((n) => n.endsWith('.json'))
  const out = await Promise.all(names.map(async (n) => ({ name: n.slice(0, -5), at: (await stat(join(d, n))).mtimeMs })))
  return out.sort((a, b) => b.at - a.at)
}
async function save(name: string, json: string): Promise<string> {
  const d = await dir()
  await mkdir(d, { recursive: true })
  const n = safe(name)
  await writeFile(join(d, `${n}.json`), json, 'utf8')
  return n
}
const read = async (name: string): Promise<string> => readFile(join(await dir(), `${safe(name)}.json`), 'utf8')
const remove = async (name: string): Promise<void> => rm(join(await dir(), `${safe(name)}.json`), { force: true })

export const novaPresets = { list, save, read, remove }
export type NovaPresetsApi = typeof novaPresets
