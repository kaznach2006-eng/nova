// Озвучка с микрофона под ролик. Пишет сам браузер в своём потоке, поэтому тяжёлый просмотр звук не рвёт.
export interface Take {
  mark(): void // ролик пошёл: с этого мига запись и нужна
  level(): number // громкость сейчас, 0..1, для полоски
  stop(): Promise<{ path: string; length: number; peak: number | null }>
  cancel(): void
}

export interface Mic {
  id: string
  name: string
}
export async function micList(): Promise<Mic[]> {
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => [])
  // «default» и «communications» — те же микрофоны под другими именами
  return all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, name: d.label.replace(/^Default - /, 'Обычный: ') || 'Микрофон' }))
}

const why = (e: unknown): string => {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError') return 'Windows не дал доступ к микрофону: Параметры → Конфиденциальность → Микрофон'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Микрофон не найден: проверь, что он подключён'
  if (name === 'NotReadableError') return 'Микрофон занят другой программой'
  return e instanceof Error ? e.message : String(e)
}

export async function openMic(deviceId?: string): Promise<Take & { start(): Promise<void> }> {
  let stream: MediaStream
  try {
    // без обработки звонков: она режет верха и «дышит». Шум убирает «Чистый голос» уже после записи
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    })
  } catch (e) {
    throw new Error(why(e))
  }
  const ctx = new AudioContext()
  const meter = ctx.createAnalyser()
  meter.fftSize = 1024
  ctx.createMediaStreamSource(stream).connect(meter)
  const wave = new Float32Array(meter.fftSize)
  const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256_000 })
  const parts: Blob[] = []
  rec.ondataavailable = (e) => {
    if (e.data.size) parts.push(e.data)
  }
  let began = 0
  let from = 0
  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close()
  }
  return {
    start: () =>
      new Promise((resolve, reject) => {
        rec.onstart = () => {
          began = from = performance.now()
          resolve()
        }
        rec.onerror = () => reject(new Error('запись с микрофона прервалась'))
        rec.start(1000)
      }),
    mark: () => {
      from = performance.now()
    },
    level: () => {
      if (closed) return 0
      meter.getFloatTimeDomainData(wave)
      return Math.min(1, wave.reduce((m, v) => Math.max(m, Math.abs(v)), 0))
    },
    stop: async () => {
      await new Promise<void>((resolve) => {
        if (rec.state === 'inactive') return resolve()
        rec.onstop = () => resolve()
        rec.stop()
      })
      close()
      const save = window.novaVoice?.saveTake
      if (!save) throw new Error('запись озвучки работает в приложении Nova')
      return save(await new Blob(parts).arrayBuffer(), (from - began) / 1000)
    },
    cancel: () => {
      rec.ondataavailable = null
      if (rec.state !== 'inactive') rec.stop()
      close()
    }
  }
}
