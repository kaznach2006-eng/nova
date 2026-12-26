// Библиотека эффектов и музыки: что лежит в папке и как это встаёт в ролик.
// Короткий эффект ставится ударом в бегунок: вжух начинается раньше склейки, а бьёт ровно в неё.
import { getTrackClips } from './track'
import { bus } from './appBus'
import { probeMedia } from './media'
import { peaksOf, PEAK_RATE } from './waveform'
import { mediaPath } from '../../../shared/media'
import type { LibraryFile } from '../../../preload/library'

export type { LibraryFile }

const ROOT_KEY = 'nova.library'
export const LIBRARY_DRAG = 'application/x-nova-library' // что тащат мышью из панели: ссылка на файл
export const SHORT_SEC = 12 // длиннее — это музыка или фон: играет с бегунка, а не «бьёт»

let files: LibraryFile[] | null = null
let root = ''

export const libraryRoot = async (): Promise<string> =>
  (root ||= localStorage.getItem(ROOT_KEY) ?? (await window.novaLibrary?.defaultRoot()) ?? '')

export async function loadLibrary(fresh = false): Promise<LibraryFile[] | null> {
  if (!files || fresh) files = (await window.novaLibrary?.list(await libraryRoot())) ?? null
  return files
}

export async function pickLibrary(): Promise<boolean> {
  const next = await window.novaLibrary?.pick(await libraryRoot())
  if (!next) return false
  root = next
  localStorage.setItem(ROOT_KEY, next)
  files = null
  return true
}

// Поиск по словам в имени и разделе, в любом порядке
export function searchLibrary(list: LibraryFile[], query: string): LibraryFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length ? list.filter((f) => words.every((w) => `${f.group} ${f.name}`.toLowerCase().includes(w))) : list
}

// Секунда, в которую эффект «бьёт»: начало самого громкого места. Длинная запись бьёт сразу.
export function hitOf(data: Float32Array, duration: number): number {
  if (duration > SHORT_SEC) return 0
  let max = 0
  for (const v of data) if (v > max) max = v
  if (!max) return 0
  const i = data.findIndex((v) => v >= max * 0.9)
  return i / PEAK_RATE
}

// Накладка снята на чёрном (засветка, пыль, искры): чёрное убирает режим «экран»
async function onBlack(src: string): Promise<boolean> {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.preload = 'auto'
  const ok = await new Promise<boolean>((resolve) => {
    v.onloadeddata = () => resolve(true)
    v.onerror = () => resolve(false)
    v.src = src
  })
  if (!ok) return false
  const c = document.createElement('canvas')
  c.width = c.height = 16
  const x = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  x.drawImage(v, 0, 0, 16, 16)
  v.removeAttribute('src')
  const d = x.getImageData(0, 0, 16, 16).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += Math.max(d[i], d[i + 1], d[i + 2])
  return sum / 256 < 28
}

// Поставить файл библиотеки на секунду t. Возвращает id слоя.
const FLASH_SEC = 0.9

export async function addFromLibrary(file: LibraryFile, t = bus.getDocument().time, volume?: number): Promise<string> {
  const { src, name, kind } = file
  if (kind === 'audio') {
    const peaks = await peaksOf(src)
    const length = peaks?.duration || (await probeMedia(src, 'audio')).duration
    if (!length) throw new Error(`«${name}» не читается`)
    const start = t - (peaks ? hitOf(peaks.data, length) : 0)
    // до удара нет места (начало ролика) — эффект входит с середины, удар остаётся на месте
    bus.dispatch({ type: 'audio.add', payload: { src, name, length, t: Math.max(0, start), trim: Math.max(0, -start), volume } })
    return bus.getDocument().layers[0].id
  }
  const info = await probeMedia(src, kind)
  if (!info.width) throw new Error(`«${name}» не читается`)
  const doc = bus.getDocument()
  const montage = doc.layers.some((l) => l.kind !== 'audio')
  const screen = kind === 'video' && (await onBlack(src))
  const full = info.duration || 3
  // засветка — вспышка на стыке: длинную ускоряем, иначе она заливает кадр и прячет картинку
  const speed = screen ? Math.min(4, Math.max(1, +(full / FLASH_SEC).toFixed(2))) : 1
  const len = full / speed
  // засветка самая яркая в середине, она и должна закрыть стык; обычное видео начинается с бегунка
  const start = screen ? t - len / 2 : t
  const from = Math.max(0, start)
  const end = montage ? Math.min(doc.duration, start + len) : start + len
  bus.beginTransaction()
  if (!montage && end > doc.duration) bus.apply({ type: 'doc.duration', payload: { duration: +end.toFixed(3) } })
  const ratio = [doc.width / info.width, doc.height / info.height]
  bus.apply({
    type: 'layer.add',
    payload: {
      kind,
      src,
      name,
      x: doc.width / 2,
      y: doc.height / 2,
      scale: +(screen ? Math.max(...ratio) * 1.002 : Math.min(...ratio)).toFixed(4),
      inPoint: +from.toFixed(3),
      outPoint: +end.toFixed(3),
      ...(kind === 'video' ? { clipStart: +from.toFixed(3), trim: +((from - start) * speed).toFixed(3), muted: screen || undefined } : {}),
      ...(screen ? { blend: 'screen' as const } : {}),
      ...(speed !== 1 ? { speed } : {})
    }
  })
  bus.endTransaction()
  const { layers } = bus.getDocument()
  return layers[layers.length - 1].id
}

export async function findInLibrary(pathOrName: string): Promise<LibraryFile | undefined> {
  const list = (await loadLibrary()) ?? []
  const q = pathOrName.replace(/\\/g, '/').toLowerCase()
  return list.find((f) => mediaPath(f.src)?.toLowerCase() === q) ?? list.find((f) => f.name.toLowerCase() === q) ?? searchLibrary(list, pathOrName)[0]
}

// Один звук на каждую склейку монтажа (вжух на стыках): удар эффекта — ровно в стык. Одна отмена
export async function addOnCuts(file: LibraryFile, volume?: number): Promise<string[]> {
  if (file.kind !== 'audio') throw new Error('на склейки ставятся звуки')
  const peaks = await peaksOf(file.src)
  if (peaks && peaks.duration > SHORT_SEC) throw new Error('на склейки ставятся короткие звуки: вжухи, удары, щелчки')
  const cuts = getTrackClips(bus.getDocument())
    .slice(1)
    .map((c) => c.inPoint ?? 0)
  if (!cuts.length) throw new Error('в монтаже одна склейка не получится: нужно хотя бы два клипа')
  return addAt(file, cuts, volume)
}

// Короткий звук на каждую метку шкалы: удар ровно в метку (выстрелы, толчки камерой, «громкие моменты»)
export async function addOnMarks(file: LibraryFile, volume?: number): Promise<string[]> {
  if (file.kind !== 'audio') throw new Error('на метки ставятся звуки')
  const peaks = await peaksOf(file.src)
  if (peaks && peaks.duration > SHORT_SEC) throw new Error('на метки ставятся короткие звуки: удары, вжухи, щелчки')
  const marks = (bus.getDocument().marks ?? []).map((m) => m.t)
  if (!marks.length) throw new Error('на шкале нет меток: поставь M или нажми «Найти громкие моменты»')
  return addAt(file, marks, volume)
}

async function addAt(file: LibraryFile, times: number[], volume?: number): Promise<string[]> {
  const cuts = times
  const ids: string[] = []
  bus.beginTransaction()
  try {
    for (const t of cuts) ids.push(await addFromLibrary(file, t, volume))
  } finally {
    bus.endTransaction()
  }
  return ids
}
