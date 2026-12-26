#!/usr/bin/env node
// Переходник MCP stdio → HTTP для нейросетей, которые запускают сервер сами
// (Codex, Qwen Code, Claude Desktop, Cline, Cherry Studio, OpenCode и другие).
// Читает JSON-RPC построчно из stdin, отправляет в работающую Nova (http://127.0.0.1:4849/mcp)
// и печатает ответы в stdout. Зависимостей нет, нужен Node 18+.
//   node C:\путь\к\Nova\tools\mcp-stdio.cjs
// Порт меняется переменной NOVA_MCP_PORT, если Nova запущена на другом.
'use strict'
const PORT = Number(process.env.NOVA_MCP_PORT) || 4849
const URL_ = `http://127.0.0.1:${PORT}/mcp`
let session = null // Nova выдаёт номер сессии при initialize, чтобы показать, кто подключён

const out = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const log = (s) => process.stderr.write(`[nova-mcp] ${s}\n`)

async function forward(msg) {
  const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id !== undefined && m.id !== null).map((m) => m.id)
  try {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    if (session) headers['mcp-session-id'] = session
    const res = await fetch(URL_, { method: 'POST', headers, body: JSON.stringify(msg) })
    const sid = res.headers.get('mcp-session-id')
    if (sid) session = sid
    if (res.status === 202) return
    const text = await res.text()
    if (!text) return
    const body = JSON.parse(text)
    for (const m of Array.isArray(body) ? body : [body]) out(m)
  } catch (e) {
    // Nova закрыта или ещё запускается: отвечаем на каждый запрос понятной ошибкой
    const why = e && e.cause && e.cause.code === 'ECONNREFUSED' ? 'Nova не запущена: открой Nova и повтори' : `нет связи с Nova: ${e && e.message ? e.message : e}`
    log(why)
    for (const id of ids) out({ jsonrpc: '2.0', id, error: { code: -32000, message: why } })
  }
}

let buf = ''
let busy = 0 // запросов в пути: при закрытом stdin дожидаемся их ответов
let ended = false
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'битый JSON' } })
      continue
    }
    busy++
    void forward(msg).finally(() => { if (--busy === 0 && ended) process.exit(0) }) // запросы идут параллельно: долгий рендер не держит остальные
  }
})
process.stdin.on('end', () => {
  ended = true
  if (busy === 0) process.exit(0)
})
