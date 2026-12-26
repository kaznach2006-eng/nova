// Сохранение/загрузка проекта Nova как JSON (.nova).
// Видео, фото и музыка с диска — ссылками на файлы (layer.src = nova-media://…, см. shared/media.ts),
// вставленные картинки — внутри как data-URL.
// Зовётся и из UI (кнопки «Сохранить/Открыть»), и из MCP (nova_save_project/nova_load_project).
import { cleanLook } from './look'
import { NovaDocument, Layer, type Mark } from './document'

const MAGIC = 'nova-project'
const VERSION = 1

interface ProjectFile {
  magic: string
  version: number
  doc: NovaDocument
}

// Слой без рантайм-кэшей (_img/_video) — именно это уходит в файл.
function cleanLayer(l: Layer): Layer {
  const { _img, _video, ...rest } = l
  void _img
  void _video
  return rest
}

// Метки из файла: только с числом времени, по порядку
function cleanMarks(v: unknown): Mark[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v
    .filter((m): m is Mark => !!m && typeof m.id === 'string' && Number.isFinite(m.t))
    .map((m) => ({ id: m.id, t: m.t, label: typeof m.label === 'string' && m.label ? m.label : undefined, color: m.color }))
    .sort((a, b) => a.t - b.t)
  return out.length ? out : undefined
}

export function serializeProject(doc: NovaDocument): string {
  // Перед сохранением синхронизируем активную сцену (её живое содержимое — на верхнем уровне).
  let scenes = doc.scenes
  if (scenes && doc.activeSceneId) {
    scenes = scenes.map((s) =>
      s.id === doc.activeSceneId
        ? { ...s, layers: doc.layers, duration: doc.duration, time: doc.time, marks: doc.marks }
        : s
    )
  }
  const { pid, ...rest } = doc
  void pid
  const cleanScenes = scenes?.map((s) => ({ ...s, layers: s.layers.map(cleanLayer) }))
  const file: ProjectFile = {
    magic: MAGIC,
    version: VERSION,
    doc: { ...rest, layers: doc.layers.map(cleanLayer), scenes: cleanScenes }
  }
  return JSON.stringify(file)
}

export function deserializeProject(text: string): NovaDocument {
  const file = JSON.parse(text) as Partial<ProjectFile>
  if (file.magic !== MAGIC || !file.doc) throw new Error('Не похоже на файл проекта Nova (.nova)')
  const d = file.doc
  return {
    width: d.width || 1280,
    height: d.height || 720,
    layers: Array.isArray(d.layers) ? d.layers.map(cleanLayer) : [],
    time: d.time ?? 0,
    duration: d.duration ?? 5,
    scenes: Array.isArray(d.scenes)
      ? d.scenes.map((s) => ({ ...s, layers: Array.isArray(s.layers) ? s.layers.map(cleanLayer) : [], marks: cleanMarks(s.marks) }))
      : undefined,
    activeSceneId: d.activeSceneId,
    marks: cleanMarks(d.marks),
    look: d.look && cleanLook(d.look)
  }
}
