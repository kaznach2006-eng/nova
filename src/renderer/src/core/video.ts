// Подгрузка, перемотка и синхронное воспроизведение видео и звука. Декод — нативным <video> Chromium.
// У каждого ПОЯВЛЕНИЯ видео на таймлайне свой элемент (ключ экземпляра, см. scenes.ts): два куска
// одной записи стоят на разных секундах и не должны перематывать друг друга.
import { NovaDocument, Layer, speedOf } from './document'
import { flattenMedia, MediaInstance } from './scenes'

interface Entry {
  src: string
  el: HTMLVideoElement
  ready: boolean // есть первый кадр и метаданные
  failed: boolean
  loading: Promise<void>
  shown: number // время кадра, который сейчас на картинке; NaN — ещё не показан ни один
  onShown?: () => void
}

const entries = new Map<string, Entry>()

// data-URL → blob-URL (один на исходник): элементы делят одни данные, перемотка быстрее.
const blobUrls = new Map<string, Promise<string>>()
export function playableUrl(src: string): Promise<string> {
  if (!src.startsWith('data:')) return Promise.resolve(src)
  let p = blobUrls.get(src)
  if (!p) {
    p = fetch(src)
      .then((r) => r.blob())
      .then((b) => URL.createObjectURL(b))
      .catch(() => src)
    blobUrls.set(src, p)
  }
  return p
}

function ensureEntry(key: string, src: string): Entry {
  const old = entries.get(key)
  if (old && old.src === src) return old
  if (old) {
    old.el.pause()
    old.el.removeAttribute('src')
    old.el.load()
  }
  const el = document.createElement('video')
  el.muted = true // чтобы play() не блокировался автоплей-политикой
  el.playsInline = true
  el.crossOrigin = 'anonymous' // файлы с диска идут по своему протоколу: иначе ни экспорта холста, ни звука
  el.preload = 'auto'
  const entry: Entry = { src, el, ready: false, failed: false, loading: Promise.resolve(), shown: NaN }
  const seen = (_: number, m: VideoFrameCallbackMetadata): void => {
    entry.shown = m.mediaTime
    entry.onShown?.()
    el.requestVideoFrameCallback(seen)
  }
  el.requestVideoFrameCallback(seen)
  entry.loading = new Promise<void>((resolve) => {
    el.onloadeddata = () => {
      entry.ready = true
      if (el.videoWidth) sizes.set(src, { w: el.videoWidth, h: el.videoHeight })
      resolve()
    }
    el.onerror = () => {
      entry.failed = true
      resolve()
    }
    void playableUrl(src).then((u) => {
      el.src = u
    })
  })
  entries.set(key, entry)
  return entry
}

// Загруженный <video> по ключу экземпляра (для рендера вложенных сцен и звука)
export function videoElement(key: string): HTMLVideoElement | undefined {
  const e = entries.get(key)
  return e?.ready ? e.el : undefined
}

// Размер кадра исходника: его знаем и тогда, когда сам <video> далеко от плейхеда и закрыт
const sizes = new Map<string, { w: number; h: number }>()
export function sourceSize(src: string | undefined): { w: number; h: number } | undefined {
  return src === undefined ? undefined : sizes.get(src)
}

// В длинном ролике сотни кусков. Все сразу <video> не держим: это гигабайты видеопамяти и рывки.
// До FEW экземпляров — открыты все, дальше — только те, что рядом с плейхедом.
const FEW = 48
const AHEAD = 8
const BEHIND = 2
const KEEP = 20 // закрываем то, что дальше этого: шаг туда-сюда не должен открывать файлы заново

let held = 0
// Пока идёт экспорт или съёмка кадров, окно не закрывает записи, которые им нужны
export function holdVideos(): () => void {
  held++
  let done = false
  return () => {
    if (!done) held--
    done = true
  }
}

const dropped: ((el: HTMLVideoElement) => void)[] = []
export function onVideoDrop(fn: (el: HTMLVideoElement) => void): void {
  dropped.push(fn)
}

const within = (v: MediaInstance, t: number, back: number, fwd: number, duration: number): boolean =>
  (v.end >= t - back && v.start <= t + fwd) || (t + fwd > duration && v.start <= t + fwd - duration) // повтор: после конца — начало

let trimmed = 0
function trimVideos(all: MediaInstance[], t: number, duration: number): void {
  if (held || entries.size <= FEW || performance.now() - trimmed < 1000) return
  trimmed = performance.now()
  const near = new Set(all.filter((v) => within(v, t, KEEP, KEEP, duration)).map((v) => v.key))
  for (const [key, e] of entries) {
    if (near.has(key) || !e.ready) continue
    entries.delete(key)
    for (const fn of dropped) fn(e.el)
    e.el.pause()
    e.el.removeAttribute('src')
    e.el.load()
  }
}

// Открыть видео и звук документа (в т.ч. внутри вложенных сцен) и дождаться их.
// near — секунда плейхеда: в длинном ролике открываем только соседей и ждём лишь то, что в кадре.
// ids — нужны только эти слои верхнего уровня.
export async function loadVideos(doc: NovaDocument, want: { near?: number; ids?: string[] } = {}): Promise<void> {
  const tops = doc.layers.filter((l) => (l.kind === 'video' || l.kind === 'audio') && l.src && (!want.ids || want.ids.includes(l.id)))
  const jobs = new Map<string, Entry>()
  let wait: Entry[] | null = null
  const all = want.ids ? [] : flattenMedia(doc)
  const near = want.near
  if (near !== undefined && all.length > FEW) {
    wait = []
    const asked = new Set<string>()
    for (const v of all) {
      const src = v.layer.src as string
      const now = isActive(v, near)
      // по одному экземпляру каждого файла открываем всё равно: нужен размер кадра
      const probe = v.layer.kind === 'video' && !sizes.has(src) && !asked.has(src)
      if (!now && !probe && !within(v, near, BEHIND, AHEAD, doc.duration)) continue
      asked.add(src)
      const e = ensureEntry(v.key, src)
      jobs.set(v.key, e)
      if (now) wait.push(e)
    }
    for (const l of tops) {
      const have = jobs.get(l.id) ?? (l.vduration === undefined ? ensureEntry(l.id, l.src as string) : entries.get(l.id))
      if (!have || have.src !== l.src) continue
      jobs.set(l.id, have)
      if (l.vduration === undefined) wait.push(have) // без длины файла клип не подрезать
    }
    trimVideos(all, near, doc.duration)
  } else {
    for (const v of all) jobs.set(v.key, ensureEntry(v.key, v.layer.src as string))
    // скрытые и вышедшие за окно видео верхнего уровня тоже нужны (габариты рамки, инспектор)
    for (const l of tops) if (!jobs.has(l.id)) jobs.set(l.id, ensureEntry(l.id, l.src as string))
  }
  const pending = (wait ?? [...jobs.values()]).filter((e) => !e.ready && !e.failed)
  if (pending.length) await Promise.all(pending.map((e) => e.loading))
  for (const l of tops) {
    const e = jobs.get(l.id)
    if (e?.ready) {
      l._video = e.el
      l.vduration = e.el.duration || 0
    }
  }
}

// время внутри источника для экземпляра на момент времени таймлайна
function sourceTime(v: MediaInstance, el: HTMLVideoElement, t: number): number {
  const dur = Number.isFinite(el.duration) ? el.duration : Infinity
  return Math.max(0, Math.min(dur - 0.001, (t - v.shift) * v.rate))
}

// то же для слоя верхнего уровня (инспектор показывает текущее место в источнике)
export function videoTimeFor(layer: Layer, docTime: number): number {
  const dur = layer.vduration ?? (layer._video?.duration || 0)
  return Math.max(0, Math.min(dur > 0 ? dur - 0.001 : 0, (docTime - (layer.clipStart ?? 0)) * speedOf(layer) + (layer.trim ?? 0)))
}

const isActive = (v: MediaInstance, t: number): boolean => t >= v.start - 1e-4 && t <= v.end + 1e-4

// Перемотать видимые видео на нужный кадр (скраб/пауза/экспорт). Резолвится, когда кадры готовы; false — не дождались.
// maxWait — страховка от зависшей перемотки; экспорт ждёт дольше, чтобы не записать чужой кадр.
// skip — экземпляры, чей кадр уже получен другим путём.
export function seekVideos(
  doc: NovaDocument,
  docTime: number,
  maxWait = 250,
  skip?: ReadonlyMap<string, unknown>
): Promise<boolean> {
  const tasks: Promise<boolean>[] = []
  for (const v of flattenMedia(doc)) {
    if (v.layer.kind === 'audio' || !isActive(v, docTime)) continue // звук на паузе не нужен, в экспорт он идёт отдельно
    const el = skip?.has(v.key) ? undefined : videoElement(v.key)
    if (!el) continue
    // миллисекунда вперёд: 2/30 с в дробях чуть меньше начала кадра, и Chromium показывал бы предыдущий
    const target = sourceTime(v, el, docTime + 0.001)
    if (!el.seeking && el.readyState >= 2 && Math.abs(el.currentTime - target) < 0.0005) continue
    tasks.push(
      new Promise<boolean>((resolve) => {
        // На картинке прежний кадр ещё какое-то время после «перемотано», после первой перемотки — особенно долго
        const entry = entries.get(v.key)
        const far = (): boolean => !entry || !(Math.abs(entry.shown - target) < 0.05)
        const was = entry?.shown
        let last = 0
        const done = (ok: boolean): void => {
          if (entry) entry.onShown = undefined
          window.clearTimeout(last)
          el.removeEventListener('seeked', check)
          el.removeEventListener('loadeddata', check)
          window.clearTimeout(timer)
          resolve(ok)
        }
        const check = (): void => {
          if (el.seeking) return
          // перемотку перебил кто-то другой (окно двинуло плейхед) — просим свой кадр ещё раз
          if (Math.abs(el.currentTime - target) > 0.02) el.currentTime = target
          else if (el.readyState >= 2) {
            if (!far() && entry?.shown !== was) done(true)
            // кадр может быть тем же, что и был, тогда нового показа не будет: рядом ждём недолго, далеко — дольше
            else {
              window.clearTimeout(last)
              last = window.setTimeout(() => done(true), far() ? 1500 : 90)
            }
          }
        }
        const timer = window.setTimeout(() => done(false), maxWait)
        if (entry) entry.onShown = check
        el.addEventListener('seeked', check)
        el.addEventListener('loadeddata', check)
        el.currentTime = target
      })
    )
  }
  return Promise.all(tasks).then((all) => all.every(Boolean))
}

// Все видимые видео прямо сейчас стоят на своём кадре. Пока ждали одно, окно могло увести другое на свой плейхед.
export function videosAt(doc: NovaDocument, docTime: number): boolean {
  return flattenMedia(doc).every((v) => {
    if (v.layer.kind === 'audio' || !isActive(v, docTime)) return true
    const el = videoElement(v.key)
    return !el || (!el.seeking && el.readyState >= 2 && Math.abs(el.currentTime - sourceTime(v, el, docTime + 0.001)) < 0.02)
  })
}

const PREROLL = 1.5 // за сколько секунд до появления клипа готовим его первый кадр

// Синхронизация плейбека, зовётся на каждом кадре: видимые видео играют (и подтягиваются при
// рассинхроне), остальные стоят; клип, который скоро начнётся, заранее перемотан на первый кадр.
export function syncVideos(doc: NovaDocument, t: number, rate: number): void {
  const live = new Set<HTMLVideoElement>()
  const all = flattenMedia(doc)
  for (const v of all) {
    const el = videoElement(v.key)
    if (!el) continue
    live.add(el)
    if (!isActive(v, t)) {
      if (!el.paused) el.pause()
      if (v.start > t && v.start - t < PREROLL) {
        const first = sourceTime(v, el, v.start)
        if (!el.seeking && Math.abs(el.currentTime - first) > 0.02) el.currentTime = first
      }
      continue
    }
    const target = sourceTime(v, el, t)
    // источник короче клипа: стоим на последнем кадре (play() после конца начал бы сначала)
    if (Number.isFinite(el.duration) && target >= el.duration - 0.05) {
      if (!el.paused) el.pause()
      continue
    }
    const pace = Math.max(0.0625, Math.min(16, rate * v.rate)) // пределы Chromium
    // персонаж обязан идти кадр в кадр со своей записью, иначе у него двоится край: чуть ускоряем или придерживаем
    const h = v.cut ? all.find((x) => x.key === v.cut) : undefined
    const host = h && videoElement(h.key)
    if (h && host && !host.paused && !el.paused && !host.seeking && !el.seeking) {
      const off = el.currentTime - target - (host.currentTime - sourceTime(h, host, t))
      if (Math.abs(off) > 0.12) el.currentTime = target + host.currentTime - sourceTime(h, host, t) + 0.05
      const near = Math.max(0.0625, Math.min(16, pace * (1 - Math.max(-0.3, Math.min(0.3, off * 8)))))
      if (Math.abs(el.playbackRate - near) > 0.004) el.playbackRate = near
      continue
    }
    if (el.playbackRate !== pace) el.playbackRate = pace
    const drift = Math.abs(el.currentTime - target)
    if (!el.seeking && drift > (el.paused ? 0.06 : 0.25) * Math.max(1, v.rate)) el.currentTime = target
    if (el.paused) void el.play().catch(() => undefined)
  }
  // видео удалённых слоёв и других сцен не должны продолжать играть
  for (const e of entries.values()) if (!live.has(e.el) && !e.el.paused) e.el.pause()
}

export function pauseVideos(): void {
  for (const e of entries.values()) if (!e.el.paused) e.el.pause()
}
