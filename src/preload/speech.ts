// Распознавание речи: Whisper, установленный на компьютере (папка whisper у пользователя).
// Всё считается локально, звук никуда не отправляется.
import { spawn, ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const HOME = join(homedir(), 'whisper')
const PYTHON = join(HOME, 'venv', 'Scripts', 'python.exe')
const MODEL = join(HOME, 'models', 'large-v3')
const SCRIPT = join(__dirname, '../../tools/speech.py')

let running: ChildProcess | null = null
let cancelled = false

const ready = (): boolean => [PYTHON, MODEL, SCRIPT].every((p) => existsSync(p))

// pcm — f32le, моно, 16 кГц. Слова: [начало, конец, текст]. null — отменили.
function recognize(
  pcm: ArrayBuffer,
  lang: string,
  onProgress: (part: number) => void
): Promise<[number, number, string][] | null> {
  if (running) return Promise.reject(new Error('распознавание уже идёт'))
  cancelled = false
  return new Promise((resolve, reject) => {
    const p = spawn(PYTHON, [SCRIPT, MODEL, lang], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    running = p
    const words: [number, number, string][] = []
    let total = 1
    let rest = ''
    let log = ''
    p.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const m = JSON.parse(line) as { total?: number; at?: number; w?: [number, number, string] }
        if (m.total) total = m.total
        if (m.w) words.push(m.w)
        if (m.at) onProgress(Math.min(1, m.at / total))
      }
    })
    p.stderr.setEncoding('utf8').on('data', (d: string) => (log = (log + d).slice(-2000)))
    p.stdin.on('error', () => undefined) // процесс закрылся раньше: причину скажет код выхода
    p.on('error', (e) => {
      running = null
      reject(e)
    })
    p.on('close', (code) => {
      running = null
      if (cancelled) resolve(null)
      else if (code === 0) resolve(words)
      else reject(new Error(log.trim().split('\n').pop() || 'Whisper остановился'))
    })
    p.stdin.end(Buffer.from(pcm))
  })
}

function cancel(): void {
  cancelled = true
  running?.kill()
}

export const novaSpeech = { ready, recognize, cancel }
export type NovaSpeechApi = typeof novaSpeech
