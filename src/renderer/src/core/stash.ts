// «Мои заготовки» (stash): сохранить набор слоёв и вставить его в место плейхеда в любом проекте
import { bus } from './appBus'
import type { Layer } from './document'

interface PresetFile {
  nova: 'preset'
  version: 1
  width: number // размер кадра, в котором делали: в другом размере слои масштабируются
  height: number
  layers: Layer[]
}

const clean = (l: Layer): Layer => Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith('_'))) as unknown as Layer

// Слои заготовки: как при Ctrl+C — без клипов монтажа и служебных полей; дети связки едут вместе с ней
export function presetLayers(ids: string[]): Layer[] {
  const doc = bus.getDocument()
  const want = new Set<string>()
  const add = (id: string): void => {
    if (want.has(id)) return
    want.add(id)
    for (const l of doc.layers) if (l.parent === id) add(l.id)
  }
  ids.forEach(add)
  return doc.layers.filter((l) => want.has(l.id) && !l.trackClip).map(clean)
}

export async function savePreset(name: string, ids: string[]): Promise<{ name: string; count: number }> {
  const layers = presetLayers(ids)
  if (!layers.length) throw new Error('выбери слои поверх монтажа: титры, картинки, звуки (клипы монтажа в заготовку не берутся)')
  const doc = bus.getDocument()
  const file: PresetFile = { nova: 'preset', version: 1, width: doc.width, height: doc.height, layers }
  const saved = await window.novaPresets?.save(name, JSON.stringify(file))
  if (!saved) throw new Error('заготовки работают только в приложении Nova')
  return { name: saved, count: layers.length }
}

// Вставить в место плейхеда; кадр другого размера — позиции и размеры пропорционально
export async function insertPreset(name: string, t = bus.getDocument().time): Promise<string[]> {
  const text = await window.novaPresets?.read(name).catch(() => '')
  if (!text) throw new Error(`нет заготовки «${name}»`)
  const file = JSON.parse(text) as PresetFile
  if (file.nova !== 'preset' || !Array.isArray(file.layers)) throw new Error('файл заготовки повреждён')
  const doc = bus.getDocument()
  const k = Math.min(doc.width / (file.width || doc.width), doc.height / (file.height || doc.height))
  const cx = (file.width || doc.width) / 2
  const cy = (file.height || doc.height) / 2
  const layers = file.layers
    .map((l) =>
      k === 1 || l.parent
        ? l
        : { ...l, x: doc.width / 2 + ((l.x ?? cx) - cx) * k, y: doc.height / 2 + ((l.y ?? cy) - cy) * k, scale: (l.scale ?? 1) * k }
    )
    // слой, который был виден весь ролик, вставляется на 4 с от плейхеда — иначе он появился бы во всём новом ролике
    .map((l) => (l.inPoint === undefined && l.outPoint === undefined ? { ...l, inPoint: 0, outPoint: 4 } : l))
  const before = new Set(doc.layers.map((l) => l.id))
  bus.dispatch({ type: 'layer.paste', payload: { layers, t } })
  return bus.getDocument().layers.filter((l) => !before.has(l.id)).map((l) => l.id)
}
