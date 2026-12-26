// Открытый проект как файл: где лежит, сохранён ли, копия на случай сбоя, пропавшие медиафайлы.
// Путь привязан к номеру проекта (doc.pid), а не к окну: Ctrl+Z после «Открыть» возвращает прежний
// проект вместе с его файлом, и сохранение не попадёт в чужой.
import { useSyncExternalStore } from 'react'
import { baseName, mediaPath, mediaUrl } from '../../../shared/media'
import { bus } from './appBus'
import { createDocument, type Layer, type NovaDocument } from './document'
import { linksOf, relinkDoc, spareOf } from './relink'
import { deserializeProject, serializeProject } from './project'

export interface SessionState {
  path: string | null
  dirty: boolean
  missing: string[] // файлы, которых нет на месте
  recovery: { at: number; project: string | null } | null // работа, не сохранённая в прошлый раз
  collecting: number | null // проект собирается в папку: доля скопированного
}

const files = window.novaFiles
const projects = new Map<number, { path: string | null; saved: NovaDocument }>()
let state: SessionState = { path: null, dirty: false, missing: [], recovery: null, collecting: null }
let recovered: { project: string | null; text: string } | null = null
const listeners = new Set<() => void>()

function set(patch: Partial<SessionState>): void {
  const next = { ...state, ...patch }
  if ((Object.keys(next) as (keyof SessionState)[]).every((k) => next[k] === state[k])) return
  if (next.dirty !== state.dirty) files?.unsaved(next.dirty)
  state = next
  for (const l of listeners) l()
}

export function useSession(): SessionState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

const pidOf = (doc: NovaDocument): number => doc.pid ?? 0

// ---- недавние проекты: последние открытые и сохранённые файлы, новые сверху ----
export interface RecentProject {
  path: string
  at: number // когда открывали или сохраняли, мс
}
const RECENT_KEY = 'nova.recent'
const RECENT_MAX = 10
const samePath = (a: string, b: string): boolean => a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase()
function readRecent(): RecentProject[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as RecentProject[]
    return Array.isArray(v) ? v.filter((r) => typeof r?.path === 'string' && r.path).slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}
let recent: RecentProject[] = readRecent()
const recentListeners = new Set<() => void>()
function setRecent(next: RecentProject[]): void {
  recent = next
  localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  for (const l of recentListeners) l()
}
function remember(path: string): void {
  setRecent([{ path, at: Date.now() }, ...recent.filter((r) => !samePath(r.path, path))].slice(0, RECENT_MAX))
}
export function forgetRecent(path: string): void {
  setRecent(recent.filter((r) => !samePath(r.path, path)))
}
export function clearRecent(): void {
  setRecent([])
}
export function useRecent(): RecentProject[] {
  return useSyncExternalStore(
    (l) => {
      recentListeners.add(l)
      return () => recentListeners.delete(l)
    },
    () => recent
  )
}

// Плейхед и кэши картинок не в счёт: смотрим только на содержимое
const sameWork = (a: NovaDocument, b: NovaDocument): boolean =>
  a === b ||
  (a.layers === b.layers &&
    a.marks === b.marks &&
    a.scenes === b.scenes &&
    a.activeSceneId === b.activeSceneId &&
    a.duration === b.duration &&
    a.look === b.look &&
    a.width === b.width &&
    a.height === b.height)

// ---- медиафайлы ----
function allLayers(doc: NovaDocument): Layer[] {
  return [...doc.layers, ...(doc.scenes ?? []).flatMap((s) => (s.id === doc.activeSceneId ? [] : s.layers))]
}
function pathsOf(doc: NovaDocument): string[] {
  return pathList(doc, linksOf)
}
function pathList(doc: NovaDocument, links: (l: Layer) => (string | undefined)[]): string[] {
  return [...new Set(allLayers(doc).flatMap(links).map((s) => mediaPath(s)).filter((p): p is string => !!p))]
}

// Где сейчас файлы проекта. Пропавшие ищем по имени рядом с проектом — он мог переехать вместе с ними.
function locate(doc: NovaDocument, folders: string[]): { map: Record<string, string>; missing: string[] } {
  const map: Record<string, string> = {}
  const missing: string[] = []
  const paths = pathsOf(doc)
  const spare = pathList(doc, spareOf).filter((p) => !paths.includes(p))
  const found = files && paths.length ? files.locate([...paths, ...spare], folders) : {}
  // без запасных проект играет как надо, поэтому о пропаже не спрашиваем
  for (const p of spare) if (found[p] && found[p] !== p) map[mediaUrl(p)] = mediaUrl(found[p] as string)
  for (const p of paths) {
    const at = found[p]
    if (!at) missing.push(p)
    else if (at !== p) map[mediaUrl(p)] = mediaUrl(at)
  }
  return { map, missing }
}

// Пользователь показал, где пропавший файл; остальные пробуем найти в той же папке
export async function relink(path: string): Promise<void> {
  const now = await files?.findFile(baseName(path))
  if (now) relinkTo(path, now)
}
export function relinkTo(path: string, now: string): void {
  const { map } = locate(bus.getDocument(), [files!.folderOf(now)])
  bus.dispatch({ type: 'media.relink', payload: { map: { ...map, [mediaUrl(path)]: mediaUrl(now) } } })
  set({ missing: locate(bus.getDocument(), []).missing })
}

// ---- открыть и сохранить ----
export function newProject(width?: number, height?: number): void {
  const d = bus.getDocument()
  bus.dispatch({ type: 'doc.new', payload: { width: width ?? d.width, height: height ?? d.height } })
}

export function openText(text: string, path: string | null): void {
  const doc = deserializeProject(text)
  const { map, missing } = locate(doc, path && files ? [files.folderOf(path)] : [])
  bus.dispatch({ type: 'doc.load', payload: { doc: Object.keys(map).length ? relinkDoc(doc, map) : doc } })
  const now = bus.getDocument()
  projects.set(pidOf(now), { path, saved: now })
  set({ path, dirty: false, missing })
  if (path) remember(path)
}

// Вернуть прежнюю версию проекта: открывается на месте текущего и считается несохранённой —
// Ctrl+S сделает её основной, а прежнее состояние возвращает Ctrl+Z
export function openVersion(text: string, path: string): void {
  openText(text, path)
  const now = bus.getDocument()
  projects.set(pidOf(now), { path, saved: { ...now, layers: [] } })
  set({ path, dirty: true })
}

export async function openPath(path: string): Promise<void> {
  if (!files) throw new Error('файлы доступны только в приложении')
  openText(await files.read(path), path)
}

// Записать проект. path не задан — в его же файл, а если файла ещё нет — спросить. null — передумали.
export async function save(path?: string, ask = false): Promise<string | null> {
  if (!files) throw new Error('сохранение на диск доступно только в приложении')
  const doc = bus.getDocument()
  const known = projects.get(pidOf(doc))?.path ?? null
  let target = path ?? (ask ? null : known)
  const text = serializeProject(doc)
  if (target) await files.save(text, target)
  else target = await files.saveAs(text, known ? baseName(known) : 'Мой ролик.nova')
  if (!target) return null
  projects.set(pidOf(doc), { path: target, saved: doc })
  remember(target)
  refresh() // пока писали, документ могли поправить
  if (!state.dirty) void files.autosave(null, null)
  return target
}

// Собрать проект в одну папку: все файлы ложатся в «Медиа» рядом с .nova, исходники остаются где были.
// Папка переезжает на другой компьютер целиком. path — куда положить .nova; без него спрашиваем место.
export async function collect(path?: string): Promise<{ path: string; files: number; bytes: number } | null> {
  if (!files) throw new Error('сборка в папку доступна только в приложении')
  if (state.collecting !== null) throw new Error('проект уже собирается')
  if (state.missing.length) throw new Error(`сначала покажи, где файл «${baseName(state.missing[0])}»`)
  const doc = bus.getDocument()
  const known = projects.get(pidOf(doc))?.path
  const target = path ?? (await files.collectTo(known ? baseName(known) : 'Мой ролик.nova'))
  if (!target) return null
  set({ collecting: 0 })
  try {
    const need = pathList(doc, linksOf)
    const { map, bytes } = await files.collect([...new Set([...need, ...pathList(doc, spareOf)])], need, files.folderOf(target), (part) => set({ collecting: part }))
    if (pidOf(bus.getDocument()) !== pidOf(doc)) throw new Error('пока копировались файлы, открыли другой проект')
    const links = Object.fromEntries(Object.entries(map).filter(([a, b]) => a !== b).map(([a, b]) => [mediaUrl(a), mediaUrl(b)]))
    if (Object.keys(links).length) bus.dispatch({ type: 'media.relink', payload: { map: links } })
    await save(target)
    return { path: target, files: Object.keys(map).length, bytes }
  } finally {
    set({ collecting: null })
  }
}

// ---- копия на случай сбоя ----
const AUTOSAVE_MS = 4000
let timer: number | undefined
let copied: NovaDocument | null = null // что уже лежит в копии

function refresh(): void {
  const doc = bus.getDocument()
  let p = projects.get(pidOf(doc))
  if (!p) {
    // новый проект: чистый, пока в нём ничего не сделали
    p = { path: null, saved: doc.layers.length ? { ...doc, layers: [] } : doc }
    projects.set(pidOf(doc), p)
  }
  set({ path: p.path, dirty: !sameWork(doc, p.saved) })
}

function writeCopy(now = false): void {
  window.clearTimeout(timer)
  timer = undefined
  const doc = bus.getDocument()
  // прошлую несохранённую работу не затираем, пока человек не решил, нужна ли она
  if (!files || state.recovery || !state.dirty || (copied && sameWork(copied, doc))) return
  copied = doc
  if (now) files.autosaveNow(serializeProject(doc), state.path)
  else void files.autosave(serializeProject(doc), state.path).catch(() => (copied = null))
}

export function takeRecovery(yes: boolean): void {
  const r = recovered
  recovered = null
  set({ recovery: null })
  if (yes && r) {
    openText(r.text, r.project)
    const doc = bus.getDocument()
    // на диске проект старее, чем то, что вернули
    projects.set(pidOf(doc), { path: r.project, saved: createDocument() })
    copied = doc
    refresh()
  } else {
    void files?.autosave(null, null)
    copied = null
    writeCopy()
  }
}

// Стартовый пример не считается несохранённой работой
export function markClean(): void {
  const doc = bus.getDocument()
  projects.set(pidOf(doc), { path: null, saved: doc })
  refresh()
}

let started = false
export function startSession(): void {
  if (started) return
  started = true
  let doc = bus.getDocument()
  bus.subscribe((next) => {
    if (next === doc) return
    const moved = doc.pid !== next.pid || !sameWork(doc, next)
    doc = next
    if (!moved) return // двигается только плейхед
    refresh()
    timer ??= window.setTimeout(writeCopy, AUTOSAVE_MS)
  })
  window.addEventListener('beforeunload', () => writeCopy(true))
  void files?.readAutosave().then((r) => {
    if (!r) return
    recovered = { project: r.project, text: r.text }
    set({ recovery: { at: r.at, project: r.project } })
  })
}
