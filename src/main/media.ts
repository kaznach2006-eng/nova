// Протокол nova-media: отдаёт окну файлы с диска кусками (Range) — так видео любого размера
// перематывается мгновенно и не занимает память. Только чтение и только медиафайлы.
import { protocol } from 'electron'
import { open, stat } from 'fs/promises'
import { extOf, mediaPath, MEDIA_SCHEME, MEDIA_TYPES } from '../shared/media'

const CHUNK = 512 * 1024

// зовётся до app.ready
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
  ])
}

async function serve(req: Request): Promise<Response> {
  const path = mediaPath(req.url)
  const type = path ? MEDIA_TYPES[extOf(path)] : undefined
  if (!path || !type) return new Response(null, { status: 403 })
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) return new Response(null, { status: 404 })

  const size = info.size
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '')
  let start = 0
  let end = size - 1
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(end, Number(range[2]))
    } else {
      start = Math.max(0, size - Number(range[2])) // «последние N байт»
    }
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }

  const file = await open(path, 'r')
  let pos = start
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      const want = Math.min(CHUNK, end - pos + 1)
      const buf = new Uint8Array(Math.max(0, want))
      const read = want > 0 ? (await file.read(buf, 0, want, pos)).bytesRead : 0
      if (!read) {
        await file.close()
        ctl.close()
        return
      }
      pos += read
      ctl.enqueue(read === want ? buf : buf.subarray(0, read))
    },
    cancel: () => file.close() // видео перемотали — остаток этого куска уже не нужен
  })
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*', // иначе холст с таким видео нельзя прочитать для экспорта
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    }
  })
}

export function handleMedia(): void {
  protocol.handle(MEDIA_SCHEME, (req) => serve(req).catch(() => new Response(null, { status: 500 })))
}
