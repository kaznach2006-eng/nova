// MCP-сервер Nova внутри main-процесса Electron.
// Говорит по HTTP (JSON-RPC 2.0, минимальный MCP) на 127.0.0.1:NOVA_MCP_PORT/mcp — без внешних
// зависимостей. Каждый инструмент через IPC дёргает рендерер, где живёт Command Bus (одна правда).
// Claude Code подключается как http-MCP:  claude mcp add --transport http nova http://127.0.0.1:4849/mcp
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { stat, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { randomUUID } from 'crypto'
import { app, ipcMain, BrowserWindow } from 'electron'
import { extOf, mediaUrl, MEDIA_TYPES } from '../shared/media'

const PORT = Number(process.env.NOVA_MCP_PORT) || 4849
const PROTOCOL = '2025-06-18' // версия MCP по умолчанию

// ---------- IPC-прокси: main -> renderer (Command Bus) с ожиданием ответа ----------
let seq = 0
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
const pending = new Map<number, Pending>()

ipcMain.on('nova:result', (_e, res: { id: number; ok: boolean; result?: unknown; error?: string }) => {
  const p = pending.get(res.id)
  if (!p) return
  clearTimeout(p.timer)
  pending.delete(res.id)
  if (res.ok) p.resolve(res.result)
  else p.reject(new Error(res.error || 'ошибка рендерера'))
})

function callRenderer(getWin: () => BrowserWindow | null, method: string, params: unknown, wait = 15000): Promise<unknown> {
  const win = getWin()
  if (!win || win.isDestroyed()) return Promise.reject(new Error('Окно Nova не открыто'))
  const id = ++seq
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('таймаут ответа рендерера'))
    }, wait)
    pending.set(id, { resolve, reject, timer })
    win.webContents.send('nova:invoke', { id, method, params })
  })
}

// Памятка для любой нейросети: приходит в ответе на initialize (поле instructions) и в nova_help.
// Claude, Codex, Qwen, DeepSeek и другие видят одно и то же.
export const NOVA_GUIDE = `Ты управляешь Nova — монтажной программой пользователя (видео, титры, звук, анимация). Всё делается инструментами nova_*; пользователь видит изменения в окне сразу.
Порядок работы:
1. Начни с nova_get_document: размер кадра, длина, слои с id, монтажная дорожка. id слоёв бери оттуда, не придумывай. Если там есть marks — это метки монтажёра на шкале (куда поставить удар, титр, склейку): учитывай их.
2. Монтаж (клипы встык, склейки, переходы) — nova_track_*. Поверх монтажа — слои: титры (nova_title — готовые стили, лучше голого nova_add_text), пометки от руки (nova_doodle), снег и пыль (nova_air), картинки, звуки.
3. Время — в секундах ролика, место — в пикселях кадра (x, y — центр слоя). inPoint/outPoint — когда слой виден.
4. После заметной правки посмотри результат: nova_frames (картинка с кадрами). Не уверен — посмотри, а не гадай.
5. Ошибся — nova_undo. Одна команда = одна отмена.
6. Звуки и музыку бери из библиотеки пользователя (nova_library, nova_add_from_library), синтезированные звуки не предлагай.
7. Длинная запись: сначала nova_find_moments (громкие места — метки) и nova_frames в эти секунды, потом режь (nova_track_split, nova_remove_pauses). Тихий или шумный голос — nova_voice.
Нельзя без прямой просьбы пользователя: сохранять поверх его проекта, экспортировать, удалять его файлы. Долгие тяжёлые задачи (nova_scene3d, nova_cutout, nova_auto_captions) нагружают видеокарту минутами — сначала скажи, что займёт время.
Отвечай пользователю на его языке, коротко: что сделал и что посмотреть.`

// Кто подключён: сессия выдаётся при initialize; Nova показывает это в окне «Подключить нейросеть»
interface AiClient {
  name: string
  version: string
  since: number
  seen: number
  calls: number
}
const clients = new Map<string, AiClient>()
export function aiClients(): AiClient[] {
  const now = Date.now()
  for (const [k, c] of clients) if (now - c.seen > 6 * 3600_000) clients.delete(k)
  return [...clients.values()].sort((a, b) => b.seen - a.seen)
}
ipcMain.handle('nova:ai-info', () => ({
  url: `http://127.0.0.1:${PORT}/mcp`,
  port: PORT,
  stdio: join(app.getAppPath(), 'tools', 'mcp-stdio.cjs'),
  // в установленной Nova переходник запускает сама Nova.exe как Node — ставить Node.js не нужно
  runner: app.isPackaged ? process.execPath : null,
  tools: TOOLS.length,
  clients: aiClients()
}))

// Язык описания сцены (в синхроне с renderer/core/compose.ts)
const BUILD_HELP = `Собрать отдельную сцену целиком за один вызов: вступление, заставку, перебивку, концовку. Одна отмена убирает всё.
Слои идут снизу вверх. Поля слоя: kind (text | solid | image | video | audio | scene | camera | null), ref — имя для ссылок, parent — ref слоя, за которым ехать, from/to — секунды, keys — анимация.
keys: {"x": [[время, значение, плавность], …], …}; время — секунды сцены, плавность действует от этого ключа до следующего: linear, in, out, inout, expo, expoIn, snap, soft, back, hold или [x1,y1,x2,y2]. Анимируются x, y, scale, rotation, opacity, blur, brightness, contrast, saturate, grayscale, hue, sepia, invert, z, rotX, rotY, trimStart, trimEnd, tracking, volume.
Место: x, y — центр слоя в кадре (по умолчанию центр кадра), z — глубина (больше — дальше), rotX/rotY — наклон в перспективе, pinned — камера не двигает. Перекрывает тот слой, что стоит в списке позже, а не тот, что ближе: перечисляй от дальних к ближним.
Камера (kind camera): x, y — куда смотрит, z — наезд (плюс — вперёд), scale — приближение, rotation, rotX, rotY — облёт, dof 0..1 — глубина резкости, wiggle {move, turn, speed} — дрожание.
Текст: text, fontFamily (Sofia Sans Extra Condensed, Oswald, Unbounded, Montserrat, Manrope, Playfair Display, Cormorant, Yeseva One, Caveat, Marck Script, Tektur, JetBrains Mono, Press Start 2P, Rubik Dirt, Rubik Wet Paint), fontSize, fontWeight (число), tracking (доли кегля), color, wrap, align, textIn (letters, words, type, pop, blur) или title — готовый стиль титра, hot — номера главных слов.
Надпись по буквам: each {by: letters | words, stagger: секунды между соседними, order: left | right | center | random, keys} — каждая буква становится слоем и проживает эти ключи со своим запаздыванием; x, y и z в них — отклонение от места в строке. Собственные keys слоя двигают всю надпись.
Фигуры (solid): width, height, shape rect | ellipse | path (path — SVG path в рамке 0…width × 0…height), radius, color, gradient {from,to,angle}, hollow, strokeWidth, strokeColor; линия рисуется ключами trimEnd 0→1.
Фото, видео, звук: path — файл на диске или library — имя из библиотеки; fit contain | cover или fitWidth px; trim, speed, volume, muted. У звука hit — секунда, в которую он должен ударить (вжух сам начнётся раньше).
Ещё: mask, clipBelow (видно только внутри слоя под ним), blend, blur, shadowBlur/shadowColor/shadowY, focus, air {kind: snow | rain | dust | sparks}, motionBlur.`

// ---------- Описание инструментов MCP ----------
interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (args: Record<string, any>, call: (m: string, p: unknown, wait?: number) => Promise<any>) => Promise<string | Shown>
}
// Ответ с картинкой: Claude видит кадр, а не только текст о нём
interface Shown {
  text: string
  image: string // data-URL
}

// Файл с диска в проект попадает ссылкой, поэтому размер не важен. Ошибку отдаём сразу и по делу.
async function linkFile(path: string): Promise<string> {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error(`нет файла ${path}`)
  if (!MEDIA_TYPES[extOf(path)]) throw new Error(`формат .${extOf(path)} не поддерживается`)
  return mediaUrl(path)
}

const num = { type: 'number' }
const str = { type: 'string' }

// имена анимируемых свойств (держим в синхроне с ANIM_PROPS в renderer/core/document.ts)
const ANIM_PROP_NAMES = [
  'x',
  'y',
  'scale',
  'rotation',
  'opacity',
  'brightness',
  'contrast',
  'saturate',
  'grayscale',
  'blur',
  'hue',
  'sepia',
  'invert',
  'volume',
  'z',
  'rotX',
  'rotY',
  'trimStart',
  'trimEnd',
  'tracking'
]

// режимы наложения (в синхроне с BLEND_MODES в core/document.ts)
const BLEND_MODE_NAMES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity'
]

const TOOLS: Tool[] = [
  {
    name: 'nova_help',
    description: 'Как работать с Nova: порядок действий, что можно и чего нельзя. Вызови первым, если подключился впервые.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => NOVA_GUIDE
  },
  {
    name: 'nova_get_document',
    description: 'Вернуть текущий документ Nova: размеры и список слоёв (id, имя, тип, трансформ, эффекты). С него начинается любая работа; правила — nova_help.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, call) => JSON.stringify(await call('getDocument', {}), null, 2)
  },
  {
    name: 'nova_new_document',
    description: 'Создать новый пустой документ (очистить холст). Можно задать размеры.',
    inputSchema: { type: 'object', properties: { width: num, height: num } },
    run: async (a, call) => {
      await call('newDocument', { width: a.width, height: a.height })
      return 'Создан новый документ'
    }
  },
  {
    name: 'nova_add_image',
    description:
      'Добавить изображение с диска как новый слой. path — абсолютный путь к файлу (png/jpg/webp...). x,y — центр слоя (по умолчанию центр холста).',
    inputSchema: {
      type: 'object',
      properties: { path: str, x: num, y: num, name: str },
      required: ['path']
    },
    run: async (a, call) => {
      const src = await linkFile(a.path)
      const r = await call('addLayer', {
        kind: 'image',
        src,
        x: a.x,
        y: a.y,
        name: a.name ?? basename(a.path)
      })
      return `Добавлен слой-картинка, id=${r.id}`
    }
  },
  {
    name: 'nova_add_video',
    description:
      'Добавить видео с диска как новый слой. path — абсолютный путь к файлу (mp4/webm/mov...). x,y — центр (по умолчанию центр холста). clipStart — с какой секунды таймлайна показывать.',
    inputSchema: {
      type: 'object',
      properties: { path: str, x: num, y: num, clipStart: num, name: str },
      required: ['path']
    },
    run: async (a, call) => {
      const src = await linkFile(a.path)
      const r = await call('addLayer', {
        kind: 'video',
        src,
        x: a.x,
        y: a.y,
        clipStart: a.clipStart ?? 0,
        name: a.name ?? basename(a.path)
      })
      return `Добавлен видео-слой, id=${r.id}`
    }
  },
  {
    name: 'nova_add_text',
    description:
      'Добавить текстовый слой. text — содержимое (можно с переносами \\n); color — CSS-цвет (#rrggbb, по умолчанию белый); fontSize — кегль px (по умолчанию 48); x,y — центр; wrap — ширина строки px, длинный текст переносится по словам (по умолчанию 90% кадра, 0 — не переносить).',
    inputSchema: {
      type: 'object',
      properties: { text: str, color: str, fontSize: num, x: num, y: num, name: str, wrap: num },
      required: ['text']
    },
    run: async (a, call) => {
      const r = await call('addLayer', {
        kind: 'text',
        text: a.text,
        color: a.color ?? '#ffffff',
        fontSize: a.fontSize ?? 48,
        x: a.x,
        y: a.y,
        wrap: a.wrap,
        name: a.name ?? 'Текст'
      })
      return `Добавлен текстовый слой, id=${r.id}`
    }
  },
  {
    name: 'nova_set_text',
    description:
      'Изменить текстовый слой по id: text, color (#rrggbb), fontSize (px), fontFamily, fontWeight (normal|bold), fontStyle (normal|italic), align (left|center|right), strokeColor, strokeWidth (px), wrap (ширина строки px, 0 — не переносить). textIn — как текст появляется в начале своего времени: letters (буквы поднимаются), words (слова по очереди), type (печать), pop (прыжок), blur (из размытия), none. mark — line (черта под словами) или marker (маркер за ними), none — убрать; markColor — её цвет. Передавай только то, что меняешь.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        text: str,
        color: str,
        fontSize: num,
        fontFamily: str,
        fontWeight: { type: 'string', enum: ['normal', 'bold'] },
        fontStyle: { type: 'string', enum: ['normal', 'italic'] },
        align: { type: 'string', enum: ['left', 'center', 'right'] },
        strokeColor: str,
        strokeWidth: num,
        wrap: num,
        textIn: { type: 'string', enum: ['letters', 'words', 'type', 'pop', 'blur', 'none'] },
        mark: { type: 'string', enum: ['line', 'marker', 'none'] },
        markColor: str
      },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setText', a)
      return `Текстовый слой ${a.id} обновлён`
    }
  },
  {
    name: 'nova_title',
    description:
      'Титр в готовом стиле: пара шрифтов, выделенное слово, своё движение на входе и выходе. Для красивых надписей бери его, а не nova_add_text. Без id — добавить, с id — изменить только переданное. style: poster (узкие жирные строки во всю ширину), mag (главное слово крупным курсивом), cinema (разреженные буквы проступают), punch (слова впечатываются, главное на плашке), hand (слово от руки), echo (контуры за словом), log (место и время, печать), glitch (сбой), bars (строки на полосах, нижняя треть), brush (жирные буквы маркером со свечением влетают по одной — инфографика, подписи к рамкам nova_doodle frame, счётчики nova_counter), neon (неоновая вывеска: буквы загораются по одной и мигают; суммы, призы, цены — «250.000$», цвет свечения задаёт accent), none — снять стиль. hot — главные слова из текста (по умолчанию самое длинное). color, accent — #rrggbb; x, y — центр px; inPoint, outPoint — секунды (по умолчанию 3 с от бегунка).',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        text: str,
        style: { type: 'string', enum: ['poster', 'mag', 'cinema', 'punch', 'hand', 'echo', 'log', 'glitch', 'bars', 'brush', 'neon', 'none'] },
        hot: { type: 'array', items: str },
        color: str,
        accent: str,
        x: num,
        y: num,
        inPoint: num,
        outPoint: num
      }
    },
    run: async (a, call) => JSON.stringify(await call('title', a))
  },
  {
    name: 'nova_stage',
    description:
      'Сцена под титром: картинка на время титра становится постановкой. kind: studio (светлый фон, крупный кадр из ролика и размытые карточки в глубине), film (тёмный фон с цветными засветками плёнки и кадром в светящейся рамке), paper (тёмная мятая бумага, снимок из ролика и рамка мелом от руки), frame (видео уменьшается в карточку и продолжает идти, титр под ним), glow (картинка приглушается, слово подсвечивает её цветом accent), none — убрать. id — титр со стилем (nova_title). Кадры берутся из клипов дорожки сами; shotAt — секунда таймлайна для крупного кадра (по умолчанию начало титра). Для заставок и ключевых фраз: одна-три сцены на ролик, не под каждый титр.',
    inputSchema: {
      type: 'object',
      properties: { id: str, kind: { type: 'string', enum: ['studio', 'film', 'paper', 'frame', 'glow', 'none'] }, shotAt: num },
      required: ['id', 'kind']
    },
    run: async (a, call) => JSON.stringify(await call('stage', a))
  },
  {
    name: 'nova_add_solid',
    description: 'Добавить цветную плашку (solid) как новый слой. color — CSS-цвет (#rrggbb).',
    inputSchema: {
      type: 'object',
      properties: { color: str, width: num, height: num, x: num, y: num, name: str },
      required: ['color']
    },
    run: async (a, call) => {
      const r = await call('addLayer', {
        kind: 'solid',
        color: a.color,
        width: a.width ?? 300,
        height: a.height ?? 200,
        x: a.x,
        y: a.y,
        name: a.name
      })
      return `Добавлена плашка ${a.color}, id=${r.id}`
    }
  },
  {
    name: 'nova_transform',
    description:
      'Изменить трансформ слоя по id: x, y (центр), scale, rotation (градусы), opacity (0..1). Передавай только то, что меняешь.',
    inputSchema: {
      type: 'object',
      properties: { id: str, x: num, y: num, scale: num, rotation: num, opacity: num },
      required: ['id']
    },
    run: async (a, call) => {
      await call('transform', a)
      return `Трансформ слоя ${a.id} обновлён`
    }
  },
  {
    name: 'nova_effect',
    description:
      'Изменить эффекты слоя по id: brightness (1=норма), contrast (1), saturate (1), grayscale (0..1), blur (px), hue (градусы), sepia (0..1), invert (0..1), тень shadowBlur (px)/shadowColor/shadowX/shadowY. Передавай только нужные.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        brightness: num,
        contrast: num,
        saturate: num,
        grayscale: num,
        blur: num,
        hue: num,
        sepia: num,
        invert: num,
        shadowBlur: num,
        shadowColor: str,
        shadowX: num,
        shadowY: num
      },
      required: ['id']
    },
    run: async (a, call) => {
      await call('effect', a)
      return `Эффекты слоя ${a.id} обновлены`
    }
  },
  {
    name: 'nova_remove',
    description: 'Удалить слой по id.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      await call('remove', { id: a.id })
      return `Слой ${a.id} удалён`
    }
  },
  {
    name: 'nova_rename',
    description: 'Переименовать слой по id.',
    inputSchema: { type: 'object', properties: { id: str, name: str }, required: ['id', 'name'] },
    run: async (a, call) => {
      await call('rename', { id: a.id, name: a.name })
      return `Слой ${a.id} переименован в «${a.name}»`
    }
  },
  {
    name: 'nova_set_visible',
    description: 'Показать (visible=true) или скрыть (visible=false) слой по id.',
    inputSchema: {
      type: 'object',
      properties: { id: str, visible: { type: 'boolean' } },
      required: ['id', 'visible']
    },
    run: async (a, call) => {
      await call('setVisible', { id: a.id, visible: a.visible })
      return `Слой ${a.id} ${a.visible ? 'показан' : 'скрыт'}`
    }
  },
  {
    name: 'nova_set_blend',
    description:
      'Режим наложения слоя на нижние: normal, multiply, screen, overlay, darken, lighten, color-dodge, color-burn, hard-light, soft-light, difference, exclusion, hue, saturation, color, luminosity.',
    inputSchema: {
      type: 'object',
      properties: { id: str, blend: { type: 'string', enum: BLEND_MODE_NAMES } },
      required: ['id', 'blend']
    },
    run: async (a, call) => {
      await call('setBlend', { id: a.id, blend: a.blend })
      return `Наложение слоя ${a.id} = ${a.blend}`
    }
  },
  {
    name: 'nova_set_mask',
    description:
      'Маска слоя: показывает только фигуру shape (ellipse|rect) с обрезкой inset (доля 0..0.49 с каждого края) и растушёвкой края feather (px, 0 = резкий). enabled=false убирает маску.',
    inputSchema: {
      type: 'object',
      properties: { id: str, shape: { type: 'string', enum: ['rect', 'ellipse'] }, inset: num, feather: num, enabled: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setMask', a)
      return a.enabled === false ? `Маска слоя ${a.id} убрана` : `Маска слоя ${a.id} задана`
    }
  },
  {
    name: 'nova_set_matte',
    description:
      'Track-matte: слой с clipBelow=true показывается только внутри слоя ПОД ним в списке. mode: alpha — по форме (по умолчанию), alpha-inv — вне формы, luma — по яркости (светлое видно, тёмное нет: видео внутри букв белого титра, переход через светлую вспышку), luma-inv — по темноте. clipBelow=false выключает.',
    inputSchema: {
      type: 'object',
      properties: { id: str, clipBelow: { type: 'boolean' }, mode: { type: 'string', enum: ['alpha', 'alpha-inv', 'luma', 'luma-inv'] } },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setMatte', a)
      return a.clipBelow === false ? `Обрезка по нижнему у ${a.id} выключена` : `Слой ${a.id} виден сквозь нижний (${a.mode ?? 'alpha'})`
    }
  },
  {
    name: 'nova_bundle',
    description:
      'Связать несколько слоёв в одну связку (как группа в Photoshop/CapCut): ids — слои поверх видео (не клипы монтажа и не звук), минимум два. Появляется невидимый слой-связка в их середине, слои едут за ним; двигай, масштабируй и анимируй связку одну (nova_transform / nova_set_keyframe по её id). unbundle — id связки: развязать, слои остаются, где их видно.',
    inputSchema: {
      type: 'object',
      properties: { ids: { type: 'array', items: str }, name: str, unbundle: str }
    },
    run: async (a, call) => {
      const r = (await call('bundle', a)) as { id?: string; count?: number }
      return a.unbundle ? `Связка ${a.unbundle} развязана` : `Связка ${r.id}: ${r.count} слоя едут за ней`
    }
  },
  {
    name: 'nova_marks',
    description:
      'Метки на шкале времени активной сцены (как M в Premiere/CapCut): места ударов, реплик, будущих склеек. Монтажёр ставит их, чтобы показать, куда что поставить, — прочитай их в nova_get_document → marks. action: add (t, label?, color?) | edit (id + t/label/color) | remove (id) | clear. color: yellow (по умолчанию) | red | green | blue | violet. Слои и клипы прилипают к меткам при перетаскивании.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'edit', 'remove', 'clear'] },
        id: str,
        t: num,
        label: str,
        color: { type: 'string', enum: ['yellow', 'red', 'green', 'blue', 'violet'] }
      },
      required: ['action']
    },
    run: async (a, call) => {
      const r = (await call('marks', a)) as { marks: { id: string; t: number; label?: string }[] }
      const list = r.marks.map((m) => `${m.id} ${m.t.toFixed(2)} с${m.label ? ` «${m.label}»` : ''}`).join(', ')
      return r.marks.length ? `Метки: ${list}` : 'Меток нет'
    }
  },
  {
    name: 'nova_apply_preset',
    description:
      'Готовый образ (пресет цвето-эффектов + кривые) одним движением. preset: neutral (сброс) | cinematic (кино, тёпло-синий) | warm | cold | vintage (сепия, выцвет) | pop (ярко) | bw (ч/б контраст) | noir. Заменяет цвето-поля и кривые слоя целиком.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        preset: { type: 'string', enum: ['neutral', 'cinematic', 'warm', 'cold', 'vintage', 'pop', 'bw', 'noir'] }
      },
      required: ['id', 'preset']
    },
    run: async (a, call) => {
      await call('applyPreset', a)
      return `Образ «${a.preset}» применён к слою ${a.id}`
    }
  },
  {
    name: 'nova_set_curves',
    description:
      'Цветокор слоя — тоновая кривая. channel: rgb (мастер, по всем каналам) | r | g | b. points — контрольные точки [[вход,выход],...] в 0..255, минимум 2 (тождество: [[0,0],[255,255]]). reset=true убирает весь цветокор. Пример S-контраста: channel=rgb, points=[[0,0],[64,40],[192,215],[255,255]].',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        channel: { type: 'string', enum: ['rgb', 'r', 'g', 'b'] },
        points: { type: 'array', items: { type: 'array', items: num } },
        reset: { type: 'boolean' }
      },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setCurves', a)
      return a.reset ? `Цветокор слоя ${a.id} снят` : `Кривая ${a.channel ?? 'rgb'} слоя ${a.id} задана`
    }
  },
  {
    name: 'nova_add_audio',
    description:
      'Добавить музыку или голос с диска отдельной звуковой полосой. path — абсолютный путь (mp3/wav/ogg/m4a/flac). t — с какой секунды (по умолчанию 0). volume — 0..2 (1 — как в файле). fadeIn/fadeOut — нарастание и затихание, сек. Звук обрывается в конце ролика, затихание считается от этого места.',
    inputSchema: {
      type: 'object',
      properties: { path: str, t: num, volume: num, fadeIn: num, fadeOut: num, name: str },
      required: ['path']
    },
    run: async (a, call) => {
      const { path, ...rest } = a
      const src = await linkFile(a.path)
      const r = await call('addAudio', {
        ...rest,
        src,
        name: a.name ?? basename(path)
      })
      return `Звук добавлен, id=${r.id}, длина ${Number(r.length).toFixed(1)} с`
    }
  },
  {
    name: 'nova_beats',
    description:
      'Доли музыки: находит темп и удары звуковой полосы и показывает метки на таймлайне. every: 1 — каждая доля, 2 — через одну, 4 — начало такта, 0 — убрать метки. shift 0..3 — сдвинуть счёт, если сильная доля найдена не там. Возвращает bpm (steady: false — темп меняется; clear: false — чётких ударов нет, метки примерные) и секунды меток на ролике: ставь по ним склейки, титры и удары.',
    inputSchema: {
      type: 'object',
      properties: { id: str, every: { type: 'number', enum: [0, 1, 2, 4] }, shift: num },
      required: ['id']
    },
    run: async (a, call) => JSON.stringify(await call('beats', a))
  },
  {
    name: 'nova_snap_to_beat',
    description:
      'Сдвинуть склейки монтажной дорожки на ближайшие метки ритма (сначала nova_beats). Порядок клипов и переходы сохраняются, длины клипов немного меняются. Возвращает новые секунды склеек.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, call) => JSON.stringify(await call('snapToBeat', {}))
  },
  {
    name: 'nova_library',
    description:
      'Что лежит в библиотеке монтажёра (настоящие записи: звуковые эффекты, музыка, засветки плёнки). query — слова из имени, group — раздел (подпапка). Возвращает разделы и файлы.',
    inputSchema: { type: 'object', properties: { query: str, group: str } },
    run: async (a, call) => {
      const r = await call('library', a)
      const files = r.files as { name: string; group: string; kind: string }[]
      return `Папка: ${r.root}\nРазделы: ${(r.groups as string[]).join(', ')}\nНайдено: ${r.total}\n` + files.map((f) => `${f.group} / ${f.name} (${f.kind})`).join('\n')
    }
  },
  {
    name: 'nova_add_from_library',
    description:
      'Поставить файл библиотеки в ролик. name — имя из nova_library. t — секунда, в которую эффект должен УДАРИТЬ (по умолчанию плейхед): короткий звук сам начнётся раньше, засветка ляжет серединой на t поверх стыка в режиме «экран». Музыка (длиннее 12 с) играет с t. volume — 0..2. cuts:true — короткий звук на КАЖДУЮ склейку монтажа (вжух на стыках), удар ровно в стык, одной отменой. marks:true — так же на каждую метку шкалы (удары, «громкие моменты», толчки камерой).',
    inputSchema: { type: 'object', properties: { name: str, t: num, volume: num, cuts: { type: 'boolean' }, marks: { type: 'boolean' } }, required: ['name'] },
    run: async (a, call) => {
      const r = await call('addFromLibrary', a)
      if (r.cuts) return `«${r.name}» на ${r.cuts} склейках: ${r.id}`
      if (r.marks) return `«${r.name}» на ${r.marks} метках: ${r.id}`
      return `«${r.name}» на дорожке, id=${r.id}, ${Number(r.inPoint).toFixed(2)}–${Number(r.outPoint).toFixed(2)} с`
    }
  },
  {
    name: 'nova_detach_audio',
    description: 'Отделить звук видео id в свою звуковую полосу; у самого видео звук выключается.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => `Звук отделён, id=${(await call('detachAudio', a)).id}`
  },
  {
    name: 'nova_move_layer',
    description:
      'Сдвинуть слой id целиком по времени: начало встанет на inPoint (сек), вместе с ним едут исходник и ключи. Для титров, наклеек, звука; клипы монтажа двигает nova_track_reorder.',
    inputSchema: { type: 'object', properties: { id: str, inPoint: num }, required: ['id', 'inPoint'] },
    run: async (a, call) => {
      const r = await call('moveLayer', a)
      return `Слой ${a.id}: ${r.inPoint}–${r.outPoint} с`
    }
  },
  {
    name: 'nova_cut_layer',
    description:
      'Подрезать края слоя id: новое начало inPoint и/или конец outPoint (сек таймлайна). Содержимое не сдвигается; за пределы исходника край не уходит — фактические границы в ответе.',
    inputSchema: { type: 'object', properties: { id: str, inPoint: num, outPoint: num }, required: ['id'] },
    run: async (a, call) => {
      const r = await call('cutLayer', a)
      return `Слой ${a.id}: ${r.inPoint}–${r.outPoint} с`
    }
  },
  {
    name: 'nova_track_add_video',
    description:
      'Монтаж: добавить видео с диска как клип монтажной дорожки (встык после последнего клипа). path — абсолютный путь. length — длина клипа на дорожке, сек (по умолчанию — всё видео).',
    inputSchema: {
      type: 'object',
      properties: { path: str, length: num, name: str },
      required: ['path']
    },
    run: async (a, call) => {
      const src = await linkFile(a.path)
      const r = await call('trackAdd', {
        kind: 'video',
        src,
        length: a.length,
        name: a.name ?? basename(a.path)
      })
      return `Клип-видео добавлен на дорожку, id=${r.id}`
    }
  },
  {
    name: 'nova_track_add_image',
    description:
      'Монтаж: добавить изображение с диска как клип монтажной дорожки (встык). path — абсолютный путь. length — длина клипа, сек (по умолчанию 3).',
    inputSchema: {
      type: 'object',
      properties: { path: str, length: num, name: str },
      required: ['path']
    },
    run: async (a, call) => {
      const src = await linkFile(a.path)
      const r = await call('trackAdd', { kind: 'image', src, length: a.length ?? 3, name: a.name ?? basename(a.path) })
      return `Клип-изображение добавлено на дорожку, id=${r.id}`
    }
  },
  {
    name: 'nova_track_remove',
    description: 'Монтаж: удалить клип id с дорожки (остальные сдвигаются встык).',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      await call('trackRemove', a)
      return `Клип ${a.id} удалён с дорожки`
    }
  },
  {
    name: 'nova_track_reorder',
    description: 'Монтаж: переставить клип id по порядку на дорожке. dir = left | right.',
    inputSchema: {
      type: 'object',
      properties: { id: str, dir: { type: 'string', enum: ['left', 'right'] } },
      required: ['id', 'dir']
    },
    run: async (a, call) => {
      await call('trackReorder', a)
      return `Клип ${a.id} перемещён (${a.dir})`
    }
  },
  {
    name: 'nova_track_trim',
    description:
      'Монтаж: подрезать клип id. startDelta — сдвиг левого края (сек; +обрезает начало, −возвращает). endDelta — изменение длины с правого края (сек; +длиннее, −короче). Для видео ограничено длиной источника.',
    inputSchema: {
      type: 'object',
      properties: { id: str, startDelta: num, endDelta: num },
      required: ['id']
    },
    run: async (a, call) => {
      await call('trackTrim', a)
      return `Клип ${a.id} подрезан`
    }
  },
  {
    name: 'nova_track_transition',
    description:
      'Монтаж: переход между клипом id и ПРЕДЫДУЩИМ клипом на дорожке (или на всех стыках сразу: all=true). type: dissolve (растворение) | dip (через чёрный) | flash (вспышка) | blur | slide (наезд) | push (сдвиг) | wipe (шторка) | iris (диафрагма) | clock | zoom-in (влёт) | zoom-out (вылет) | whip (рывок камеры) | spin | glitch | split (половины кадра по очереди вспыхивают негативом) | burn (засветка плёнки тёплым светом) | roll (срыв плёнки: кадры проскакивают вниз). direction: left|right|up|down — для slide/push/wipe/whip. duration — длительность, сек (по умолчанию 0.6; 0 — убрать). Клипы перекрываются на эту длину; если клипы короткие, длительность будет урезана — фактическая в ответе.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        all: { type: 'boolean' },
        type: {
          type: 'string',
          enum: ['dissolve', 'dip', 'flash', 'blur', 'slide', 'push', 'wipe', 'iris', 'clock', 'zoom-in', 'zoom-out', 'whip', 'spin', 'glitch', 'split', 'burn', 'roll', 'snow']
        },
        direction: { type: 'string', enum: ['left', 'right', 'up', 'down'] },
        duration: num
      }
    },
    run: async (a, call) => {
      const r = await call('trackTransition', a)
      return `Стыки: ${JSON.stringify(r.joints)}`
    }
  },
  {
    name: 'nova_auto_captions',
    description:
      'Автосубтитры: распознать речь ролика (Whisper, локально) и поставить слой субтитров. source — что слушать: video (звук видео, по умолчанию), all, id звуковой полосы или video:N — только дорожка N файла (в записях экрана так достаётся чистый микрофон). lang — ru, en, auto. id — существующий слой субтитров, которому заменить реплики. Может занять минуты. Возвращает реплики с номерами: проверь их и поправь через nova_set_caption.',
    inputSchema: { type: 'object', properties: { source: str, lang: str, id: str } },
    run: async (a, call) => {
      const r = await call('autoCaptions', a, 900000)
      return `Субтитры, id=${r.id}\n${r.cues.join('\n')}`
    }
  },
  {
    name: 'nova_set_caption',
    description:
      'Поправить текст реплики index у слоя субтитров id. Пустой text удаляет реплику (номера следующих сдвинутся).',
    inputSchema: { type: 'object', properties: { id: str, index: num, text: str }, required: ['id', 'index', 'text'] },
    run: async (a, call) => {
      await call('setCaption', a)
      return a.text ? `Реплика ${a.index}: ${a.text}` : `Реплика ${a.index} удалена`
    }
  },
  {
    name: 'nova_caption_speakers',
    description:
      'Кто говорит в субтитрах id: у каждого голоса свой цвет и своё место. speakers — список [{name, color:#rrggbb, at: id слоя, над которым стоят его реплики (персонаж со слежением, связка у ника), или x,y — точка кадра}], [0] — основной голос (без at стоит, где слой субтитров). assign — [{cues:[номера реплик] или from,to — секунды ролика, speaker: номер голоса}]. off:true — снова один голос. Без speakers и assign — показать голоса и реплики. Одна отмена. Реплика над персонажем сама держится в кадре и переносится уже.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        speakers: { type: 'array', items: { type: 'object', properties: { name: str, color: str, at: str, x: num, y: num } } },
        assign: { type: 'array', items: { type: 'object', properties: { cues: { type: 'array', items: num }, from: num, to: num, speaker: num } } },
        off: { type: 'boolean' }
      },
      required: ['id']
    },
    run: async (a, call) => {
      const r = (await call('speakers', a)) as { speakers: string[]; cues: string[] }
      return `${r.speakers.length ? 'Голоса:\n' + r.speakers.join('\n') : 'Один голос'}\nРеплики:\n${r.cues.join('\n')}`
    }
  },
  {
    name: 'nova_style_captions',
    description:
      'Вид субтитров id. style: pop — крупно по одному слову, каждое «выстреливает» на своём звуке (шортсы, хайлайты), word — произносимое слово цветом, box — слово в рамке, plain — просто с обводкой, plate — на тёмной плашке. accent — цвет слова, color — цвет букв (#rrggbb), fontSize — кегль. hideSwear — мат со звёздочкой.',
    inputSchema: {
      type: 'object',
      properties: { id: str, style: str, accent: str, color: str, fontSize: num, hideSwear: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      await call('styleCaptions', a)
      return `Вид субтитров ${a.id} изменён`
    }
  },
  {
    name: 'nova_set_speed',
    description:
      'Скорость видео, звука или вложенной сцены id: 2 — вдвое быстрее и короче, 0.5 — замедление. От 0.1 до 10. Высота голоса сохраняется, соседние клипы монтажа сдвигаются.',
    inputSchema: { type: 'object', properties: { id: str, speed: num }, required: ['id', 'speed'] },
    run: async (a, call) => {
      const r = await call('setSpeed', a)
      return `Скорость ${a.id}: ${r.speed}×, теперь ${r.inPoint}–${r.outPoint} с`
    }
  },
  {
    name: 'nova_reverse',
    description:
      'Пустить видео или звук id задом наперёд вместе со звуком; on:false — вернуть как было. Первый раз файл переворачивается, это занимает время. Место, длина и скорость клипа не меняются.',
    inputSchema: { type: 'object', properties: { id: str, on: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      await call('reverse', a, 600000)
      return a.on === false ? `Слой ${a.id} снова идёт вперёд` : `Слой ${a.id} идёт задом наперёд`
    }
  },
  {
    name: 'nova_find_moments',
    description:
      'Найти громкие моменты в записи слоя id (клип или звук с файлом): выстрелы, крики, смех — места, где звук на lift дБ (по умолчанию 8) громче обычного уровня записи. count — сколько (8, до 30), gap — не ближе друг к другу, с (4). Ставит красные метки «громко +N дБ» (прежние такие метки заменяет); marks:false — только вернуть список. Слушает ту звуковую дорожку, что звучит у клипа (у записей Medal можно выбрать дорожку игры или микрофона через nova_set_audio track). Хорошо как первый шаг монтажа длинной записи: потом nova_frames в эти секунды, чтобы посмотреть, что там.',
    inputSchema: { type: 'object', properties: { id: str, count: num, gap: num, lift: num, marks: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('moments', a, 300000)) as { moments: { t: number; lift: number }[] }
      return r.moments.length ? `Громкие моменты: ${r.moments.map((m) => `${m.t} с (+${m.lift} дБ)`).join(', ')}` : 'Заметно громких мест не нашлось'
    }
  },
  {
    name: 'nova_auto_color',
    description:
      'Автоцвет клипа или картинки id: тоновые кривые по кадру в секунду t (по умолчанию плейхед) — чёрная и белая точки по гистограмме, середина к нормальной яркости (тёмная запись вытягивается, но не больше чем в 2,2 раза — иначе полезет шум), мягкий баланс белого. strength 0..1 (1 по умолчанию). Заменяет кривые слоя; одна отмена. all:true (id не нужен) — каждому клипу монтажа по его среднему кадру. После — nova_frames, чтобы посмотреть.',
    inputSchema: { type: 'object', properties: { id: str, strength: num, t: num, all: { type: 'boolean' } } },
    run: async (a, call) => {
      if (a.all) return `Автоцвет для клипов: ${((await call('autocolor', a, 300000)) as { all: number }).all}`
      const r = (await call('autocolor', a)) as { curves: { rgb?: [number, number][] } }
      return `Автоцвет: кривая ${JSON.stringify(r.curves.rgb)}`
    }
  },
  {
    name: 'nova_quick_short',
    description:
      'Быстрый шортс из длинной записи id: новая сцена с основой ролика — до 8 громких моментов встык (по 3 с до и 2,5 с после), каждый кусок ведётся за действием, если запись другой формы, чем кадр (авто-кадр), на ударах красные метки «удар» и толчки камерой, автоцвет всем клипам. Дальше добавь титры, субтитры, звуки на склейки и музыку. Одна отмена. Минуты на длинной записи. Проверь nova_frames.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('quickShort', a, 900000)) as { clips: number; length: number; hits: number; steps: string[] }
      return `Быстрый шортс: кусков ${r.clips}, ${r.length} с, толчков ${r.hits}` + (r.steps.length ? `; не вышло: ${r.steps.join('; ')}` : '')
    }
  },
  {
    name: 'nova_punch',
    description:
      'Толчки камерой на клипе id (видео, картинка, сцена): в каждой точке кадр за 0,08 с приближается на strength (по умолчанию 0,12 = +12%) и за ~0,45 с возвращается. Точки — at (секунды шкалы) или, если не заданы, метки текущей сцены (nova_marks, «громкие моменты»). Точки ближе 0,25 с сливаются. Ключи масштаба, одна отмена.',
    inputSchema: {
      type: 'object',
      properties: { id: str, strength: { type: 'number' }, at: { type: 'array', items: { type: 'number' } } },
      required: ['id']
    },
    run: async (a, call) => `Толчков: ${((await call('punch', a)) as { hits: number }).hits}`
  },
  {
    name: 'nova_text_cut',
    description:
      'Монтаж по тексту. action "transcribe": распознать речь клипов монтажа (Whisper на этом компьютере, lang ru/en/auto) — вернёт слова с номерами и временем шкалы. action "cut": вырезать из монтажа слова с номерами words (из последнего разбора): кусок от слова до следующего оставленного слова уходит, остальное встаёт встык; разбор сдвигается вместе с роликом, номера после выреза новые — смотри ответ. Режь неудачные дубли, оговорки, слова-паразиты. Одна отмена на каждый cut. Перед cut покажи человеку, что режешь.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['transcribe', 'cut'] }, lang: str, words: { type: 'array', items: { type: 'number' } } },
      required: ['action']
    },
    run: async (a, call) => {
      const r = (await call('textCut', a, 900000)) as { words: [number, number, string][]; removed?: number; saved?: number }
      const list = r.words.map((w, i) => `${i}:${w[2]}@${w[0].toFixed(2)}`).join(' ')
      const head = a.action === 'cut' ? `Вырезано кусков: ${r.removed}, ролик короче на ${r.saved} с. ` : ''
      return `${head}Слов: ${r.words.length}\n${list}`
    }
  },
  {
    name: 'nova_add_emoji',
    description:
      'Эмодзи-реакция поверх ролика, как стикер в TikTok: emoji (например 😂 🔥 💀 😱 👀 💯) выскакивает с отскоком (0 → 118% → 100% за 0,24 с) и лёгким наклоном, через length секунд (2) исчезает. t — секунда появления (по умолчанию плейхед), x,y — центр (по умолчанию правее и выше центра), size — доля меньшей стороны кадра (0.22). Это обычный текстовый слой с ключами. Ставь на смешные и громкие моменты, не чаще раза в 3–4 с. Одна отмена.',
    inputSchema: { type: 'object', properties: { emoji: str, t: num, x: num, y: num, size: num, length: num }, required: ['emoji'] },
    run: async (a, call) => `Эмодзи добавлен, id=${await call('emoji', a)}`
  },
  {
    name: 'nova_voice_fx',
    description:
      'Эффект голоса на звук клипа id (видео или аудио): radio — рация, phone — телефонный звонок, megaphone — мегафон, echo — эхо, hall — гулкий зал; off — убрать. Слышно и в просмотре, и в экспорте. Одна отмена.',
    inputSchema: { type: 'object', properties: { id: str, fx: { type: 'string', enum: ['radio', 'phone', 'megaphone', 'echo', 'hall', 'off'] } }, required: ['id', 'fx'] },
    run: async (a, call) => `Эффект голоса: ${await call('voicefx', a)}`
  },
  {
    name: 'nova_auto_reframe',
    description:
      'Авто-кадр для видео id, когда запись шире или выше кадра (горизонтальная или квадратная запись в вертикальном ролике): клип ставится «без полей», а кадр плавно ведётся туда, где в записи больше всего движения (~0,7 с плавности). Результат — ключи позиции x (или y), их можно править. Заменяет прежние ключи по этой оси. Одна отмена. Проверь nova_frames в нескольких точках.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('reframe', a, 600000)) as { keys: number; axis: string; moving: number; peak: number }
      return `Авто-кадр: ${r.keys} ключей по ${r.axis}, движение в ${r.moving}% замеров (пик ${r.peak})`
    }
  },
  {
    name: 'nova_lut',
    description:
      'LUT (.cube, 3D) — цветовой образ из файла, как в Premiere/DaVinci: path — путь к .cube, amount 0..1 — сила (1 по умолчанию). id — клип или фото; all:true — на все клипы монтажа одной отменой. Без path с id — поменять силу. off:true — убрать. LUT идёт до ручных кривых. Проверь nova_frames.',
    inputSchema: { type: 'object', properties: { id: str, path: str, amount: num, all: { type: 'boolean' }, off: { type: 'boolean' } } },
    run: async (a, call) => {
      const r = (await call('lut', a)) as { clips: number; name?: string }
      return r.name ? `LUT «${r.name}» на клипах: ${r.clips}` : `LUT убран (клипов: ${r.clips})`
    }
  },
  {
    name: 'nova_censor',
    description:
      'Скрыть часть кадра (ник, ID, номер, лицо, чат): прямоугольник поверх, внутри которого всё, что под ним, запикселено (mode pixel, по умолчанию) или размыто (blur). x, y — центр, width, height — размер в px кадра; amount — размер квадратика / сила размытия, px. t и length — когда (по умолчанию от плейхеда до конца). С id — поменять существующий. Ник движется — дальше nova_follow на этот слой. Проверь nova_frames.',
    inputSchema: { type: 'object', properties: { id: str, x: num, y: num, width: num, height: num, mode: { type: 'string', enum: ['pixel', 'blur'] }, amount: num, t: num, length: num } },
    run: async (a, call) => {
      const r = (await call('censor', a)) as { id: string }
      return `«Скрыть» — слой ${r.id}`
    }
  },
  {
    name: 'nova_flip',
    description: 'Отразить слой id: x — слева направо, y — сверху вниз (true/false). Без x и y — переключить отражение слева направо.',
    inputSchema: { type: 'object', properties: { id: str, x: { type: 'boolean' }, y: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('flip', a)) as { x: boolean; y: boolean }
      return `Отражение: слева направо ${r.x ? 'да' : 'нет'}, сверху вниз ${r.y ? 'да' : 'нет'}`
    }
  },
  {
    name: 'nova_crop',
    description:
      'Обрезка краёв видео, фото или сцены id: l, t, r, b — доля картинки, срезаемая слева, сверху, справа, снизу (0..0,45; вместе по оси не больше 0,9). Центр и масштаб слоя не меняются, просто часть не рисуется; рамка выделения и выравнивание идут по видимой части. Неуказанные стороны остаются как были. off:true — убрать обрезку. Одна отмена.',
    inputSchema: { type: 'object', properties: { id: str, l: num, t: num, r: num, b: num, off: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('crop', a)) as { l: number; t: number; r: number; b: number } | null
      if (!r) return 'Обрезки нет'
      const pc = (v: number): string => `${Math.round(v * 100)}%`
      return `Обрезка: слева ${pc(r.l)}, сверху ${pc(r.t)}, справа ${pc(r.r)}, снизу ${pc(r.b)}`
    }
  },
  {
    name: 'nova_replace_media',
    description:
      'Заменить файл у видео, фото или звука id на другой с диска (path — абсолютный путь, файл того же вида). Остаются место на дорожке, подрезка, скорость, цвет, LUT, обрезка, эффекты, ключи и переходы; кадр другого размера вписывается так же, как был вписан старый. Кривая скорости, «Улучшить видео», переворот, вырезанный персонаж и «Чистый голос» снимаются — они считались по старой записи. Новая запись идёт с той же секунды (trim), fromStart:true — с первой; если она короче клипа, клип укорачивается. Удобно для новой части серии: открыть прошлый проект и заменить записи. Одна отмена.',
    inputSchema: { type: 'object', properties: { id: str, path: str, fromStart: { type: 'boolean' }, name: str }, required: ['id', 'path'] },
    run: async (a, call) => {
      const src = await linkFile(String(a.path))
      const r = (await call('replace', { id: a.id, src, fromStart: a.fromStart, name: a.name })) as { name?: string; trim?: number; inPoint?: number; outPoint?: number; vduration?: number }
      const span = r.outPoint !== undefined ? `, на шкале ${(r.inPoint ?? 0).toFixed(2)}–${r.outPoint.toFixed(2)} с` : ''
      return `Заменено: «${r.name ?? a.id}»${r.vduration ? `, запись ${r.vduration.toFixed(1)} с с секунды ${(r.trim ?? 0).toFixed(2)}` : ''}${span}`
    }
  },
  {
    name: 'nova_improve_video',
    description:
      'Улучшить видео-клип id: stab (по умолчанию true) — стабилизация тряски (vid.stab в два прохода, кадр чуть увеличивается без чёрных краёв), denoise:true — шумоподавление тёмной записи. ffmpeg считает файл один раз (запись до 90 с целиком, длинная — кусок клипа ±5 с), клип остаётся на месте, звук сохраняется. Долго: минута записи 1080p — около минуты. off:true — вернуть исходник. Одна отмена.',
    inputSchema: { type: 'object', properties: { id: str, stab: { type: 'boolean' }, denoise: { type: 'boolean' }, off: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('improve', a, 1800000)) as { off?: boolean; stab?: boolean; denoise?: boolean; from?: number; to?: number }
      return r.off ? 'Вернул исходную запись' : `Улучшено (${[r.stab && 'стабилизация', r.denoise && 'шумоподавление'].filter(Boolean).join(' + ')}), кусок записи ${r.from?.toFixed(1)}–${r.to?.toFixed(1)} с`
    }
  },
  {
    name: 'nova_chroma_key',
    description:
      'Хромакей видео или фото id: оттенки, близкие к color, становятся прозрачными (по цветности, тени на фоне тоже уходят). Без color — цвет берётся с краёв текущего кадра слоя (там обычно чистый зелёный экран). tol 0..1 — порог (0,25 по умолчанию; каёмка фона осталась — больше, съело персонажа — меньше), soft 0..1 — мягкость края, spill:false — не убирать цветной отсвет. off:true — выключить. Проверь nova_frames.',
    inputSchema: { type: 'object', properties: { id: str, color: str, tol: num, soft: num, spill: { type: 'boolean' }, off: { type: 'boolean' } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('chromaKey', a)) as { off?: boolean; color?: string; tol?: number; soft?: number }
      return r.off ? 'Хромакей выключен' : `Хромакей: фон ${r.color}, порог ${r.tol}, мягкость ${r.soft}`
    }
  },
  {
    name: 'nova_cover',
    description:
      'Обложка ролика: кадр клипа монтажа в секунду t (по умолчанию плейхед) + затемнение сверху + крупный заголовок Montserrat 900 с обводкой и тенью: title — белая строка, accent — вторая, жёлтая, sub — мелкая надпись над ними. Всё в НОВОЙ сцене «Обложка» (ролик не трогается); текст наверху, потому что низ закрывает интерфейс TikTok. Сначала найди выразительный кадр (nova_frames), потом nova_cover, потом nova_frames для проверки и nova_export_png.',
    inputSchema: { type: 'object', properties: { title: str, accent: str, sub: str, t: num }, required: ['title'] },
    run: async (a, call) => {
      const r = (await call('cover', a)) as { scene: string }
      return `Обложка в сцене ${r.scene}`
    }
  },
  {
    name: 'nova_stash',
    description:
      '«Мои заготовки» пользователя — наборы слоёв (карточка с промокодом, заставка, подпись), которые вставляются в любой проект. Без параметров — список. insert:"имя" (+ t, по умолчанию плейхед) — вставить, вернёт id новых слоёв. save:"имя" + ids:[…] — сохранить эти слои (с детьми связок; клипы монтажа не берутся), то же имя заменяет. Перед тем как делать карточку с нуля, загляни в список: у пользователя может быть готовая.',
    inputSchema: { type: 'object', properties: { insert: str, save: str, ids: { type: 'array', items: str }, t: num } },
    run: async (a, call) => {
      const r = (await call('stash', a)) as { list?: { name: string }[]; saved?: { name: string; count: number }; inserted?: string[] }
      if (r.saved) return `Заготовка «${r.saved.name}» сохранена, слоёв: ${r.saved.count}`
      if (r.inserted) return `Вставлено слоёв: ${r.inserted.length} (${r.inserted.join(', ')})`
      return r.list?.length ? `Заготовки: ${r.list.map((x) => `«${x.name}»`).join(', ')}` : 'Заготовок пока нет'
    }
  },
  {
    name: 'nova_highlights',
    description:
      'Собрать нарезку из громких моментов клипа id (см. nova_find_moments): каждый момент — кусок записи pre секунд до (3) и post после (2.5), пересекающиеся сливаются, всё встык в НОВОЙ сцене «Нарезка · …» (исходная не трогается, сцена становится активной). count — сколько моментов (8), lift — насколько громче обычного, дБ (8). Дальше смотри nova_frames и правь: лишние куски — nova_track_remove, титры, переходы.',
    inputSchema: { type: 'object', properties: { id: str, count: num, pre: num, post: num, lift: num }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('highlights', a, 300000)) as { scene: string; clips: number; length: number; moments: { t: number }[] }
      return `Нарезка в сцене ${r.scene}: кусков ${r.clips}, длина ${r.length} с (моменты: ${r.moments.map((m) => m.t).join(', ')} с исходного клипа)`
    }
  },
  {
    name: 'nova_voice',
    description:
      'Звук голоса у слоя id. clean:true — «Чистый голос»: срез гула ниже 80 Гц, шумоподавление, громкость речи −16 LUFS; ffmpeg один раз считает очищенный файл (только у звукового слоя — у клипа с записью сначала nova_detach_audio), clean:false — вернуть исходный звук. level:true (или число — своя цель в LUFS) — замерить громкость куска и поставить громкость слоя к −16 LUFS (до 200%), у звука и клипов с записью.',
    inputSchema: { type: 'object', properties: { id: str, clean: { type: 'boolean' }, level: { type: ['boolean', 'number'] } }, required: ['id'] },
    run: async (a, call) => {
      const r = (await call('voice', a, 600000)) as { clean?: boolean; level?: { lufs: number; volume: number; capped: boolean } }
      const parts: string[] = []
      if (r.clean !== undefined) parts.push(r.clean ? 'голос очищен' : 'исходный звук возвращён')
      if (r.level) parts.push(`было ${r.level.lufs} LUFS → громкость ${Math.round(r.level.volume * 100)}%${r.level.capped ? ' (упёрлось в 200%)' : ''}`)
      return parts.length ? `Слой ${a.id}: ${parts.join(', ')}` : 'Нечего делать: передай clean или level'
    }
  },
  {
    name: 'nova_freeze_frame',
    description:
      'Стоп-кадр, как в CapCut: кадр клипа монтажа в секунду t (по умолчанию — под плейхедом) застывает на length секунд (2 по умолчанию, до 30). Клип режется в t, между половинами встаёт картинка этого кадра с тем же положением, размером и цветокоррекцией; всё, что правее, сдвигается. id — какой клип (иначе тот, что под t). Хорошо под удар, «это я» с подписью, или паузу перед замедлением.',
    inputSchema: { type: 'object', properties: { id: str, t: num, length: num } },
    run: async (a, call) => {
      const r = (await call('freeze', a, 120000)) as { id: string; at: number; length: number }
      return `Стоп-кадр ${r.id}: ${r.at}–${+(r.at + r.length).toFixed(3)} с`
    }
  },
  {
    name: 'nova_remove_pauses',
    description:
      'Убрать паузы (тишину) в клипе монтажа id, как в CapCut: тишина вырезается, остальное встаёт встык, всё одной отменой. Слушает ту звуковую дорожку файла, что звучит у клипа (у записей Medal выбери микрофон через nova_set_audio track). minPause — паузы короче не трогать (по умолчанию 0.5 с), pad — сколько тишины оставить у слов (0.12 с), threshold — порог тишины в dBFS (по умолчанию по самому клипу). preview:true — только показать, что будет вырезано.',
    inputSchema: {
      type: 'object',
      properties: { id: str, minPause: num, pad: num, threshold: num, preview: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      const r = (await call('pauses', a, 300000)) as { cuts?: [number, number][]; removed?: number; saved?: number; threshold: number }
      if (a.preview) return `Паузы (порог ${r.threshold} dBFS): ${r.cuts?.length ? r.cuts.map(([x, y]) => `${x}–${y}`).join(', ') : 'нет'}`
      return r.removed ? `Вырезано пауз: ${r.removed}, ролик короче на ${r.saved} с (порог ${r.threshold} dBFS)` : `Пауз не нашлось (порог ${r.threshold} dBFS)`
    }
  },
  {
    name: 'nova_speed_ramp',
    description:
      'Кривая скорости видео id (как «Кривая» в CapCut): внутри клипа он разгоняется и замедляется, показывая тот же кусок записи. preset: hero (быстро — замедление в середине — быстро), bullet (почти стоп в середине), montage (резкий разгон в середине), flash-in (влетает быстро), flash-out (под конец улетает), speed-up (разгон), slow-down (торможение). Или points — своя кривая [[доля клипа 0…1, скорость 0.1…10], …]. off:true — снять. Длина клипа меняется: тот же кусок записи идёт со средней скоростью кривой. Звука у клипа с кривой нет — ставь под музыку. Первый раз ffmpeg пересчитывает файл, это занимает время.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        preset: { type: 'string', enum: ['hero', 'bullet', 'montage', 'flash-in', 'flash-out', 'speed-up', 'slow-down'] },
        points: { type: 'array', items: { type: 'array', items: num } },
        off: { type: 'boolean' }
      },
      required: ['id']
    },
    run: async (a, call) => {
      const r = (await call('ramp', a, 900000)) as { ramp: string | null; inPoint?: number; outPoint?: number }
      return r.ramp ? `Слой ${a.id}: кривая «${r.ramp}», клип ${r.inPoint}–${r.outPoint} с` : `Слой ${a.id}: кривая снята, клип ${r.inPoint}–${r.outPoint} с`
    }
  },
  {
    name: 'nova_cutout',
    description:
      'Вырезать персонажа из записи нейросетью на компьютере. id видео — персонаж и фон клипа становятся раздельными, look говорит, что сделать с фоном: {gone:true — убрать, видны нижние слои; blur, dim, gray 0..1 — размыть, затемнить, обесцветить; fit 0..1 — для gone: персонаж берёт цвет и свет нижнего слоя, на краях его подсветка, под ногами тень (обычно 0.7); light 0..1 — осветлить только персонажа; move: in | out | left | right — объёмный пролёт, персонаж движется отдельно от фона, power 0..1 — его сила}. Потом look меняется сразу, без нового счёта. id титра, картинки или фигуры поверх видео — поставить слой ЗА спину персонажа. Без points Nova сама берёт самого заметного человека; points — щелчки [x, y, 1 добавить | 0 убрать] в долях кадра записи, например предмет на плече. at — секунда ролика, где персонажа хорошо видно (по умолчанию бегунок). preview:true — только сказать рамку выбранного. on:false — вернуть как было. Считает около 9 с на секунду записи; при запущенной GTA не работает.',
    inputSchema: {
      type: 'object',
      properties: { id: str, points: { type: 'array', items: { type: 'array', items: num } }, at: num, look: { type: 'object' }, preview: { type: 'boolean' }, on: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      const r = await call('cutout', a, 3600000)
      if (a.on === false) return `Слой ${a.id}: как было до вырезания`
      const box = `рамка объекта ${JSON.stringify(r.box)} (доли кадра: слева, сверху, справа, снизу), запись ${r.video}`
      return a.preview ? `Выбрано: ${box}` : `Готово: ${box}, без объекта ${r.lost} кадров`
    }
  },
  {
    name: 'nova_scene3d',
    description:
      'Настоящая 3D-сцена из Blender: пролёт камеры и объёмная надпись, готовый клип сам встаёт на монтажную дорожку. scene: city — пролёт над ночным зимним городом; vagos — шесть планов со склейками про банду (персонаж пользователя ведёт банду, форт, цеха, дилеры); street — камера подлетает к персонажу пользователя во дворе на Ранчо из самой игры. Для street нужен person — id клипа с записью персонажа (в полный рост, камера записи стоит): Nova сама вырежет его (уже вырезанного возьмёт как есть: чтобы не потерять питомца или вещь на плече, сначала nova_cutout с points), посчитает пролёт длиной с запись (2–20 с) и поставит готовую сцену на место клипа; title там — неоновая вывеска за спиной персонажа (сервер, проект, банда; без title двор без вывески), lines, seconds и insert не нужны. title — надпись в конце, до 14 знаков. font: heavy | modern | narrow. lines — подписи по порядку. city: до двух фраз, плывут перед камерой. vagos: дисклеймер, завязка, вывеска банды, надписи форта, цехов, дилеров, слово на маске; пустая строка — взять обычную. seconds — city 5–16 (с фразами от 12), vagos 15–20. final:true — чистовое качество и 60 к/с (долго), без него проба в половину размера. insert: start | end. Рендер идёт в фоне и ждёт, пока запущена игра. Без title и person — сказать, как идёт рендер; cancel:true — остановить.',
    inputSchema: {
      type: 'object',
      properties: { scene: str, person: str, title: str, lines: { type: 'array', items: str }, font: str, seconds: num, final: { type: 'boolean' }, insert: str, cancel: { type: 'boolean' } }
    },
    run: async (a, call) => String((await call('scene3d', a)).text)
  },
  {
    name: 'nova_track_split',
    description:
      'Монтаж: разрезать клип на два в момент t (сек таймлайна; по умолчанию — позиция плейхеда). id — какой клип (по умолчанию тот, что под t); можно указать и любой другой слой, в том числе звук.',
    inputSchema: { type: 'object', properties: { id: str, t: num } },
    run: async (a, call) => {
      await call('trackSplit', a)
      return 'Клип разрезан'
    }
  },
  {
    name: 'nova_track_add_scene',
    description:
      'Монтаж: вставить другую сцену проекта целиком как клип дорожки активной сцены (вложенная секвенция). sceneId — из nova_get_document → scenes. length — длина, сек (по умолчанию вся сцена). Правки во вложенной сцене сразу видны в клипе.',
    inputSchema: { type: 'object', properties: { sceneId: str, length: num }, required: ['sceneId'] },
    run: async (a, call) => {
      const r = await call('trackAddScene', a)
      return `Сцена ${a.sceneId} вставлена клипом, id=${r.id}`
    }
  },
  {
    name: 'nova_set_shape',
    description:
      'Форма и контур плашки (solid): shape = rect | ellipse | path; radius — скругление углов для rect, px; path — свой рисунок в формате SVG path в рамке 0…width × 0…height слоя; strokeWidth и strokeColor — контур; hollow=true — без заливки. Прорисовка линии: ключи trimEnd 0→1.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        shape: { type: 'string', enum: ['rect', 'ellipse', 'path'] },
        radius: num,
        path: str,
        strokeWidth: num,
        strokeColor: str,
        hollow: { type: 'boolean' }
      },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setShape', a)
      return `Форма слоя ${a.id} обновлена`
    }
  },
  {
    name: 'nova_set_gradient',
    description:
      'Градиентная заливка плашки (solid): from/to — цвета (#rrggbb), angle — угол в градусах. enabled=false убирает градиент (вернёт сплошной color).',
    inputSchema: {
      type: 'object',
      properties: { id: str, from: str, to: str, angle: num, enabled: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setGradient', a)
      return a.enabled === false ? `Градиент слоя ${a.id} убран` : `Градиент слоя ${a.id} задан`
    }
  },
  {
    name: 'nova_copy_keys',
    description: 'Скопировать всю анимацию (ключевые кадры) со слоя from на слой to (заменяет анимацию to).',
    inputSchema: {
      type: 'object',
      properties: { from: str, to: str },
      required: ['from', 'to']
    },
    run: async (a, call) => {
      await call('copyKeys', { from: a.from, to: a.to })
      return `Анимация ${a.from} → ${a.to}`
    }
  },
  {
    name: 'nova_fit',
    description:
      'Поставить видео, фото или сцену в кадр. mode: contain — целиком (возможны поля), cover — без полей с обрезкой, blur — целиком, а поля закрывает размытая копия (удобно для горизонтального видео в 9:16), card — карточка поверх кадра: скругление, тень, лёгкий наклон и влёт с пружиной (слой должен быть не на монтажной дорожке); tl/tr/bl/br — «картинка в картинке»: карточка без наклона в углу кадра (верх-лево, верх-право, низ-лево, низ-право), тоже только поверх дорожки; top/bottom/left/right — разделённый экран: слой закрывает свою половину кадра без полей, лишнее срезается обрезкой (можно и клипу монтажа: например клип монтажа в top, вторую запись поверх дорожки в bottom). Снимает анимацию позиции и масштаба; положения кроме половин снимают обрезку.',
    inputSchema: {
      type: 'object',
      properties: { id: str, mode: { type: 'string', enum: ['contain', 'cover', 'blur', 'card', 'tl', 'tr', 'bl', 'br', 'top', 'bottom', 'left', 'right'] } },
      required: ['id', 'mode']
    },
    run: async (a, call) => {
      await call('fit', a)
      return `Слой ${a.id}: ${a.mode}`
    }
  },
  {
    name: 'nova_set_focus',
    description:
      'Акцент: пока слой (титр, карточка, фигура) в кадре, картинка под ним размывается и/или темнеет, плавно в обе стороны. mode: blur, dim, both, none — убрать.',
    inputSchema: {
      type: 'object',
      properties: { id: str, mode: { type: 'string', enum: ['blur', 'dim', 'both', 'none'] } },
      required: ['id', 'mode']
    },
    run: async (a, call) => {
      await call('focus', a)
      return `Фон под ${a.id}: ${a.mode}`
    }
  },
  {
    name: 'nova_follow',
    description:
      'Слежение: слой (надпись, титр, субтитры, картинка, фигура) едет за объектом в видео под ним, как слово, приклеенное к груди персонажа. Сначала поставь слой на объект в момент at (по умолчанию текущее время), потом вызови: Nova проходит запись кадр за кадром и запоминает путь. video — id видео (по умолчанию верхнее под слоем), from/to — отрезок в секундах ролика (по умолчанию время слоя), off=true — отклеить. В ответе lost — доля кадров, где объект был потерян (тогда слой стоял на месте). Проверяй результат nova_frames.',
    inputSchema: {
      type: 'object',
      properties: { id: str, video: str, at: num, from: num, to: num, off: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      const r = (await call('follow', a, 600000)) as Record<string, unknown>
      if (a.off) return `Слой ${a.id} отклеен`
      return `Слой ${a.id} следует за объектом в ${r.video}: ${r.frames} кадров, ${r.from}–${r.to} с, потерян в ${r.lost}${r.note ? '. ' + r.note : ''}`
    }
  },
  {
    name: 'nova_air',
    description:
      'Снег, дождь, пыль в лучах или искры: слой частиц во весь кадр, встаёт под титры. Без id — добавить (kind: snow, rain, dust, sparks), с id — изменить. amount 0.02..1 — сколько (0.4), size 0.3..3 — крупнее (1), speed 0.1..3 — быстрее (1), wind -1..1 — снос влево или вправо (0.15), color — #rrggbb, inPoint/outPoint — секунды показа (по умолчанию весь ролик). Прозрачность, проявление и удаление — как у любого слоя.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        kind: { type: 'string', enum: ['snow', 'rain', 'dust', 'sparks'] },
        amount: num,
        size: num,
        speed: num,
        wind: num,
        color: str,
        inPoint: num,
        outPoint: num
      }
    },
    run: async (a, call) => JSON.stringify(await call('air', a))
  },
  {
    name: 'nova_counter',
    description:
      'Бегущее число в текстовом слое или титре (как счётчик денег в инфографике: «$99 516 769 → $100 000 000»). id — текстовый слой (сначала nova_title или nova_add_text). Знак # в тексте заменяется числом, без # весь текст — число; text — заменить шаблон, например «$#» или «# км». from → to за duration секунд от начала слоя (1.2), с торможением в конце; decimals — знаков после запятой (0). Разряды разделяются пробелом. Без from и to — убрать счётчик. Под цифры подкладывай звук «Счётный механизм» из библиотеки.',
    inputSchema: { type: 'object', properties: { id: str, text: str, from: num, to: num, duration: num, decimals: num }, required: ['id'] },
    run: async (a, call) => JSON.stringify(await call('counter', a))
  },
  {
    name: 'nova_doodle',
    description:
      'Пометка от руки поверх кадра, рисуется на глазах: circle — обвести, arrow — изогнутая стрелка (остриё справа вверху; развернуть — rotation через nova_transform), underline — подчеркнуть, cross — крестик, check — галочка, rays — лучики «смотри сюда», frame — скруглённая рамка пунктиром вокруг подписи или предмета (инфографика: «МАШИНА: [рамка с картинкой]»; лучше белым маркером, draw 0.8–1.2), light — световая рамка: по скруглённому контуру бежит огонёк, для кнопок и строк меню (цвет по умолчанию голубой). Без id — добавить (по умолчанию circle, жёлтый мел, с бегунка на 3 с, по центру кадра), с id — изменить. ink: chalk — мел, крошится и дрожит; marker — ровная линия. size 0.3..3 — толщина (1), draw 0.1..3 — за сколько секунд рисуется (0.6), seed — другой почерк, color — #rrggbb, x/y — центр в пикселях кадра, width/height — рамка в пикселях, inPoint/outPoint — секунды показа. Чтобы ехала за предметом в записи — nova_follow; исчезать плавно — fadeOut через nova_set_timing.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        kind: { type: 'string', enum: ['circle', 'arrow', 'underline', 'cross', 'check', 'rays', 'frame', 'light'] },
        ink: { type: 'string', enum: ['chalk', 'marker'] },
        size: num,
        draw: num,
        seed: num,
        color: str,
        x: num,
        y: num,
        width: num,
        height: num,
        inPoint: num,
        outPoint: num
      }
    },
    run: async (a, call) => JSON.stringify(await call('doodle', a))
  },
  {
    name: 'nova_set_look',
    description:
      'Отделка всего кадра, под титрами и субтитрами. vignette 0..1 — затемнение краёв (0.45 мягко), grain 0..1 — зерно плёнки (для TikTok не больше 0.2, иначе сжатие даст квадраты), bars 0..0.4 — высота каждой чёрной полосы в долях кадра (0.128 даёт 2,39:1 в 16:9). progress top/bottom/off — полоса прогресса ролика поверх всего (даже титров), заполняется от начала к концу; в шортсах лучше top: низ закрывает интерфейс площадки. progressColor — её цвет #rrggbb (по умолчанию жёлтый). Передавай то, что меняешь; 0 — убрать.',
    inputSchema: { type: 'object', properties: { vignette: num, grain: num, bars: num, progress: { type: 'string', enum: ['top', 'bottom', 'off'] }, progressColor: str } },
    run: async (a, call) => `Отделка: ${JSON.stringify(((await call('look', a)) as { look: unknown }).look)}`
  },
  {
    name: 'nova_zoom',
    description:
      'Движение камеры внутри клипа ключами масштаба. kind: in — медленный наезд на весь клип, out — медленный отъезд, punch — резкий рывок в момент t (секунды, по умолчанию бегунок; следующий punch возвращает крупность обратно), none — убрать.',
    inputSchema: {
      type: 'object',
      properties: { id: str, kind: { type: 'string', enum: ['in', 'out', 'punch', 'none'] }, t: num },
      required: ['id', 'kind']
    },
    run: async (a, call) => {
      await call('zoom', a)
      return `Камера ${a.id}: ${a.kind}`
    }
  },
  {
    name: 'nova_zoom_to',
    description:
      'Наезд камеры в место кадра: запись плавно приближается туда, о чём говорят (кнопка меню, лицо, предмет), стоит и возвращается к общему виду. id — видео, фото или сцена; x/y — центр места в пикселях кадра (посмотри его в nova_frames); width/height — размер места: тогда крупность подбирается сама; zoom 1.05..4 — задать крупность вручную (без размера 1.5). t — когда тронуться (по умолчанию бегунок), sec — сколько едет (0.9), hold — сколько стоит (1.8), back: false — остаться до конца клипа. light: true — зажечь вокруг места световую рамку, она едет вместе с записью; color — её цвет. Ставь t на слово, где место называют. Несколько наездов в одном клипе — несколькими вызовами по порядку времени.',
    inputSchema: {
      type: 'object',
      properties: { id: str, x: num, y: num, width: num, height: num, zoom: num, t: num, sec: num, hold: num, back: { type: 'boolean' }, light: { type: 'boolean' }, color: str },
      required: ['id', 'x', 'y']
    },
    run: async (a, call) => JSON.stringify(await call('spot', a))
  },
  {
    name: 'nova_chapters',
    description:
      'Главы для описания ролика на YouTube из меток с подписью активной сцены: готовый текст «0:00 Название». Ставь метки через nova_marks (label — название главы) на начало каждой части; YouTube показывает главы, если их от трёх, каждая от 10 секунд.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, call) => {
      const r = (await call('chapters', {})) as { text: string; problem?: string }
      return r.text ? `${r.text}${r.problem ? `\n\nВнимание: ${r.problem}` : ''}` : 'Меток с подписью нет: поставь их через nova_marks'
    }
  },
  {
    name: 'nova_align',
    description:
      'Выровнять слой по холсту: id + h: left|center|right и/или v: top|middle|bottom. Или выровнять несколько слоёв МЕЖДУ СОБОЙ по их общей рамке: ids (от двух) + op: left|center|right|top|middle|bottom, либо раздать равными промежутками: op spread-x | spread-y (от трёх слоёв). Анимированные x/y получают ключ в текущей секунде.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        h: { type: 'string', enum: ['left', 'center', 'right'] },
        v: { type: 'string', enum: ['top', 'middle', 'bottom'] },
        ids: { type: 'array', items: { type: 'string' } },
        op: { type: 'string', enum: ['left', 'center', 'right', 'top', 'middle', 'bottom', 'spread-x', 'spread-y'] }
      }
    },
    run: async (a, call) => {
      if (Array.isArray(a.ids)) {
        const r = (await call('alignMany', { ids: a.ids, op: a.op })) as { moved: number }
        return `Выровнено между собой (${a.op}): сдвинуто слоёв ${r.moved}`
      }
      await call('align', { id: a.id, h: a.h, v: a.v })
      return `Слой ${a.id} выровнен (${a.h ?? '-'}/${a.v ?? '-'})`
    }
  },
  {
    name: 'nova_set_timing',
    description:
      'Переходы/тайминг слоя: inPoint (сек появления), outPoint (сек исчезновения), fadeIn (сек проявления), fadeOut (сек угасания). Вне [inPoint,outPoint] слой не виден. Передавай только нужные поля.',
    inputSchema: {
      type: 'object',
      properties: { id: str, inPoint: num, outPoint: num, fadeIn: num, fadeOut: num },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setTiming', a)
      return `Тайминг слоя ${a.id} обновлён`
    }
  },
  {
    name: 'nova_reorder',
    description: "Поднять (dir='up', ближе к зрителю) или опустить (dir='down') слой по id.",
    inputSchema: {
      type: 'object',
      properties: { id: str, dir: { type: 'string', enum: ['up', 'down'] } },
      required: ['id', 'dir']
    },
    run: async (a, call) => {
      await call('reorder', { id: a.id, dir: a.dir })
      return `Слой ${a.id} перемещён (${a.dir})`
    }
  },
  {
    name: 'nova_history',
    description:
      'История действий, как панель History: без steps — список последних шагов (limit, по умолчанию 30) с названиями. steps > 0 — вернуть проект на столько шагов назад, steps < 0 — вперёд по отменённым (пока не сделано новое действие). Удобно откатить серию своих правок разом.',
    inputSchema: { type: 'object', properties: { steps: num, limit: num } },
    run: async (a, call) => {
      const h = (await call('history', a)) as { past: string[]; future: string[]; depth: number }
      const lines = h.past.map((n, i) => `${i === h.past.length - 1 ? '→' : ' '} ${h.past.length - 1 - i}: ${n}`)
      const fut = h.future.map((n, i) => `  −${i + 1}: ${n} (отменено)`)
      const more = h.depth > h.past.length ? [`  …ещё ${h.depth - h.past.length} шагов раньше`] : []
      return [...more, ...lines, ...fut].join('\n') || 'История пуста'
    }
  },
  {
    name: 'nova_undo',
    description: 'Отменить последнее действие.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, call) => {
      await call('undo', {})
      return 'Отменено'
    }
  },
  {
    name: 'nova_redo',
    description: 'Повторить отменённое действие.',
    inputSchema: { type: 'object', properties: {} },
    run: async (_a, call) => {
      await call('redo', {})
      return 'Повторено'
    }
  },
  {
    name: 'nova_set_time',
    description: 'Motion: передвинуть плейхед на время t (секунды). Все анимированные свойства пересчитаются.',
    inputSchema: { type: 'object', properties: { t: num }, required: ['t'] },
    run: async (a, call) => {
      await call('setTime', { t: a.t })
      return `Время = ${a.t}с`
    }
  },
  {
    name: 'nova_set_duration',
    description: 'Motion: задать длительность композиции (секунды).',
    inputSchema: { type: 'object', properties: { duration: num }, required: ['duration'] },
    run: async (a, call) => {
      await call('setDuration', { duration: a.duration })
      return `Длительность = ${a.duration}с`
    }
  },
  {
    name: 'nova_resize_document',
    description: 'Изменить размер холста (width/height, px) без очистки слоёв. Передавай то, что меняешь.',
    inputSchema: { type: 'object', properties: { width: num, height: num } },
    run: async (a, call) => {
      await call('resizeDocument', { width: a.width, height: a.height })
      return `Холст изменён`
    }
  },
  {
    name: 'nova_set_clip',
    description:
      'Video: настроить клип видео-слоя по id. clipStart — с какой секунды таймлайна показывать; trim — смещение внутрь источника (in-point), секунды.',
    inputSchema: {
      type: 'object',
      properties: { id: str, clipStart: num, trim: num },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setClip', a)
      return `Клип слоя ${a.id} обновлён`
    }
  },
  {
    name: 'nova_set_audio',
    description:
      'Video: громкость звука слоя по id. volume — 0..2 (1 = как в файле, больше — усиление); muted — true выключает звук слоя. duck — только для звуковых полос (музыки): на сколько стихать, пока слышно голос или видео, 0..1 (0.7 — обычное значение, 0 — выключить). track — какая звуковая дорожка файла звучит, с 1 (в записях экрана микрофон часто лежит отдельно от игры). Не заданные поля не меняются.',
    inputSchema: {
      type: 'object',
      properties: { id: str, volume: num, muted: { type: 'boolean' }, duck: num, track: num },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setAudio', a)
      return `Звук слоя ${a.id} обновлён`
    }
  },
  {
    name: 'nova_add_scene',
    description:
      'Сцены: создать новую пустую сцену (секвенцию) и сделать её активной. Активная сцена — отдельная композиция со своими слоями и длительностью. name — необязательное имя.',
    inputSchema: { type: 'object', properties: { name: str } },
    run: async (a, call) => {
      const r = (await call('addScene', a)) as { activeSceneId?: string }
      return `Создана новая сцена${r?.activeSceneId ? ` (${r.activeSceneId})` : ''}`
    }
  },
  {
    name: 'nova_build_scene',
    description: BUILD_HELP,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'пересобрать эту сцену; без id создаётся новая' },
        name: str,
        duration: num,
        background: { type: 'string', description: 'цвет #rrggbb или градиент "#from,#to,угол" (например "#101018,#3a1c71,90"); без фона сцена прозрачная и ложится поверх видео' },
        motionBlur: { type: 'boolean', description: 'смаз движения у всех слоёв, по умолчанию true' },
        layers: { type: 'array', items: { type: 'object' } },
        insert: { type: 'string', enum: ['start', 'end'], description: 'поставить сцену клипом в начало или конец монтажа открытой сцены' },
        open: { type: 'boolean', description: 'открыть сцену в окне' }
      },
      required: ['duration', 'layers']
    },
    run: async (a, call) => {
      const layers = await Promise.all(
        (a.layers as Record<string, unknown>[]).map(async ({ path, ...l }) =>
          path && l.kind !== 'solid' && l.shape !== 'path' ? { ...l, src: await linkFile(String(path)) } : path ? { ...l, path } : l
        )
      )
      // фон строкой «#a,#b,угол» или JSON — градиент; объект от нестрогих клиентов принимаем как есть
      let background = a.background
      if (typeof background === 'string' && background.trim().startsWith('{')) background = JSON.parse(background)
      else if (typeof background === 'string' && background.includes(',')) {
        const [from, to, angle] = background.split(',').map((s: string) => s.trim())
        background = { from, to, angle: Number(angle) || 0 }
      }
      const r = await call('buildScene', { ...a, layers, ...(background !== undefined ? { background } : {}) }, 60000)
      return `Сцена ${r.id} собрана, ${r.duration} с. Слои: ${r.layers.map((l: { ref?: string; id: string }) => `${l.ref}=${l.id}`).join(', ')}. Посмотри кадры: nova_frames sceneId=${r.id}`
    }
  },
  {
    name: 'nova_frames',
    description:
      'Посмотреть кадры открытой сцены или сцены sceneId: картинка с подписанными секундами. times — список секунд (до 24; без него — пять кадров по всей длине), width — ширина одного кадра, px. Окно пользователя не переключается.',
    inputSchema: { type: 'object', properties: { sceneId: str, times: { type: 'array', items: num }, width: num } },
    run: async (a, call) => {
      const r = await call('frames', a, 90000)
      return { text: `Кадры: ${r.times.join(', ')} с`, image: r.image }
    }
  },
  {
    name: 'nova_add_control',
    description:
      'Невидимый слой управления в открытой сцене. kind=camera — камера: x,y — куда смотрит, z — наезд в глубину, scale — приближение, rotation/rotX/rotY — крен и облёт, всё анимируется ключами. kind=null — связка: привяжи к ней слои (nova_parent) и двигай их вместе.',
    inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['camera', 'null'] }, name: str, x: num, y: num }, required: ['kind'] },
    run: async (a, call) => {
      const d = await call('getDocument', {})
      const name = a.name ?? (a.kind === 'camera' ? 'Камера' : 'Связка')
      const r = await call('addLayer', { kind: a.kind, name, x: a.x ?? d.width / 2, y: a.y ?? d.height / 2 })
      return `${name}: ${r.id}`
    }
  },
  {
    name: 'nova_parent',
    description: 'Привязать слой id к слою parent: он едет, крутится и растёт вместе с ним, оставаясь на своём месте. Без parent — отвязать.',
    inputSchema: { type: 'object', properties: { id: str, parent: str }, required: ['id'] },
    run: async (a, call) => {
      await call('setParent', a)
      return a.parent ? `Слой ${a.id} едет за ${a.parent}` : `Слой ${a.id} сам по себе`
    }
  },
  {
    name: 'nova_motion',
    description:
      'Объём и характер движения слоя: motionBlur — смаз; z — глубина px (больше — дальше), rotX/rotY — наклон в градусах; pinned — камера слой не двигает; shake/turn/speed — дрожание (px, градусы, темп 1); dof 0..1 — глубина резкости у камеры; folded — связка свёрнута: её слои двигаются, скрываются и удаляются вместе с ней.',
    inputSchema: {
      type: 'object',
      properties: { id: str, motionBlur: { type: 'boolean' }, pinned: { type: 'boolean' }, z: num, rotX: num, rotY: num, shake: num, turn: num, speed: num, dof: num, folded: { type: 'boolean' } },
      required: ['id']
    },
    run: async (a, call) => {
      await call('setMotion', a)
      return `Слой ${a.id}: движение настроено`
    }
  },
  {
    name: 'nova_switch_scene',
    description:
      'Сцены: переключиться на сцену по id (id берётся из nova_get_document → scenes). Содержимое активной сцены сохраняется, загружается выбранная.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      await call('switchScene', a)
      return `Активна сцена ${a.id}`
    }
  },
  {
    name: 'nova_rename_scene',
    description: 'Сцены: переименовать сцену по id.',
    inputSchema: { type: 'object', properties: { id: str, name: str }, required: ['id', 'name'] },
    run: async (a, call) => {
      await call('renameScene', a)
      return `Сцена ${a.id} → «${a.name}»`
    }
  },
  {
    name: 'nova_remove_scene',
    description: 'Сцены: удалить сцену по id (последнюю удалить нельзя). Если удаляется активная — переключение на соседнюю.',
    inputSchema: { type: 'object', properties: { id: str }, required: ['id'] },
    run: async (a, call) => {
      await call('removeScene', a)
      return `Сцена ${a.id} удалена`
    }
  },
  {
    name: 'nova_set_keyframe',
    description:
      'Motion: поставить/обновить ключевой кадр. id — слой; prop — свойство (x,y,scale,rotation,opacity,brightness,contrast,saturate,grayscale,blur,volume); t — время (с); v — значение. Два ключа на разном t = анимация. volume — громкость звука или видео, 0..2 (1 = как записано): так музыку уводят тише в нужном месте.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        prop: { type: 'string', enum: ANIM_PROP_NAMES },
        t: num,
        v: num
      },
      required: ['id', 'prop', 't', 'v']
    },
    run: async (a, call) => {
      await call('setKeyframe', { id: a.id, prop: a.prop, t: a.t, v: a.v })
      return `Ключ ${a.prop}@${a.t}с=${a.v} на слое ${a.id}`
    }
  },
  {
    name: 'nova_move_keyframe',
    description: 'Перенести ключ анимации свойства prop слоя id со времени t на время to (сек). Плавность сохраняется.',
    inputSchema: {
      type: 'object',
      properties: { id: str, prop: str, t: num, to: num },
      required: ['id', 'prop', 't', 'to']
    },
    run: async (a, call) => {
      await call('moveKeyframe', a)
      return `Ключ ${a.prop} слоя ${a.id}: ${a.t} → ${a.to} с`
    }
  },
  {
    name: 'nova_remove_keyframe',
    description: 'Motion: удалить ключевой кадр свойства prop в момент t у слоя id.',
    inputSchema: {
      type: 'object',
      properties: { id: str, prop: { type: 'string', enum: ANIM_PROP_NAMES }, t: num },
      required: ['id', 'prop', 't']
    },
    run: async (a, call) => {
      await call('removeKeyframe', { id: a.id, prop: a.prop, t: a.t })
      return `Ключ ${a.prop}@${a.t}с удалён`
    }
  },
  {
    name: 'nova_clear_keyframes',
    description: 'Motion: убрать всю анимацию свойства prop у слоя id (сделать свойство статичным).',
    inputSchema: {
      type: 'object',
      properties: { id: str, prop: { type: 'string', enum: ANIM_PROP_NAMES } },
      required: ['id', 'prop']
    },
    run: async (a, call) => {
      await call('clearKeyframes', { id: a.id, prop: a.prop })
      return `Анимация ${a.prop} снята со слоя ${a.id}`
    }
  },
  {
    name: 'nova_set_easing',
    description:
      'Motion: плавность анимации свойства prop у слоя id. ease: linear (линейно), in (ускорение), out (замедление), inout (плавно оба конца).',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        prop: { type: 'string', enum: ANIM_PROP_NAMES },
        ease: { type: 'string', enum: ['linear', 'in', 'out', 'inout'] }
      },
      required: ['id', 'prop', 'ease']
    },
    run: async (a, call) => {
      await call('setEasing', { id: a.id, prop: a.prop, ease: a.ease })
      return `Плавность ${a.prop} = ${a.ease} на слое ${a.id}`
    }
  },
  {
    name: 'nova_set_bezier',
    description:
      'Motion: произвольная кривая плавности (как CSS cubic-bezier) для свойства prop слоя id. bezier — массив [x1,y1,x2,y2] (контрольные точки, x∈[0,1]). Пустой массив/без bezier — снять кривую (вернуться к пресету/линейно). Важнее nova_set_easing.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str,
        prop: { type: 'string', enum: ANIM_PROP_NAMES },
        bezier: { type: 'array', items: num }
      },
      required: ['id', 'prop']
    },
    run: async (a, call) => {
      await call('setBezier', { id: a.id, prop: a.prop, bezier: a.bezier })
      return Array.isArray(a.bezier) && a.bezier.length === 4
        ? `Кривая ${a.prop} = [${a.bezier.join(', ')}] на слое ${a.id}`
        : `Кривая ${a.prop} снята на слое ${a.id}`
    }
  },
  {
    name: 'nova_export_png',
    description: 'Отрендерить холст (на текущем времени) и сохранить PNG на диск. path — абсолютный путь к .png.',
    inputSchema: { type: 'object', properties: { path: str }, required: ['path'] },
    run: async (a, call) => {
      const r = await call('exportPng', {})
      const b64 = String(r.dataUrl).split(',')[1]
      await writeFile(a.path, Buffer.from(b64, 'base64'))
      return `PNG сохранён: ${a.path}`
    }
  },
  {
    name: 'nova_save_project',
    description:
      'Сохранить проект Nova (.nova) на диск; дальше Ctrl+S пишет в этот же файл. Видео, фото и музыка остаются ссылками на файлы. path — абсолютный путь к .nova.',
    inputSchema: { type: 'object', properties: { path: str }, required: ['path'] },
    run: async (a, call) => {
      await call('saveProject', { path: a.path })
      return `Проект сохранён: ${a.path}`
    }
  },
  {
    name: 'nova_collect_project',
    description:
      'Собрать проект в одну папку: копирует все видео, звуки, картинки и вырезанных персонажей в «Медиа» рядом с .nova и сохраняет проект со ссылками на копии. Исходники не трогает. Так ролик можно перенести на другой диск или компьютер. path — абсолютный путь к .nova в новой папке.',
    inputSchema: { type: 'object', properties: { path: str }, required: ['path'] },
    run: async (a, call) => {
      const r = await call('collectProject', { path: a.path }, 3600000)
      return `Собрано: ${r.path}, файлов ${r.files}, ${Math.round(Number(r.bytes) / 1e6)} МБ`
    }
  },
  {
    name: 'nova_relink_media',
    description:
      'Указать новое место переехавшего медиафайла: from — прежний путь (поле file у слоя), to — где он теперь. Остальные пропавшие файлы ищутся по имени в той же папке.',
    inputSchema: { type: 'object', properties: { from: str, to: str }, required: ['from', 'to'] },
    run: async (a, call) => {
      await linkFile(a.to)
      await call('relinkMedia', a)
      return `Файл подключён: ${a.to}`
    }
  },
  {
    name: 'nova_load_project',
    description: 'Загрузить проект Nova из .nova-файла (заменит текущий документ). path — абсолютный путь.',
    inputSchema: { type: 'object', properties: { path: str }, required: ['path'] },
    run: async (a, call) => {
      await call('loadProject', { path: a.path })
      return `Проект загружен: ${a.path}`
    }
  }
]

// ---------- общий запуск инструмента: для MCP и для встроенного чата ----------
export interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}
export const novaToolDefs = (): ToolDef[] => TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))

export interface ToolOut {
  text: string
  image?: string // data-URL кадра
  error?: boolean
}
export async function runNovaTool(getWin: () => BrowserWindow | null, name: string, args: Record<string, any>): Promise<ToolOut> {
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) return { text: `Ошибка: нет инструмента ${name}`, error: true }
  try {
    const made = await tool.run(args || {}, (m, p, wait) => callRenderer(getWin, m, p, wait))
    return typeof made === 'string' ? { text: made } : { text: made.text, image: made.image }
  } catch (e) {
    return { text: `Ошибка: ${e instanceof Error ? e.message : String(e)}`, error: true }
  }
}

// Встроенный чат тоже виден в окне «Подключить нейросеть»
export function noteClient(key: string, name: string, version = ''): void {
  const was = clients.get(key)
  if (was) {
    was.seen = Date.now()
    was.calls++
  } else clients.set(key, { name, version, since: Date.now(), seen: Date.now(), calls: 1 })
}

// ---------- JSON-RPC маршрутизация ----------
type RpcMsg = { jsonrpc?: string; id?: number | string | null; method?: string; params?: any }

async function routeOne(getWin: () => BrowserWindow | null, msg: RpcMsg, session: string | null = null): Promise<object | null> {
  const reply = (result: object): object => ({ jsonrpc: '2.0', id: msg.id, result })
  const fail = (code: number, message: string): object => ({
    jsonrpc: '2.0',
    id: msg.id ?? null,
    error: { code, message }
  })

  // уведомления (без id) — ответа не требуют
  if (msg.id === undefined || msg.id === null) {
    return null
  }

  switch (msg.method) {
    case 'initialize': {
      const info = msg.params?.clientInfo ?? {}
      if (session) clients.set(session, { name: String(info.name || 'без имени').slice(0, 60), version: String(info.version || '').slice(0, 30), since: Date.now(), seen: Date.now(), calls: 0 })
      return reply({
        protocolVersion: msg.params?.protocolVersion || PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'nova', version: '0.1.0' },
        instructions: NOVA_GUIDE
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema
        }))
      })
    case 'tools/call': {
      if (!TOOLS.some((t) => t.name === msg.params?.name)) return fail(-32602, `нет инструмента: ${msg.params?.name}`)
      const who = session ? clients.get(session) : undefined
      if (who) who.calls++
      const out = await runNovaTool(getWin, msg.params.name, msg.params?.arguments || {})
      if (out.error) return reply({ content: [{ type: 'text', text: out.text }], isError: true })
      if (!out.image) return reply({ content: [{ type: 'text', text: out.text }] })
      const [head, data] = out.image.split(',')
      return reply({
        content: [
          { type: 'text', text: out.text },
          { type: 'image', data, mimeType: /data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg' }
        ]
      })
    }
    default:
      return fail(-32601, `неизвестный метод: ${msg.method}`)
  }
}

function sendJson(res: ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}): void {
  const data = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(code, body === undefined ? extra : { 'Content-Type': 'application/json', ...extra })
  res.end(data)
}

// Сюда ходят только программы на этом компьютере. Браузер присылает Origin — страница из интернета
// не должна управлять Nova; Host проверяем от подмены адреса (DNS rebinding).
function trusted(req: IncomingMessage): boolean {
  const host = String(req.headers.host || '').toLowerCase()
  if (host && !new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\])(:${PORT})?$`).test(host)) return false
  const origin = req.headers.origin
  if (!origin || origin === 'null') return true
  return /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|file:\/\/|app:\/\/)/i.test(origin)
}

export function startNovaMcp(getWin: () => BrowserWindow | null): void {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = (req.url || '').split('?')[0]
    if (url !== '/mcp') {
      sendJson(res, 404, { error: 'not found' })
      return
    }
    if (!trusted(req)) {
      sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Nova принимает команды только от программ на этом компьютере' } })
      return
    }
    const sid = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : null
    if (sid) {
      // сессия из прошлого запуска Nova: клиент тот же, имени мы уже не знаем
      const c = clients.get(sid) ?? { name: 'без имени', version: '', since: Date.now(), seen: 0, calls: 0 }
      c.seen = Date.now()
      clients.set(sid, c)
    }
    if (req.method === 'DELETE') {
      // клиент отключается
      if (sid) clients.delete(sid)
      sendJson(res, 200, undefined)
      return
    }
    if (req.method === 'GET') {
      // поток уведомлений от сервера не нужен: Nova отвечает только на запросы
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST, DELETE' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'только POST' } }))
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' })
      return
    }

    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', async () => {
      let parsed: RpcMsg | RpcMsg[]
      try {
        parsed = JSON.parse(raw || '{}')
      } catch {
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'битый JSON' } })
        return
      }
      // новая сессия — на initialize; клиент присылает её номер в следующих запросах
      const list = Array.isArray(parsed) ? parsed : [parsed]
      const fresh = list.some((m) => m && m.method === 'initialize') ? randomUUID() : null
      const session = fresh ?? sid
      const head: Record<string, string> = fresh ? { 'Mcp-Session-Id': fresh } : {}
      try {
        const out = (await Promise.all(list.map((m) => routeOne(getWin, m, session)))).filter(Boolean)
        if (out.length === 0) sendJson(res, 202, undefined, head)
        else sendJson(res, 200, Array.isArray(parsed) ? out : out[0], head)
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message } })
      }
    })
  })

  server.on('error', (err) => {
    // eslint-disable-next-line no-console
    console.error('[Nova MCP] ошибка сервера:', err.message)
  })
  server.listen(PORT, '127.0.0.1', () => {
    // eslint-disable-next-line no-console
    console.log(`[Nova MCP] слушаю http://127.0.0.1:${PORT}/mcp (${TOOLS.length} инструментов)`)
  })
}
