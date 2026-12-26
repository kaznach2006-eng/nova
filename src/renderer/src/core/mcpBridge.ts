// Мост MCP на стороне рендерера.
// main-процесс присылает запросы (window.novaBridge.onInvoke), мы исполняем их на ОБЩЕЙ шине
// команд и отвечаем (sendResult). Так Claude через MCP-сервер в main дёргает те же команды,
// что и UI. Если preload не подключён (например, открыто в обычном браузере) — тихо выходим.
import { allBeats, beatTimes, loadRhythms, rhythmOf } from './beats'
import type { Look } from './look'
import type { FocusMode } from './document'
import type { ZoomKind } from './zoom'
import { bus } from './appBus'
import type { NovaDocument, Layer, AnimProp, BlendMode, MatteMode, MarkColor, Speaker } from './document'
import { renderDocument, computeAlign, computeAlignMany, computeFit, computeCorner, computeHalf, type Corner, type FitMode, type Half, type AlignManyOp } from './renderer'
import { cleanCrop } from './crop'
import { loadImages } from './images'
import { needsShots, STAGE_IDS, STAGES, type StageId } from './stage'
import { shotsAt } from './stageShots'
import { canNestScene } from './scenes'
import { asOpen, readScene } from './compose'
import { getTrackClips } from './track'
import { cueText, CAPTION_STYLES } from './captions'
import { speakerOf } from './speakers'
import { recognizeSpeech, speechSources } from './speech'
import { setReversed } from './reverse'
import { setRamp } from './ramp'
import { findPauses, removePauses } from './silence'
import { freezeFrame } from './freeze'
import { levelVolume, setClean } from './voice'
import { buildHighlights, findMoments, markMoments } from './moments'
import { insertPreset, savePreset } from './stash'
import { makeCover } from './cover'
import { improveClip } from './improve'
import { lutFromText } from './lut'
import { autoReframe } from './reframe'
import { punchOnMarks } from './punch'
import { cutWords, transcribe } from './textcut'
import { addEmoji } from './emoji'
import { quickShort } from './quickshort'
import { VOICE_FX, type VoiceFx } from './voicefx'
import { setLutAll } from '../ui/LutPanel'
import { DEFAULT_KEY, edgeColor, layerSource } from './chroma'
import { autoColor, autoColorAll } from './autocolor'
import { cutObject, pickObject, reuse, targetOf, type CutPoint } from './cutout'
import { MOVES, type SubjectLook } from './subject'
import { cutState } from './cutPick'
import { cancelScene3d, FONTS_3D, makeScene3d, scene3dState, SCENES_3D, stageText } from './scene3d'
import { probeMedia, fitScale } from './media'
import { peaksOf } from './waveform'
import { addFromLibrary, addOnCuts, addOnMarks, findInLibrary, libraryRoot, loadLibrary, searchLibrary } from './library'
import { isTransitionType, TRANSITIONS, TRANSITION_DIRS, type TransitionDir } from './transitions'
import { replaceSource } from './replace'
import { collect, newProject, openPath, relinkTo, save as saveSession } from './session'
import { mediaPath } from '../../../shared/media'
import { AIR_LOOK, type Air } from './air'
import { chaptersOf } from './chapters'
import { DOODLE_LOOK, type Doodle } from './doodle'
import { hotWords, titleY, TITLES, wordsOf, type TitleId } from './titles'
import { overlaySpan } from './importMedia'
import { holdVideos, loadVideos, seekVideos, videosAt } from './video'
import { followUnder } from './followLayer'

// то, что видит main/Claude: документ без несериализуемого _img и тяжёлого src (ключи отдаём)
function serializeDoc(doc: NovaDocument): unknown {
  return {
    width: doc.width,
    height: doc.height,
    time: doc.time,
    duration: doc.duration,
    activeSceneId: doc.activeSceneId,
    look: doc.look,
    marks: doc.marks,
    scenes: doc.scenes?.map((s) => ({ id: s.id, name: s.name, duration: s.duration, layerCount: s.layers.length })),
    layers: doc.layers.map((l) => {
      const { _img, _video, src, cues, stage, ...rest } = l // несериализуемое (_img/_video) и тяжёлое (src, кадры сцены) не отдаём
      void _img
      void _video
      const hasMedia = l.kind === 'image' || l.kind === 'video' || l.kind === 'audio'
      return {
        ...rest,
        stage: stage?.kind,
        hasMedia,
        file: mediaPath(src) ?? undefined,
        cues: cues?.map((c, index) => ({ index, from: c.from, to: c.to, text: cueText(c), ...(c.who ? { who: c.who } : {}) }))
      }
    })
  }
}

function lastLayerId(): string | null {
  const ls = bus.getDocument().layers
  return ls.length ? ls[ls.length - 1].id : null
}

// новый клип монтажа встаёт под титры, поэтому он последний по времени, а не по порядку слоёв
const lastClipId = (): string | null => getTrackClips(bus.getDocument()).at(-1)?.id ?? null

// Ширина строки титра; 0 — не переносить
function wrapOf(v: unknown): number | undefined {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) throw new Error('wrap: ширина строки в px, 0 — не переносить')
  return n ? Math.round(n) : undefined
}

// Найти слой или объяснить, чего не хватает
function layerOf(id: unknown): Layer {
  const l = bus.getDocument().layers.find((x) => x.id === String(id))
  if (!l) throw new Error(`нет слоя ${String(id)}`)
  return l
}

// рендер текущего документа в PNG (прозрачный фон, без рамки выделения) -> dataURL
async function exportPngDataUrl(): Promise<string> {
  const doc = bus.getDocument()
  const off = document.createElement('canvas')
  off.width = doc.width
  off.height = doc.height
  const ctx = off.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  await loadImages(doc)
  await loadVideos(doc, { near: doc.time })
  await seekVideos(doc, doc.time, 3000) // без этого в кадр мог попасть прежний момент видео
  renderDocument(ctx, doc, null, false)
  return off.toDataURL('image/png')
}

// Кадры сцены одной картинкой с подписанными секундами: так Claude смотрит, что получилось
async function contactSheet(doc: NovaDocument, times: number[], cell = times.length > 6 ? 300 : 420): Promise<string> {
  const k = Math.min(1, cell / doc.width)
  const [w, h] = [Math.round(doc.width * k), Math.round(doc.height * k)]
  const cols = Math.min(times.length, Math.max(1, Math.floor(1700 / (w + 6))))
  const sheet = document.createElement('canvas')
  sheet.width = cols * (w + 6)
  sheet.height = Math.ceil(times.length / cols) * (h + 24)
  const out = sheet.getContext('2d') as CanvasRenderingContext2D
  const frame = document.createElement('canvas')
  frame.width = doc.width
  frame.height = doc.height
  const ctx = frame.getContext('2d') as CanvasRenderingContext2D
  out.fillStyle = '#000'
  out.fillRect(0, 0, sheet.width, sheet.height)
  out.imageSmoothingQuality = 'high'
  out.font = '14px "Segoe UI", sans-serif'
  await loadImages(doc)
  const free = holdVideos()
  try {
    for (const [i, raw] of times.entries()) {
      const time = Math.max(0, Math.min(doc.duration, raw))
      const now = { ...doc, time }
      await loadVideos(now, { near: time })
      let ready = await seekVideos(now, time, 15000)
      for (let i = 0; i < 8 && ready && !videosAt(now, time); i++) ready = await seekVideos(now, time, 15000)
      renderDocument(ctx, now, null, true)
      const x = (i % cols) * (w + 6)
      const y = Math.floor(i / cols) * (h + 24)
      out.drawImage(frame, x, y, w, h)
      out.fillStyle = '#fff'
      out.fillText(`${time.toFixed(2)} с${ready ? '' : ' · видео не успело загрузиться'}`, x + 4, y + h + 16)
    }
  } finally {
    free()
  }
  return sheet.toDataURL('image/jpeg', 0.88)
}

type Invoke = { id: number; method: string; params: Record<string, unknown> }

// исполнение одного запроса -> результат (или бросает ошибку)
async function handle(method: string, p: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'getDocument':
      return serializeDoc(bus.getDocument())

    case 'newDocument':
      newProject(p.width as number | undefined, p.height as number | undefined)
      return { ok: true }

    case 'addLayer': {
      const l = p as Partial<Layer> & { kind: Layer['kind'] }
      // поля, которых нейросеть не прислала, приходят как undefined и затирали бы значения по умолчанию (слой вставал в угол 0,0)
      for (const k of Object.keys(l) as (keyof typeof l)[]) if (l[k] === undefined) delete l[k]
      // без координат слой встаёт в центр кадра, как при добавлении кнопкой, а не в левый верхний угол
      l.x ??= Math.round(bus.getDocument().width / 2)
      l.y ??= Math.round(bus.getDocument().height / 2)
      if (l.kind === 'video' && l.src) {
        // видео видно ровно столько, сколько длится исходник
        const { duration } = await probeMedia(l.src, 'video')
        l.inPoint ??= l.clipStart ?? 0
        if (duration) l.outPoint ??= +((l.clipStart ?? 0) + (duration - (l.trim ?? 0)) / (l.speed ?? 1)).toFixed(3)
      }
      if (l.kind === 'text') l.wrap = wrapOf(l.wrap ?? bus.getDocument().width * 0.9)
      bus.dispatch({ type: 'layer.add', payload: l })
      return { id: lastLayerId() }
    }

    case 'transform':
      bus.dispatch({ type: 'layer.transform', payload: p as { id: string } })
      return { ok: true }

    case 'effect':
      bus.dispatch({ type: 'layer.effect', payload: p as { id: string } })
      return { ok: true }

    case 'setText':
      bus.dispatch({
        type: 'layer.text',
        payload: {
          ...(p as { id: string }),
          ...(p.wrap !== undefined ? { wrap: wrapOf(p.wrap) } : {}),
          ...(p.textIn === 'none' ? { textIn: undefined } : {}),
          ...(p.mark === 'none' ? { mark: undefined } : {})
        }
      })
      return { ok: true }

    case 'setClip':
      bus.dispatch({ type: 'layer.clip', payload: p as { id: string } })
      return { ok: true }

    case 'setAudio':
      bus.dispatch({
        type: 'layer.audio',
        payload: {
          id: String(p.id),
          ...(p.volume != null ? { volume: Number(p.volume) } : {}),
          ...(p.muted != null ? { muted: Boolean(p.muted) } : {}),
          ...(p.duck != null ? { duck: Math.max(0, Math.min(1, Number(p.duck))) } : {}),
          ...(p.track != null ? { audioTrack: Math.max(0, Math.round(Number(p.track)) - 1) } : {})
        }
      })
      return { ok: true }

    case 'addAudio': {
      const src = String(p.src)
      const length = (await probeMedia(src, 'audio')).duration || (await peaksOf(src))?.duration || 0
      if (!length) throw new Error('в файле нет звука, который можно прочитать')
      const num = (v: unknown): number | undefined => (v != null ? Number(v) : undefined)
      bus.dispatch({
        type: 'audio.add',
        payload: {
          src,
          length,
          name: p.name != null ? String(p.name) : undefined,
          t: num(p.t),
          volume: num(p.volume),
          fadeIn: num(p.fadeIn),
          fadeOut: num(p.fadeOut)
        }
      })
      return { id: bus.getDocument().layers[0].id, length }
    }

    case 'library': {
      const all = await loadLibrary(true)
      if (!all) throw new Error(`папки библиотеки нет: ${await libraryRoot()}`)
      const own = p.group != null ? all.filter((f) => f.group.toLowerCase() === String(p.group).toLowerCase()) : all
      const found = searchLibrary(own, String(p.query ?? ''))
      return {
        root: await libraryRoot(),
        groups: [...new Set(all.map((f) => f.group))],
        total: found.length,
        files: found.slice(0, 150).map(({ name, group, kind }) => ({ name, group, kind }))
      }
    }
    case 'addFromLibrary': {
      const file = await findInLibrary(String(p.name))
      if (!file) throw new Error(`в библиотеке нет «${String(p.name)}»`)
      if (p.marks === true) {
        const ids = await addOnMarks(file, p.volume != null ? Number(p.volume) : undefined)
        return { id: ids.join(', '), name: file.name, inPoint: ids.length, outPoint: 0, marks: ids.length }
      }
      if (p.cuts === true) {
        const ids = await addOnCuts(file, p.volume != null ? Number(p.volume) : undefined)
        return { id: ids.join(', '), name: file.name, inPoint: ids.length, outPoint: 0, cuts: ids.length }
      }
      const t = p.t != null ? Number(p.t) : undefined
      const id = await addFromLibrary(file, t, p.volume != null ? Number(p.volume) : undefined)
      const l = layerOf(id)
      return { id, name: file.name, inPoint: l.inPoint, outPoint: l.outPoint }
    }

    case 'detachAudio': {
      if (layerOf(p.id).kind !== 'video') throw new Error('звук отделяется только от видео')
      bus.dispatch({ type: 'audio.detach', payload: { id: String(p.id) } })
      return { id: bus.getDocument().layers[0].id }
    }

    case 'moveLayer':
    case 'cutLayer': {
      if (layerOf(p.id).trackClip)
        throw new Error('это клип монтажа: его двигают nova_track_reorder и nova_track_trim')
      const inPoint = p.inPoint != null ? Number(p.inPoint) : undefined
      const outPoint = p.outPoint != null ? Number(p.outPoint) : undefined
      if (method === 'cutLayer') bus.dispatch({ type: 'layer.cut', payload: { id: String(p.id), inPoint, outPoint } })
      else if (inPoint !== undefined) bus.dispatch({ type: 'layer.move', payload: { id: String(p.id), inPoint } })
      const l = layerOf(p.id)
      return { inPoint: l.inPoint ?? 0, outPoint: l.outPoint ?? bus.getDocument().duration }
    }

    case 'addScene':
      bus.dispatch({ type: 'scene.add', payload: { name: p.name != null ? String(p.name) : undefined } })
      return { ok: true, activeSceneId: bus.getDocument().activeSceneId }

    case 'buildScene': {
      const had = new Set(bus.getDocument().scenes?.map((s) => s.id))
      const build = await readScene(p, bus.getDocument())
      const before = bus.getDocument()
      bus.dispatch({ type: 'scene.build', payload: build })
      const doc = bus.getDocument()
      if (doc === before) throw new Error('сцена не собрана: слои привязаны друг к другу по кругу')
      const id = build.id ?? doc.scenes?.find((s) => !had.has(s.id) && s.id !== doc.activeSceneId)?.id ?? doc.scenes?.at(-1)?.id
      if (p.open === true && id) bus.dispatch({ type: 'scene.switch', payload: { id } })
      const s = asOpen(bus.getDocument(), id)
      return { id, duration: s.duration, layers: s.layers.map((l, i) => ({ id: l.id, ref: build.layers[i]?.ref, name: l.name })) }
    }

    case 'frames': {
      const doc = asOpen(bus.getDocument(), p.sceneId != null ? String(p.sceneId) : undefined)
      const asked = Array.isArray(p.times) ? p.times.map(Number).filter(Number.isFinite) : []
      const times = asked.length ? asked : [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => +(doc.duration * k).toFixed(2))
      return { image: await contactSheet(doc, times.slice(0, 24), p.width != null ? Number(p.width) : undefined), times }
    }

    case 'setParent': {
      layerOf(p.id)
      const parent = p.parent ? layerOf(p.parent).id : null
      bus.dispatch({ type: 'layer.parent', payload: { id: String(p.id), parent } })
      if ((layerOf(p.id).parent ?? null) !== parent) throw new Error('так слои поедут друг за другом по кругу')
      return { ok: true }
    }

    case 'setMotion': {
      const l = layerOf(p.id)
      const patch: Partial<Layer> = {}
      if (p.motionBlur != null) patch.motionBlur = p.motionBlur === true || undefined
      if (p.pinned != null) patch.pinned = p.pinned === true || undefined
      if (p.folded != null) patch.folded = p.folded === true || undefined
      if (p.dof != null) patch.dof = Math.max(0, Math.min(1, Number(p.dof))) || undefined
      if (p.shake != null || p.turn != null)
        patch.wiggle = { speed: Number(p.speed ?? l.wiggle?.speed ?? 1), move: Number(p.shake ?? l.wiggle?.move ?? 0), turn: Number(p.turn ?? l.wiggle?.turn ?? 0) }
      bus.beginTransaction()
      if (Object.keys(patch).length) bus.apply({ type: 'layer.motion', payload: { id: l.id, ...patch } })
      const space = Object.fromEntries((['z', 'rotX', 'rotY'] as const).filter((k) => p[k] != null).map((k) => [k, Number(p[k])]))
      if (Object.keys(space).length) bus.apply({ type: 'layer.effect', payload: { id: l.id, ...space } })
      bus.endTransaction()
      return { ok: true }
    }

    case 'switchScene':
      bus.dispatch({ type: 'scene.switch', payload: { id: String(p.id) } })
      return { ok: true }

    case 'renameScene':
      bus.dispatch({ type: 'scene.rename', payload: { id: String(p.id), name: String(p.name) } })
      return { ok: true }

    case 'removeScene':
      bus.dispatch({ type: 'scene.remove', payload: { id: String(p.id) } })
      return { ok: true }

    case 'resizeDocument':
      bus.dispatch({
        type: 'doc.resize',
        payload: { width: p.width as number | undefined, height: p.height as number | undefined }
      })
      return { ok: true }

    case 'rename':
      bus.dispatch({ type: 'layer.rename', payload: { id: String(p.id), name: String(p.name) } })
      return { ok: true }

    case 'setVisible':
      bus.dispatch({ type: 'layer.visible', payload: { id: String(p.id), visible: p.visible !== false } })
      return { ok: true }

    case 'setBlend':
      bus.dispatch({
        type: 'layer.blend',
        payload: { id: String(p.id), blend: (p.blend as BlendMode) ?? 'normal' }
      })
      return { ok: true }

    case 'setTiming':
      bus.dispatch({ type: 'layer.timing', payload: p as { id: string } })
      return { ok: true }

    case 'setMask': {
      const enabled = p.enabled !== false && (p.shape != null || p.inset != null || p.feather != null)
      bus.dispatch({
        type: 'layer.mask',
        payload: {
          id: String(p.id),
          mask: enabled
            ? {
                shape: (p.shape as 'rect' | 'ellipse') ?? 'ellipse',
                inset: Math.max(0, Math.min(0.49, Number(p.inset ?? 0.1))),
                feather: p.feather != null ? Math.max(0, Number(p.feather)) : undefined
              }
            : undefined
        }
      })
      return { ok: true }
    }

    case 'setMatte':
      bus.dispatch({ type: 'layer.matte', payload: { id: String(p.id), clipBelow: p.clipBelow !== false, matte: typeof p.mode === 'string' ? (p.mode as MatteMode) : undefined } })
      return { ok: true }

    case 'bundle': {
      const d = bus.getDocument()
      if (typeof p.unbundle === 'string') {
        if (d.layers.find((l) => l.id === p.unbundle)?.kind !== 'null') throw new Error(`${p.unbundle} — не связка`)
        bus.dispatch({ type: 'layer.unbundle', payload: { id: p.unbundle } })
        return { ok: true }
      }
      const ids = Array.isArray(p.ids) ? p.ids.map(String) : []
      const miss = ids.filter((id) => !d.layers.some((l) => l.id === id))
      if (miss.length) throw new Error(`нет слоёв ${miss.join(', ')} — id бери из nova_get_document`)
      bus.dispatch({ type: 'layer.bundle', payload: { ids, name: typeof p.name === 'string' ? p.name : undefined } })
      const after = bus.getDocument()
      const host = after.layers.find((l) => !d.layers.some((o) => o.id === l.id))
      if (!host) throw new Error('связать можно минимум два слоя поверх видео — не клипы монтажа и не звук')
      return { id: host.id, count: after.layers.filter((l) => l.parent === host.id).length }
    }

    case 'marks': {
      const color = typeof p.color === 'string' ? (p.color as MarkColor) : undefined
      const label = typeof p.label === 'string' ? p.label : undefined
      const t = typeof p.t === 'number' ? p.t : undefined
      const known = (): void => {
        if (!bus.getDocument().marks?.some((m) => m.id === p.id)) throw new Error(`метки ${String(p.id)} нет — список в nova_get_document → marks`)
      }
      if (p.action === 'add') {
        if (t === undefined) throw new Error('нужно время метки t, сек')
        bus.dispatch({ type: 'mark.add', payload: { t, label, color } })
      } else if (p.action === 'edit') {
        known()
        bus.dispatch({ type: 'mark.edit', payload: { id: String(p.id), t, label, color } })
      } else if (p.action === 'remove') {
        known()
        bus.dispatch({ type: 'mark.remove', payload: { id: String(p.id) } })
      } else if (p.action === 'clear') bus.dispatch({ type: 'mark.clear', payload: {} })
      else throw new Error('action: add | edit | remove | clear')
      return { marks: bus.getDocument().marks ?? [] }
    }

    case 'applyPreset':
      bus.dispatch({ type: 'layer.preset', payload: { id: String(p.id), preset: String(p.preset) } })
      return { ok: true }

    case 'setCurves': {
      if (p.reset) {
        bus.dispatch({ type: 'layer.curves', payload: { id: String(p.id), curves: undefined } })
        return { ok: true }
      }
      const ch = String(p.channel ?? 'rgb')
      if (ch !== 'rgb' && ch !== 'r' && ch !== 'g' && ch !== 'b') throw new Error('channel: rgb|r|g|b')
      const raw = Array.isArray(p.points) ? (p.points as unknown[]) : []
      const pts = raw
        .map((a) => (Array.isArray(a) ? [Number(a[0]), Number(a[1])] as [number, number] : null))
        .filter((a): a is [number, number] => !!a && Number.isFinite(a[0]) && Number.isFinite(a[1]))
        .map((a) => [Math.max(0, Math.min(255, a[0])), Math.max(0, Math.min(255, a[1]))] as [number, number])
      if (pts.length < 2) throw new Error('points: нужно минимум 2 точки [[вход,выход],...] 0..255')
      const cur = bus.getDocument().layers.find((l) => l.id === String(p.id))
      const next = { ...(cur?.curves ?? {}), [ch]: pts }
      bus.dispatch({ type: 'layer.curves', payload: { id: String(p.id), curves: next } })
      return { ok: true }
    }

    case 'trackAdd': {
      const clip = p as Partial<Layer> & { kind: Layer['kind']; length?: number }
      if (clip.src && (clip.kind === 'video' || clip.kind === 'image')) {
        // как в UI: клип вписан в кадр, длина видео — по исходнику
        const info = await probeMedia(clip.src, clip.kind)
        clip.scale ??= fitScale(bus.getDocument(), info)
        if (info.duration) clip.length = Math.min(clip.length ?? info.duration, info.duration)
      }
      bus.dispatch({ type: 'track.add', payload: clip })
      return { id: lastClipId() }
    }

    case 'trackRemove':
      bus.dispatch({ type: 'track.remove', payload: { id: String(p.id) } })
      return { ok: true }

    case 'trackReorder':
      bus.dispatch({
        type: 'track.reorder',
        payload: { id: String(p.id), dir: p.dir === 'left' ? 'left' : 'right' }
      })
      return { ok: true }

    case 'trackTrim':
      bus.dispatch({
        type: 'track.trim',
        payload: {
          id: String(p.id),
          startDelta: p.startDelta != null ? Number(p.startDelta) : 0,
          endDelta: p.endDelta != null ? Number(p.endDelta) : 0
        }
      })
      return { ok: true }

    case 'trackTransition': {
      if (p.type != null && !isTransitionType(p.type))
        throw new Error('type: ' + TRANSITIONS.map((t) => t.id).join(' | '))
      if (p.direction != null && !TRANSITION_DIRS.includes(p.direction as TransitionDir))
        throw new Error('direction: ' + TRANSITION_DIRS.join(' | '))
      if (p.all !== true && p.id == null) throw new Error('нужен id клипа или all=true')
      bus.dispatch({
        type: 'track.transition',
        payload: {
          id: p.id != null ? String(p.id) : undefined,
          all: p.all === true,
          duration: p.duration != null ? Math.max(0, Number(p.duration) || 0) : undefined,
          kind: isTransitionType(p.type) ? p.type : undefined,
          dir: p.direction as TransitionDir | undefined
        }
      })
      // отдаём фактические длины: их ограничивают длины соседних клипов
      const joints = bus.getDocument().layers.filter((l) => l.trackClip && (p.all === true || l.id === String(p.id)))
      return { ok: true, joints: joints.map((l) => ({ id: l.id, duration: l.fadeIn ?? 0, transition: l.transition })) }
    }

    case 'autoCaptions': {
      const list = await speechSources(bus.getDocument())
      if (!list.length) throw new Error('в ролике нет слышимого звука')
      const source = p.source != null ? String(p.source) : list[0].id
      if (source !== 'all' && !list.some((s) => s.id === source))
        throw new Error(`нет источника ${source}; есть: ${list.map((s) => s.id).join(', ')}`)
      const id = p.id != null ? layerOf(p.id).id : undefined
      const cues = await recognizeSpeech(source, p.lang != null ? String(p.lang) : 'ru')
      if (!cues?.length) throw new Error('речи не нашлось')
      bus.dispatch({ type: 'captions.set', payload: { id, cues } })
      return { id: id ?? lastLayerId(), cues: cues.map((c, i) => `${i}. [${c.from.toFixed(1)}] ${cueText(c)}`) }
    }

    case 'setCaption': {
      const l = layerOf(p.id)
      const index = Number(p.index)
      if (!l.cues?.[index]) throw new Error(`у слоя ${l.id} нет реплики ${index}`)
      bus.dispatch({ type: 'captions.cue', payload: { id: l.id, index, text: String(p.text ?? '') } })
      return { ok: true }
    }

    case 'speakers': {
      const l = layerOf(p.id)
      if (l.kind !== 'captions') throw new Error(`${l.id} — не субтитры`)
      const mark = bus.undoMark()
      try {
        if (p.off) bus.dispatch({ type: 'captions.speakers', payload: { id: l.id } })
        else if (p.speakers !== undefined) {
          if (!Array.isArray(p.speakers) || !p.speakers.length) throw new Error('speakers: список голосов, первый — основной')
          for (const s of p.speakers as Record<string, unknown>[]) {
            if (s?.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(s.color))) throw new Error(`color «${s.color}»: нужен #rrggbb`)
            if (s?.at !== undefined && !bus.getDocument().layers.some((x) => x.id === s.at)) throw new Error(`at: слоя ${s.at} нет`)
          }
          bus.dispatch({ type: 'captions.speakers', payload: { id: l.id, speakers: p.speakers as Speaker[] } })
        }
        const now = layerOf(l.id)
        const voices = Math.max(1, now.speakers?.length ?? 0)
        for (const a of (Array.isArray(p.assign) ? p.assign : []) as Record<string, unknown>[]) {
          const who = Number(a?.speaker)
          if (!Number.isInteger(who) || who < 0 || who >= voices) throw new Error(`speaker ${a?.speaker}: голоса с таким номером нет (0..${voices - 1})`)
          const cues = now.cues ?? []
          const start = now.clipStart ?? 0
          let index: number[] = []
          if (Array.isArray(a.cues)) {
            index = a.cues.map(Number)
            const bad = index.find((i) => !cues[i])
            if (bad !== undefined) throw new Error(`реплики ${bad} нет`)
          } else if (a.from !== undefined || a.to !== undefined) {
            const [from, to] = [Number(a.from ?? 0), Number(a.to ?? Infinity)]
            index = cues.map((c, i) => (start + c.from >= from - 1e-3 && start + c.from < to ? i : -1)).filter((i) => i >= 0)
          } else throw new Error('assign: укажи cues (номера реплик) или from/to (секунды ролика)')
          if (index.length) bus.dispatch({ type: 'captions.who', payload: { id: l.id, index, who } })
        }
      } finally {
        bus.squashUndo(mark, 'Кто говорит') // и при ошибке посередине — одна отмена на всё, что успело
      }
      const done = layerOf(l.id)
      const names = done.speakers?.map((s) => s.name) ?? ['основной']
      return {
        speakers: (done.speakers ?? []).map((s, i) => `${i}: ${s.name}${s.color ? ' ' + s.color : ''}${s.at ? ' над ' + s.at : s.x != null ? ` в точке ${s.x},${s.y}` : ''}`),
        cues: (done.cues ?? []).map((c, i) => `${i}. [${((done.clipStart ?? 0) + c.from).toFixed(1)}] (${names[speakerOf(done, c)] ?? names[0]}) ${cueText(c)}`)
      }
    }

    case 'styleCaptions': {
      const l = layerOf(p.id)
      if (l.kind !== 'captions') throw new Error(`${l.id} — не субтитры`)
      const style = p.style != null ? CAPTION_STYLES.find((s) => s.id === p.style) : undefined
      if (p.style != null && !style) throw new Error(`style: ${CAPTION_STYLES.map((s) => s.id).join(', ')}`)
      const fontSize = p.fontSize != null ? Number(p.fontSize) : l.fontSize ?? 48
      const look = style && {
        captionStyle: style.id,
        accent: l.accent ?? style.accent,
        strokeWidth: style.stroke ? Math.round(fontSize * 0.16) : 0
      }
      bus.dispatch({
        type: 'layer.text',
        payload: {
          id: l.id,
          fontSize,
          ...look,
          ...(p.accent != null ? { accent: String(p.accent) } : {}),
          ...(p.color != null ? { color: String(p.color) } : {}),
          ...(p.hideSwear != null ? { hideSwear: p.hideSwear === true } : {})
        }
      })
      return { ok: true }
    }

    case 'setSpeed': {
      const l = layerOf(p.id)
      if (l.kind !== 'video' && l.kind !== 'audio' && l.kind !== 'scene')
        throw new Error('скорость есть только у видео, звука и вложенных сцен')
      if (!(Number(p.speed) > 0)) throw new Error('speed — число больше нуля')
      bus.dispatch({ type: 'clip.speed', payload: { id: l.id, speed: Number(p.speed) } })
      const now = layerOf(p.id)
      return { speed: now.speed ?? 1, inPoint: now.inPoint, outPoint: now.outPoint }
    }

    case 'reverse':
      await setReversed(layerOf(p.id).id, p.on !== false)
      return { ok: true }

    case 'autocolor':
      if (p.all === true) return { all: await autoColorAll(typeof p.strength === 'number' ? p.strength : 1) }
      return { curves: await autoColor(layerOf(p.id).id, typeof p.strength === 'number' ? p.strength : 1, typeof p.t === 'number' ? p.t : undefined) }

    case 'voicefx': {
      const l = layerOf(p.id)
      const fx = p.fx === 'off' || !p.fx ? undefined : (p.fx as VoiceFx)
      if (fx && !VOICE_FX.some((f) => f.id === fx)) throw new Error('эффекты: ' + VOICE_FX.map((f) => f.id).join(', ') + ' или off')
      if (l.kind !== 'video' && l.kind !== 'audio') throw new Error('эффект голоса — для клипа со звуком')
      bus.apply({ type: 'layer.voicefx', payload: { id: l.id, voiceFx: fx } })
      return fx ?? 'off'
    }

    case 'quickShort':
      return await quickShort(layerOf(p.id).id)

    case 'punch':
      return await punchOnMarks(layerOf(p.id).id, typeof p.strength === 'number' ? p.strength : undefined, Array.isArray(p.at) ? (p.at as number[]) : undefined)

    case 'reframe':
      return await autoReframe(layerOf(p.id).id)

    case 'emoji': {
      const n = (k: string): number | undefined => (typeof p[k] === 'number' && Number.isFinite(p[k]) ? (p[k] as number) : undefined)
      if (typeof p.emoji !== 'string' || !p.emoji.trim()) throw new Error('emoji — сам смайл, например 😂')
      return addEmoji(p.emoji, { t: n('t'), x: n('x'), y: n('y'), size: n('size'), length: n('length') })
    }

    case 'textCut': {
      if (p.action === 'cut') {
        if (!Array.isArray(p.words)) throw new Error('words — список номеров слов')
        return cutWords((p.words as unknown[]).map(Number))
      }
      const words = await transcribe(typeof p.lang === 'string' ? p.lang : 'ru')
      if (!words) throw new Error('распознавание отменено')
      return { words }
    }

    case 'lut': {
      let lut: Layer['lut']
      if (p.off !== true) {
        if (typeof p.path === 'string') {
          if (!window.novaFiles) throw new Error('LUT из файла — только в приложении Nova')
          const name = p.path.split(/[\\/]/).pop()!.replace(/\.cube$/i, '')
          lut = lutFromText(await window.novaFiles.read(p.path), name, typeof p.amount === 'number' ? p.amount : 1)
        } else {
          const base = p.id ? layerOf(p.id).lut : undefined
          if (!base) throw new Error('укажи path к файлу .cube')
          lut = { ...base, amount: typeof p.amount === 'number' ? Math.max(0, Math.min(1, p.amount)) : base.amount }
        }
      }
      if (p.all === true) return { clips: setLutAll(lut), name: lut?.name }
      const l = layerOf(p.id)
      if (l.kind !== 'video' && l.kind !== 'image') throw new Error(`${l.id} — LUT только у видео и фото`)
      bus.dispatch({ type: 'layer.lut', payload: { id: l.id, lut } })
      return { clips: 1, name: lut?.name }
    }

    case 'censor': {
      const doc = bus.getDocument()
      const mode = p.mode === 'blur' ? 'blur' : 'pixel'
      const amount = typeof p.amount === 'number' ? Math.max(2, Math.min(200, p.amount)) : Math.max(8, Math.round(Math.min(doc.width, doc.height) * 0.02))
      if (p.id) {
        const l = layerOf(p.id)
        if (!l.censor) throw new Error(`${l.id} — не «Скрыть»`)
        const patch: Partial<Layer> = {}
        for (const k of ['x', 'y', 'width', 'height'] as const) if (typeof p[k] === 'number') patch[k] = p[k] as number
        bus.dispatch({ type: 'layer.censor', payload: { id: l.id, ...patch, censor: { mode: typeof p.mode === 'string' ? mode : l.censor.mode, amount: typeof p.amount === 'number' ? amount : l.censor.amount } } })
        return { id: l.id }
      }
      const t = typeof p.t === 'number' ? p.t : doc.time
      const len = typeof p.length === 'number' ? p.length : Math.max(0.5, doc.duration - t)
      bus.dispatch({
        type: 'layer.add',
        payload: {
          kind: 'solid',
          color: '#000000',
          name: 'Скрыть',
          x: typeof p.x === 'number' ? p.x : doc.width / 2,
          y: typeof p.y === 'number' ? p.y : doc.height / 2,
          width: typeof p.width === 'number' ? p.width : Math.round(doc.width * 0.25),
          height: typeof p.height === 'number' ? p.height : Math.round(doc.height * 0.08),
          censor: { mode, amount },
          inPoint: t,
          outPoint: Math.min(doc.duration, t + len)
        }
      })
      return { id: bus.getDocument().layers.at(-1)!.id }
    }

    case 'flip': {
      const l = layerOf(p.id)
      const payload: { id: string; flipX?: boolean; flipY?: boolean } = { id: l.id }
      if (typeof p.x === 'boolean') payload.flipX = p.x
      if (typeof p.y === 'boolean') payload.flipY = p.y
      if (payload.flipX === undefined && payload.flipY === undefined) payload.flipX = !l.flipX
      bus.dispatch({ type: 'layer.flip', payload })
      const now = layerOf(l.id)
      return { x: !!now.flipX, y: !!now.flipY }
    }

    case 'improve': {
      const l = layerOf(p.id)
      if (p.off === true) {
        await improveClip(l.id, null)
        return { off: true }
      }
      const opts = { stab: p.stab !== false, denoise: p.denoise === true }
      await improveClip(l.id, opts)
      const now = layerOf(l.id)
      return { ...opts, from: now.improved?.from, to: now.improved?.to }
    }

    case 'chromaKey': {
      const l = layerOf(p.id)
      if (l.kind !== 'video' && l.kind !== 'image') throw new Error(`${l.id} — хромакей только у видео и фото`)
      if (p.off === true) {
        bus.dispatch({ type: 'layer.key', payload: { id: l.id, key: undefined } })
        return { off: true }
      }
      await Promise.all([loadVideos(bus.getDocument(), { ids: [l.id] }), loadImages(bus.getDocument())])
      let color = typeof p.color === 'string' ? p.color : l.key?.color
      if (!color) {
        // кадр видео приходит не сразу после загрузки: ждём до 4 с
        for (let i = 0; i < 40 && !layerSource(layerOf(l.id)); i++) await new Promise((r) => setTimeout(r, 100))
        const src = layerSource(layerOf(l.id))
        if (!src) throw new Error('кадр слоя ещё не загрузился: поставь плейхед на слой (nova_set_time) или передай color')
        color = edgeColor(src.src, src.w, src.h)
      }
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('color — в виде #00b140')
      const num = (v: unknown, d: number): number => (typeof v === 'number' ? Math.max(0, Math.min(1, v)) : d)
      const key = { color, tol: num(p.tol, l.key?.tol ?? DEFAULT_KEY.tol), soft: num(p.soft, l.key?.soft ?? DEFAULT_KEY.soft), spill: p.spill !== false }
      bus.dispatch({ type: 'layer.key', payload: { id: l.id, key } })
      return key
    }

    case 'cover':
      return await makeCover({ title: String(p.title ?? ''), accent: p.accent as string | undefined, sub: p.sub as string | undefined }, typeof p.t === 'number' ? p.t : undefined)

    case 'stash': {
      if (typeof p.save === 'string') return { saved: await savePreset(p.save, (p.ids as string[] | undefined) ?? []) }
      if (typeof p.insert === 'string') return { inserted: await insertPreset(p.insert, typeof p.t === 'number' ? p.t : undefined) }
      return { list: (await window.novaPresets?.list()) ?? [] }
    }

    case 'highlights':
      return await buildHighlights(layerOf(p.id).id, { count: p.count as number | undefined, pre: p.pre as number | undefined, post: p.post as number | undefined, lift: p.lift as number | undefined })

    case 'moments': {
      const l = layerOf(p.id)
      const o = { count: p.count as number | undefined, gap: p.gap as number | undefined, lift: p.lift as number | undefined }
      return { moments: p.marks === false ? await findMoments(l, o) : await markMoments(l.id, o) }
    }

    case 'voice': {
      const id = layerOf(p.id).id
      const out: Record<string, unknown> = {}
      if (typeof p.clean === 'boolean') {
        await setClean(id, p.clean)
        out.clean = p.clean
      }
      if (p.level === true || typeof p.level === 'number') out.level = await levelVolume(id, typeof p.level === 'number' ? p.level : undefined)
      return out
    }

    case 'freeze':
      return await freezeFrame({ id: p.id as string | undefined, t: p.t as number | undefined, length: p.length as number | undefined })

    case 'pauses': {
      const l = layerOf(p.id)
      const o = { minPause: p.minPause as number | undefined, pad: p.pad as number | undefined, threshold: p.threshold as number | undefined }
      if (p.preview === true) {
        const r = await findPauses(l, o)
        return { cuts: r.cuts, threshold: +r.threshold.toFixed(1) }
      }
      return await removePauses(l.id, o)
    }

    case 'ramp': {
      const l = layerOf(p.id)
      await setRamp(l.id, p.off === true ? null : { preset: p.preset as string | undefined, points: p.points })
      const now = bus.getDocument().layers.find((x) => x.id === l.id)
      return { ramp: now?.ramp?.preset ?? (now?.ramp ? 'своя' : null), inPoint: now?.inPoint, outPoint: now?.outPoint }
    }

    case 'cutout': {
      const l = layerOf(p.id)
      if (p.on === false) {
        bus.dispatch(l.kind === 'video' && !l.front ? { type: 'layer.subject', payload: { id: l.id, subject: null } } : { type: 'layer.front', payload: { id: l.id } })
        return { ok: true }
      }
      // look у клипа, чей персонаж уже вырезан, меняется сразу
      const look = p.look && typeof p.look === 'object' ? (p.look as SubjectLook) : undefined
      if (look?.move && !MOVES.includes(look.move)) throw new Error(`move: ${MOVES.join(', ')}`)
      // у перевёрнутого клипа другой файл: старый персонаж к нему не подходит, вырезаем снова
      if (l.subject?.file === l.src && l.subject && look && !p.points) {
        bus.dispatch({ type: 'layer.subject', payload: { id: l.id, look } })
        return { box: l.subject.box, video: l.id, lost: '0%' }
      }
      if (cutState()?.part != null) throw new Error('сейчас вырезается другой объект')
      const doc = bus.getDocument()
      const target = targetOf(doc, l, p.at == null ? doc.time : Number(p.at))
      if (!target) throw new Error('в секунду at под слоем нет видео из файла')
      if (!p.points && !p.preview && reuse(doc, target)) return { box: layerOf(target.host).subject?.box, video: target.host, lost: '0%' }
      const points = (Array.isArray(p.points) ? p.points : []).map((q) => {
        const [x, y, add] = q as number[]
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new Error('points — доли кадра записи, от 0 до 1')
        return [x, y, add === 0 ? 0 : 1] as CutPoint
      })
      const found = await pickObject(target, points)
      if (!found.box) throw new Error('человека в кадре не видно: укажи points')
      const box = found.box.map((v) => +v.toFixed(3))
      if (p.preview) return { box, video: target.host }
      const { lost } = await cutObject({ ...target, want: look }, points, box)
      return { box, video: target.host, lost: Math.round(lost * 100) + '%' }
    }

    case 'scene3d': {
      if (p.cancel) {
        cancelScene3d()
        return { text: 'Рендер остановлен, готовые кадры сохранены' }
      }
      if (p.title == null && p.person == null) {
        const s = scene3dState()
        return { text: s.progress ? stageText(s.progress) : s.error ? `Не получилось: ${s.error}` : s.ready ? `Готова, клип id=${s.ready}` : 'Ничего не считается' }
      }
      const scene = String(p.scene ?? 'city')
      const font = String(p.font ?? 'heavy') as (typeof FONTS_3D)[number]['id']
      if (!SCENES_3D.some((s) => s.id === scene)) throw new Error(`нет сцены ${scene}, есть: ${SCENES_3D.map((s) => s.id).join(', ')}`)
      if (!FONTS_3D.some((f) => f.id === font)) throw new Error(`нет шрифта ${font}, есть: ${FONTS_3D.map((f) => f.id).join(', ')}`)
      const lines = Array.isArray(p.lines) ? p.lines.map(String) : []
      const started = makeScene3d({ scene, person: p.person == null ? undefined : String(p.person), title: String(p.title ?? ''), lines, font, seconds: Number(p.seconds ?? (scene === 'city' && lines.length ? 14 : SCENES_3D.find((s) => s.id === scene)!.usual)), draft: p.final !== true, insert: p.insert === 'end' ? 'end' : 'start' })
      // рендер идёт минутами, ответа не ждём; ошибку в задании ловим сразу
      const now = await Promise.race([started, new Promise<'идёт'>((r) => setTimeout(() => r('идёт'), 300))])
      started.catch(() => undefined)
      return { text: now === 'идёт' ? 'Рендер пошёл. Состояние: nova_scene3d без title и person' : now ? `Готова, клип id=${now}` : 'Остановлено' }
    }

    case 'trackSplit': {
      const before = bus.getDocument().layers.length
      const t = p.t != null ? Number(p.t) : bus.getDocument().time
      bus.dispatch({ type: 'track.split', payload: { id: p.id != null ? String(p.id) : undefined, t } })
      if (bus.getDocument().layers.length === before)
        throw new Error('здесь нечего резать: нет клипа под временем t, слишком близко к краю или внутри перехода')
      return { ok: true }
    }

    case 'trackAddScene': {
      const sceneId = String(p.sceneId)
      if (!canNestScene(bus.getDocument(), sceneId))
        throw new Error('сцену нельзя вставить: её нет, она активна сейчас или уже содержит активную сцену')
      bus.dispatch({
        type: 'track.add',
        payload: { kind: 'scene', sceneId, length: p.length != null ? Number(p.length) : undefined }
      })
      return { id: lastClipId() }
    }

    case 'setShape':
      bus.dispatch({
        type: 'layer.shape',
        payload: {
          id: String(p.id),
          ...(p.shape != null ? { shape: p.shape as Layer['shape'] } : {}),
          ...(p.path != null ? { shape: 'path' as const, path: String(p.path) } : {}),
          ...(p.hollow != null ? { hollow: p.hollow === true || undefined } : {}),
          ...(p.strokeWidth != null ? { strokeWidth: Math.max(0, Number(p.strokeWidth)) } : {}),
          ...(p.strokeColor != null ? { strokeColor: String(p.strokeColor) } : {}),
          ...(p.radius != null ? { radius: Number(p.radius) } : {})
        }
      })
      return { ok: true }

    case 'setGradient': {
      const enabled = p.enabled !== false && (p.from != null || p.to != null)
      bus.dispatch({
        type: 'layer.gradient',
        payload: {
          id: String(p.id),
          gradient: enabled
            ? { from: String(p.from ?? '#4c8dff'), to: String(p.to ?? '#141517'), angle: Number(p.angle ?? 90) }
            : undefined
        }
      })
      return { ok: true }
    }

    case 'copyKeys': {
      const d = bus.getDocument()
      const from = d.layers.find((l) => l.id === String(p.from))
      if (!from) throw new Error(`слой ${p.from} не найден`)
      bus.dispatch({ type: 'key.paste', payload: { id: String(p.to), keys: from.keys } })
      return { ok: true }
    }

    case 'beats': {
      const l = layerOf(p.id)
      if (l.kind !== 'audio') throw new Error(`${l.id} — не звуковая полоса`)
      const every = Number(p.every ?? l.beats?.every ?? 1)
      if (![0, 1, 2, 4].includes(every)) throw new Error('every: 1, 2, 4 или 0')
      if (!every) {
        bus.dispatch({ type: 'layer.beats', payload: { id: l.id, beats: undefined } })
        return { marks: [] }
      }
      const r = await rhythmOf(l)
      if (!r) throw new Error('ритм не слышен: слишком коротко или нет ударов')
      const shift = ((Math.round(Number(p.shift ?? l.beats?.shift ?? 0)) % 4) + 4) % 4
      bus.dispatch({ type: 'layer.beats', payload: { id: l.id, beats: { every: every as 1 | 2 | 4, shift } } })
      const marks = beatTimes(layerOf(l.id), bus.getDocument().duration).map((b) => +b.t.toFixed(3))
      return { bpm: r.bpm, steady: r.steady, clear: r.clear, total: marks.length, marks: marks.slice(0, 400) }
    }

    case 'snapToBeat': {
      await loadRhythms(bus.getDocument())
      const marks = allBeats(bus.getDocument())
      if (!marks.length) throw new Error('сначала включи метки ритма у музыки (nova_beats)')
      bus.dispatch({ type: 'track.beat', payload: { marks } })
      return { cuts: getTrackClips(bus.getDocument()).slice(1).map((c) => +((c.inPoint ?? 0) + (c.fadeIn ?? 0) / 2).toFixed(3)) }
    }

    case 'air': {
      if (p.kind !== undefined && !(String(p.kind) in AIR_LOOK)) throw new Error(`kind: ${Object.keys(AIR_LOOK).join(', ')}`)
      const air: Partial<Air> = p.kind ? { kind: p.kind as Air['kind'] } : {}
      for (const k of ['amount', 'size', 'speed', 'wind'] as const) {
        if (p[k] === undefined) continue
        air[k] = Number(p[k])
        if (!Number.isFinite(air[k])) throw new Error(`${k}: число`)
      }
      const color = p.color ? String(p.color) : undefined
      if (p.id) {
        const l = layerOf(p.id)
        if (!l.air) throw new Error(`${l.id} — не слой с частицами`)
        bus.beginTransaction()
        bus.apply({ type: 'layer.air', payload: { id: l.id, air } })
        if (color) bus.apply({ type: 'layer.text', payload: { id: l.id, color } })
        bus.endTransaction()
        return { id: l.id, air: layerOf(l.id).air }
      }
      const before = new Set(bus.getDocument().layers.map((l) => l.id))
      bus.dispatch({
        type: 'air.add',
        payload: {
          air: { kind: 'snow', ...air },
          color,
          inPoint: p.inPoint === undefined ? undefined : Number(p.inPoint),
          outPoint: p.outPoint === undefined ? undefined : Number(p.outPoint)
        }
      })
      const made = bus.getDocument().layers.find((l) => !before.has(l.id))
      return { id: made?.id, air: made?.air }
    }

    case 'doodle': {
      if (p.kind !== undefined && !(String(p.kind) in DOODLE_LOOK)) throw new Error(`kind: ${Object.keys(DOODLE_LOOK).join(', ')}`)
      if (p.ink !== undefined && p.ink !== 'chalk' && p.ink !== 'marker') throw new Error('ink: chalk или marker')
      const doodle: Partial<Doodle> = {}
      if (p.kind) doodle.kind = p.kind as Doodle['kind']
      if (p.ink) doodle.ink = p.ink as Doodle['ink']
      for (const k of ['size', 'draw', 'seed'] as const) {
        if (p[k] === undefined) continue
        doodle[k] = Number(p[k])
        if (!Number.isFinite(doodle[k])) throw new Error(`${k}: число`)
      }
      const num = (k: string): number | undefined => {
        if (p[k] === undefined) return undefined
        const v = Number(p[k])
        if (!Number.isFinite(v)) throw new Error(`${k}: число`)
        return v
      }
      const color = p.color ? String(p.color) : undefined
      const place = { x: num('x'), y: num('y'), width: num('width'), height: num('height') }
      const time = { inPoint: num('inPoint'), outPoint: num('outPoint') }
      const shown = (id: string): unknown => {
        const l = layerOf(id)
        return { id: l.id, doodle: l.doodle, x: l.x, y: l.y, width: l.width, height: l.height, inPoint: l.inPoint, outPoint: l.outPoint }
      }
      if (p.id) {
        const l = layerOf(p.id)
        if (!l.doodle) throw new Error(`${l.id} — не пометка`)
        bus.beginTransaction()
        bus.apply({ type: 'layer.doodle', payload: { id: l.id, doodle, width: place.width, height: place.height } })
        if (color) bus.apply({ type: 'layer.text', payload: { id: l.id, color } })
        if (place.x !== undefined || place.y !== undefined) bus.apply({ type: 'layer.transform', payload: { id: l.id, ...(place.x !== undefined ? { x: place.x } : {}), ...(place.y !== undefined ? { y: place.y } : {}) } })
        if (time.inPoint !== undefined || time.outPoint !== undefined) bus.apply({ type: 'layer.timing', payload: { id: l.id, ...(time.inPoint !== undefined ? { inPoint: time.inPoint } : {}), ...(time.outPoint !== undefined ? { outPoint: time.outPoint } : {}) } })
        bus.endTransaction()
        return shown(l.id)
      }
      const before = new Set(bus.getDocument().layers.map((l) => l.id))
      bus.dispatch({ type: 'doodle.add', payload: { doodle: { kind: 'circle', ...doodle }, color, ...place, ...time } })
      const made = bus.getDocument().layers.find((l) => !before.has(l.id))
      return made ? shown(made.id) : null
    }

    case 'counter': {
      // бегущее число в текстовом слое или титре; без from/to — убрать
      const l = layerOf(String(p.id ?? ''))
      if (!l) throw new Error(`слоя ${p.id} нет`)
      if (l.kind !== 'text') throw new Error(`${l.id} — не текстовый слой`)
      if (p.from === undefined && p.to === undefined) {
        bus.dispatch({ type: 'layer.text', payload: { id: l.id, count: undefined } })
        return { id: l.id, count: null }
      }
      const num = (k: string, v: unknown): number => {
        const n = Number(v)
        if (!Number.isFinite(n)) throw new Error(`${k}: число`)
        return n
      }
      const count = {
        from: p.from === undefined ? (l.count?.from ?? 0) : num('from', p.from),
        to: p.to === undefined ? (l.count?.to ?? 0) : num('to', p.to),
        ...(p.duration !== undefined ? { dur: Math.max(0.05, Math.min(10, num('duration', p.duration))) } : l.count?.dur ? { dur: l.count.dur } : {}),
        ...(p.decimals !== undefined ? { dec: Math.max(0, Math.min(3, Math.round(num('decimals', p.decimals)))) } : l.count?.dec ? { dec: l.count.dec } : {})
      }
      bus.dispatch({ type: 'layer.text', payload: { id: l.id, count, ...(p.text !== undefined ? { text: String(p.text) } : {}) } })
      return { id: l.id, count, text: layerOf(l.id)?.text }
    }
    case 'title': {
      const style = p.style === undefined ? undefined : String(p.style)
      if (style !== undefined && style !== 'none' && !(style in TITLES)) throw new Error(`style: ${Object.keys(TITLES).join(', ')}, none`)
      const old = p.id ? layerOf(p.id) : undefined
      if (old && old.kind !== 'text') throw new Error(`${old.id} — не текстовый слой`)
      const text = p.text !== undefined ? String(p.text) : old?.text ?? ''
      if (!text.trim()) throw new Error('text: нужен текст титра')
      const plain = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
      let hot: number[] | undefined
      if (p.hot !== undefined) {
        const all = wordsOf(text).map(plain)
        const asked = (Array.isArray(p.hot) ? p.hot : [p.hot]).flatMap((w) => wordsOf(String(w))).map(plain)
        const miss = asked.filter((w) => !all.includes(w))
        if (miss.length) throw new Error(`hot: в тексте нет слов «${miss.join('», «')}»`)
        hot = all.flatMap((w, i) => (asked.includes(w) ? [i] : []))
      }
      for (const k of ['x', 'y', 'inPoint', 'outPoint'] as const)
        if (p[k] !== undefined && !Number.isFinite(Number(p[k]))) throw new Error(`${k}: число`)
      const doc = bus.getDocument()
      bus.beginTransaction()
      try {
        let id = old?.id
        const want = style === 'none' ? null : ((style as TitleId) ?? old?.title?.style ?? (old ? null : 'poster'))
        if (!id) {
          const from = p.inPoint === undefined ? doc.time : Number(p.inPoint)
          bus.apply({
            type: 'layer.add',
            payload: {
              kind: 'text', text, name: 'Титр', x: doc.width / 2, y: doc.height / 2,
              fontSize: Math.round(Math.min(doc.width, doc.height) * 0.09), wrap: Math.round(doc.width * 0.9), ...overlaySpan(from)
            }
          })
          id = lastLayerId() as string
        } else if (p.text !== undefined) bus.apply({ type: 'layer.text', payload: { id, text } })
        if (want || style === 'none') bus.apply({ type: 'layer.title', payload: { id, style: want, hot } })
        const colors = { ...(p.color ? { color: String(p.color) } : {}), ...(p.accent ? { accent: String(p.accent) } : {}) }
        if (Object.keys(colors).length) bus.apply({ type: 'layer.text', payload: { id, ...colors } })
        if (!old && want && p.y === undefined) bus.apply({ type: 'layer.transform', payload: { id, y: titleY(layerOf(id), doc.height) } })
        if (p.x !== undefined || p.y !== undefined)
          bus.apply({ type: 'layer.transform', payload: { id, ...(p.x !== undefined ? { x: Number(p.x) } : {}), ...(p.y !== undefined ? { y: Number(p.y) } : {}) } })
        if (p.inPoint !== undefined || p.outPoint !== undefined)
          bus.apply({ type: 'layer.timing', payload: { id, ...(p.inPoint !== undefined ? { inPoint: Number(p.inPoint) } : {}), ...(p.outPoint !== undefined ? { outPoint: Number(p.outPoint) } : {}) } })
        const l = layerOf(id)
        return { id, style: l.title?.style ?? 'none', hot: l.title ? hotWords(l).map((i) => wordsOf(l.text ?? '')[i]) : [], inPoint: l.inPoint, outPoint: l.outPoint }
      } finally {
        bus.endTransaction()
      }
    }

    case 'stage': {
      const l = layerOf(p.id)
      const kind = String(p.kind)
      if (kind !== 'none' && !(kind in STAGES)) throw new Error(`kind: ${STAGE_IDS.join(', ')}, none`)
      if (!l.title) throw new Error(`${l.id}: сцена ставится под титр со стилем, сначала nova_title`)
      if (p.shotAt !== undefined && !Number.isFinite(Number(p.shotAt))) throw new Error('shotAt: секунда таймлайна')
      const doc = bus.getDocument()
      const fresh = p.shotAt !== undefined || !l.stage?.shots?.length
      const shots = needsShots(kind as StageId) ? (fresh ? await shotsAt(doc, p.shotAt === undefined ? l.inPoint ?? 0 : Number(p.shotAt)) : undefined) : undefined
      bus.dispatch({ type: 'layer.stage', payload: { id: l.id, kind: kind === 'none' ? null : (kind as StageId), shots } })
      const now = layerOf(l.id)
      return { id: now.id, stage: now.stage?.kind ?? 'none', shots: now.stage?.shots?.length ?? 0, y: now.y }
    }

    case 'look': {
      const look: Look = {}
      for (const k of ['vignette', 'grain', 'bars'] as const) {
        if (p[k] === undefined) continue
        const v = Number(p[k])
        if (!Number.isFinite(v) || v < 0) throw new Error(`${k}: число от 0`)
        look[k] = v
      }
      if (p.progress !== undefined) {
        if (p.progress !== 'top' && p.progress !== 'bottom' && p.progress !== 'off') throw new Error('progress: top, bottom или off')
        look.progress = p.progress === 'off' ? undefined : p.progress
      }
      if (p.progressColor !== undefined) {
        if (typeof p.progressColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.progressColor)) throw new Error('progressColor: цвет #rrggbb')
        look.progressColor = p.progressColor
      }
      bus.dispatch({ type: 'doc.look', payload: look })
      return { look: bus.getDocument().look ?? null }
    }

    case 'follow': {
      const l = layerOf(p.id)
      if (p.off) {
        bus.dispatch({ type: 'layer.follow', payload: { id: l.id } })
        return { ok: true }
      }
      const doc = bus.getDocument()
      const num = (v: unknown): number | undefined => (v == null ? undefined : Number(v))
      const res = await followUnder(doc, l, {
        video: p.video ? layerOf(p.video) : undefined,
        at: num(p.at),
        from: num(p.from),
        to: num(p.to)
      })
      bus.dispatch({ type: 'layer.follow', payload: { id: l.id, follow: res.follow } })
      const path = res.follow.path
      return {
        video: res.video.id,
        frames: path.length / 3,
        from: path[0],
        to: path[path.length - 3],
        lost: Math.round(res.lost * 100) + '%',
        note: res.lost > 0.15 ? 'объект часто терялся: проверь кадры через nova_frames' : undefined
      }
    }

    case 'focus': {
      const l = layerOf(p.id)
      const mode = String(p.mode)
      if (!['blur', 'dim', 'both', 'none'].includes(mode)) throw new Error('mode: blur, dim, both, none')
      if (l.kind === 'audio' || l.trackClip) throw new Error(`${l.id} — не слой поверх картинки`)
      bus.dispatch({ type: 'layer.focus', payload: { id: l.id, focus: mode === 'none' ? undefined : (mode as FocusMode) } })
      return { ok: true }
    }

    case 'zoom': {
      const l = layerOf(p.id)
      const kind = String(p.kind)
      if (!['in', 'out', 'punch', 'none'].includes(kind)) throw new Error('kind: in, out, punch, none')
      if (l.kind === 'audio') throw new Error(`${l.id} — это звук, у него нет кадра`)
      bus.dispatch({ type: 'layer.zoom', payload: { id: l.id, kind: kind as ZoomKind, t: p.t === undefined ? undefined : Number(p.t) } })
      return { ok: true }
    }
    case 'spot': {
      const l = layerOf(p.id)
      if (!['video', 'image', 'scene'].includes(l.kind)) throw new Error(`${l.id} — не видео, не фото и не сцена`)
      const num = (k: string): number | undefined => {
        if (p[k] === undefined) return undefined
        const v = Number(p[k])
        if (!Number.isFinite(v)) throw new Error(`${k}: число`)
        return v
      }
      const [x, y, w, h] = [num('x'), num('y'), num('width'), num('height')]
      if (x === undefined || y === undefined) throw new Error('x и y — место в пикселях кадра, куда подъехать')
      if ((w === undefined) !== (h === undefined)) throw new Error('width и height — размер места, нужны оба')
      await Promise.all([loadVideos(bus.getDocument()), loadImages(bus.getDocument())]) // без размера записи камера заехала бы за её край
      const doc = bus.getDocument()
      if (x < 0 || y < 0 || x > doc.width || y > doc.height) throw new Error(`место вне кадра ${doc.width}×${doc.height}`)
      const before = new Set(doc.layers.map((o) => o.id))
      bus.dispatch({
        type: 'layer.spot',
        payload: { id: l.id, x, y, k: num('zoom'), t: num('t'), sec: num('sec'), hold: num('hold'), back: p.back !== false, light: p.light === true, color: p.color ? String(p.color) : undefined, box: w !== undefined && h !== undefined ? { w: Math.max(8, w), h: Math.max(8, h) } : undefined }
      })
      const now = bus.getDocument().layers
      return { id: l.id, scale: now.find((o) => o.id === l.id)?.keys?.scale, light: now.find((o) => !before.has(o.id))?.id }
    }
    case 'chapters':
      return chaptersOf(bus.getDocument())
    case 'fit': {
      const l = layerOf(p.id)
      if (!['video', 'image', 'scene'].includes(l.kind)) throw new Error(`${l.id} — не видео, не фото и не сцена`)
      const mode = String(p.mode)
      const corner = ['tl', 'tr', 'bl', 'br'].includes(mode)
      const half = ['top', 'bottom', 'left', 'right'].includes(mode)
      if (!corner && !half && !['contain', 'cover', 'blur', 'card'].includes(mode)) throw new Error('mode: contain, cover, blur, card, tl, tr, bl, br, top, bottom, left, right')
      if ((mode === 'card' || corner) && l.trackClip) throw new Error(`${l.id} — клип монтажа: карточке нужен слой поверх дорожки`)
      await Promise.all([loadVideos(bus.getDocument()), loadImages(bus.getDocument())]) // клип мог только что появиться
      const fit = corner
        ? computeCorner(bus.getDocument(), l.id, mode as Corner)
        : half
          ? computeHalf(bus.getDocument(), l.id, mode as Half)
          : computeFit(bus.getDocument(), l.id, mode as FitMode)
      if (!fit) throw new Error('файл не открылся, размер картинки неизвестен')
      bus.dispatch({ type: 'layer.fit', payload: { id: l.id, ...fit } })
      return { ok: true }
    }

    case 'crop': {
      const l = layerOf(p.id)
      if (!['video', 'image', 'scene'].includes(l.kind)) throw new Error(`${l.id} — обрезать можно видео, фото или сцену`)
      const was = l.crop ?? { l: 0, t: 0, r: 0, b: 0 }
      const side = (k: 'l' | 't' | 'r' | 'b'): number => {
        if (p[k] === undefined) return was[k]
        const v = Number(p[k])
        if (!Number.isFinite(v) || v < 0 || v > 0.45) throw new Error(`${k}: доля от 0 до 0,45`)
        return v
      }
      const crop = p.off ? undefined : cleanCrop({ l: side('l'), t: side('t'), r: side('r'), b: side('b') })
      bus.dispatch({ type: 'layer.crop', payload: { id: l.id, crop } })
      return layerOf(l.id).crop ?? null
    }

    case 'align': {
      const pos = computeAlign(
        bus.getDocument(),
        String(p.id),
        p.h as 'left' | 'center' | 'right' | undefined,
        p.v as 'top' | 'middle' | 'bottom' | undefined
      )
      if (pos.x != null || pos.y != null)
        bus.dispatch({ type: 'layer.transform', payload: { id: String(p.id), ...pos } })
      return { ok: true }
    }

    case 'alignMany': {
      const ops = ['left', 'center', 'right', 'top', 'middle', 'bottom', 'spread-x', 'spread-y']
      if (!ops.includes(String(p.op))) throw new Error('op: ' + ops.join(', '))
      const ids = (p.ids as unknown[]).map(String)
      const doc0 = bus.getDocument()
      const miss = ids.find((id) => !doc0.layers.some((l) => l.id === id))
      if (miss) throw new Error(`нет слоя ${miss}`)
      if (ids.length < 2) throw new Error('нужно два слоя и больше')
      if (String(p.op).startsWith('spread') && ids.length < 3) throw new Error('раздать поровну можно от трёх слоёв')
      const moves = computeAlignMany(doc0, ids, p.op as AlignManyOp)
      bus.beginTransaction()
      for (const m of moves) {
        const raw = doc0.layers.find((l) => l.id === m.id)!
        for (const prop of ['x', 'y'] as const) {
          const v = m[prop]
          if (v == null) continue
          if (raw.keys?.[prop]?.length) bus.apply({ type: 'key.set', payload: { id: raw.id, prop, t: doc0.time, v } })
          else bus.apply({ type: 'layer.transform', payload: { id: raw.id, [prop]: v } as never })
        }
      }
      bus.endTransaction()
      return { moved: moves.length }
    }

    case 'remove':
      bus.dispatch({ type: 'layer.remove', payload: { id: String(p.id) } })
      return { ok: true }

    case 'reorder':
      bus.dispatch({
        type: 'layer.reorder',
        payload: { id: String(p.id), dir: (p.dir as 'up' | 'down') ?? 'up' }
      })
      return { ok: true }

    case 'undo':
      bus.undo()
      return { ok: true }

    case 'redo':
      bus.redo()
      return { ok: true }

    case 'history': {
      if (p.steps !== undefined) {
        const n = Number(p.steps)
        if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 500) throw new Error('steps: целое число, не 0: больше нуля — назад, меньше — вперёд')
        const done = bus.jump(n)
        if (!done) throw new Error(n > 0 ? 'отменять нечего' : 'возвращать нечего')
      }
      return bus.history(Number(p.limit) > 0 ? Math.min(200, Number(p.limit)) : 30)
    }

    // --- Motion ---
    case 'setTime':
      bus.apply({ type: 'time.set', payload: { t: Number(p.t) } })
      return { ok: true }

    case 'setDuration':
      bus.dispatch({ type: 'doc.duration', payload: { duration: Number(p.duration) } })
      return { ok: true }

    case 'setKeyframe':
      bus.dispatch({
        type: 'key.set',
        payload: { id: String(p.id), prop: p.prop as AnimProp, t: Number(p.t), v: Number(p.v) }
      })
      return { ok: true }

    case 'moveKeyframe':
      bus.dispatch({
        type: 'key.move',
        payload: { id: String(p.id), prop: p.prop as AnimProp, t: Number(p.t), to: Number(p.to) }
      })
      return { ok: true }

    case 'removeKeyframe':
      bus.dispatch({
        type: 'key.remove',
        payload: { id: String(p.id), prop: p.prop as AnimProp, t: Number(p.t) }
      })
      return { ok: true }

    case 'clearKeyframes':
      bus.dispatch({ type: 'key.clear', payload: { id: String(p.id), prop: p.prop as AnimProp } })
      return { ok: true }

    case 'setEasing': {
      const m = String(p.ease ?? 'linear')
      const ease = m === 'in' || m === 'out' || m === 'inout' ? m : undefined
      bus.dispatch({ type: 'key.ease', payload: { id: String(p.id), prop: p.prop as AnimProp, ease } })
      return { ok: true }
    }

    case 'setBezier': {
      const arr = Array.isArray(p.bezier) ? (p.bezier as unknown[]).map(Number) : null
      const bezier =
        arr && arr.length === 4 && arr.every((n) => Number.isFinite(n))
          ? ([arr[0], arr[1], arr[2], arr[3]] as [number, number, number, number])
          : undefined
      bus.dispatch({ type: 'key.bezier', payload: { id: String(p.id), prop: p.prop as AnimProp, bezier } })
      return { ok: true }
    }

    case 'saveProject':
      await saveSession(String(p.path))
      return { ok: true }

    case 'collectProject':
      return await collect(String(p.path))

    case 'replace': {
      const l = layerOf(p.id)
      if (!['video', 'image', 'audio'].includes(l.kind)) throw new Error(`${l.id} — заменить можно только видео, фото или звук`)
      if (typeof p.src !== 'string' || !p.src) throw new Error('нужен path — файл, которым заменить')
      await replaceSource(l.id, p.src, typeof p.name === 'string' ? p.name : undefined, p.fromStart === true)
      const n = bus.getDocument().layers.find((x) => x.id === l.id)!
      return { id: n.id, name: n.name, trim: n.trim, inPoint: n.inPoint, outPoint: n.outPoint, vduration: n.vduration, scale: n.scale }
    }
    case 'relinkMedia':
      relinkTo(String(p.from), String(p.to))
      return { ok: true }

    case 'loadProject':
      await openPath(String(p.path))
      return { ok: true }

    case 'exportPng':
      return { dataUrl: await exportPngDataUrl() }

    default:
      throw new Error(`unknown method: ${method}`)
  }
}

let installed = false

export function installMcpBridge(): void {
  if (installed) return
  const bridge = (window as unknown as { novaBridge?: NovaBridge }).novaBridge
  if (!bridge) return // нет preload (обычный браузер) — мост не нужен
  installed = true
  bridge.onInvoke((msg: Invoke) => {
    handle(msg.method, msg.params || {})
      .then((result) => bridge.sendResult({ id: msg.id, ok: true, result }))
      .catch((err: unknown) =>
        bridge.sendResult({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) })
      )
  })
  // eslint-disable-next-line no-console
  console.log('[Nova] MCP-мост подключён')
}

// тип моста, который preload кладёт в window
interface NovaBridge {
  onInvoke(cb: (msg: Invoke) => void): void
  sendResult(res: { id: number; ok: boolean; result?: unknown; error?: string }): void
}
