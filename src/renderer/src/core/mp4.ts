// Минимальный, но корректный MP4-муксер (ISO BMFF) для одной H.264-видеодорожки.
// Без зависимостей: собираем ftyp + mdat + moov вручную из чанков WebCodecs VideoEncoder.
// Тайминг целочисленный: timescale = fps, длительность каждого сэмпла = 1 (без дрейфа округления).

interface Sample {
  data: Uint8Array // AVCC (length-prefixed NAL) — формат 'avc' у VideoEncoder
  key: boolean
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  let len = 8
  for (const p of parts) len += p.length
  const out = new Uint8Array(len)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, len)
  out[4] = type.charCodeAt(0)
  out[5] = type.charCodeAt(1)
  out[6] = type.charCodeAt(2)
  out[7] = type.charCodeAt(3)
  let off = 8
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

function u8(...bytes: number[]): Uint8Array {
  return new Uint8Array(bytes)
}
function u16(n: number): Uint8Array {
  const a = new Uint8Array(2)
  new DataView(a.buffer).setUint16(0, n)
  return a
}
function u32(n: number): Uint8Array {
  const a = new Uint8Array(4)
  new DataView(a.buffer).setUint32(0, n >>> 0)
  return a
}
function concat(parts: Uint8Array[]): Uint8Array {
  let len = 0
  for (const p of parts) len += p.length
  const out = new Uint8Array(len)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

// единичная матрица преобразования (video matrix), 9 x 32.16 fixed
const MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000)
])

function ftyp(): Uint8Array {
  return box('ftyp', u8(0x69, 0x73, 0x6f, 0x6d), u32(0x200),
    u8(0x69, 0x73, 0x6f, 0x6d), u8(0x69, 0x73, 0x6f, 0x32), u8(0x61, 0x76, 0x63, 0x31), u8(0x6d, 0x70, 0x34, 0x31))
}

// Метка цвета (nclx): коды ISO 23091-2. 1 = BT.709, матрица 6 = BT.601
function colr(matrix: number): Uint8Array {
  return box('colr', u8(0x6e, 0x63, 0x6c, 0x78), u16(1), u16(1), u16(matrix), u8(0))
}

function avc1(width: number, height: number, avcC: Uint8Array, matrix: number): Uint8Array {
  const name = new Uint8Array(32) // compressorname (пустой, длина 0)
  const body = concat([
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u16(0), u16(0), new Uint8Array(12), // pre_defined/reserved
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000), // 72 dpi
    u32(0), u16(1), name,
    u16(0x0018), u16(0xffff), // depth, pre_defined
    box('avcC', avcC),
    colr(matrix)
  ])
  return box('avc1', body)
}

function stbl(samples: Sample[], avcC: Uint8Array, width: number, height: number, chunkOffset: number, matrix: number): Uint8Array {
  const n = samples.length
  // stsz — размеры сэмплов
  const sizes = concat(samples.map((s) => u32(s.data.length)))
  const stsz = box('stsz', u32(0), u32(0), u32(n), sizes)
  // stts — одинаковая длительность 1 на сэмпл
  const stts = box('stts', u32(0), u32(1), u32(n), u32(1))
  // stss — ключевые кадры (1-based)
  const keys: Uint8Array[] = []
  samples.forEach((s, i) => {
    if (s.key) keys.push(u32(i + 1))
  })
  const stss = box('stss', u32(0), u32(keys.length), ...keys)
  // stsc — один чанк на все сэмплы
  const stsc = box('stsc', u32(0), u32(1), u32(1), u32(n), u32(1))
  // stco — смещение чанка (начало данных в mdat)
  const stco = box('stco', u32(0), u32(1), u32(chunkOffset))
  const stsd = box('stsd', u32(0), u32(1), avc1(width, height, avcC, matrix))
  return box('stbl', stsd, stts, stss, stsc, stsz, stco)
}

const DREF = box('dinf', box('dref', u32(0), u32(1), box('url ', u8(0, 0, 0, 1))))

function videoTrak(samples: Sample[], avcC: Uint8Array, width: number, height: number, fps: number, chunkOffset: number, matrix: number): Uint8Array {
  const dur = samples.length // timescale = fps → длительность в сэмплах
  const tkhd = box('tkhd', u8(0, 0, 0, 0x07), u32(0), u32(0), u32(1), u32(0), u32(dur),
    new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16))
  const mdhd = box('mdhd', u32(0), u32(0), u32(0), u32(fps), u32(dur), u16(0x55c4), u16(0))
  const hdlr = box('hdlr', u32(0), u32(0), u8(0x76, 0x69, 0x64, 0x65), new Uint8Array(12),
    new Uint8Array([0x56, 0x69, 0x64, 0x65, 0x6f, 0x48, 0x61, 0x6e, 0x64, 0x6c, 0x65, 0x72, 0]))
  const vmhd = box('vmhd', u8(0, 0, 0, 1), u16(0), new Uint8Array(6))
  const minf = box('minf', vmhd, DREF, stbl(samples, avcC, width, height, chunkOffset, matrix))
  return box('trak', tkhd, box('mdia', mdhd, hdlr, minf))
}

// ---- Аудиодорожка (AAC-LC, mp4a + esds) ----
export interface Mp4Audio {
  samples: Uint8Array[] // по одному AAC-кадру (1024 сэмпла) на элемент
  asc: Uint8Array // AudioSpecificConfig (decoderConfig.description энкодера)
  sampleRate: number
  channels: number
}

// MPEG-4 дескриптор с однобайтовой длиной (все наши < 128 байт)
function descr(tag: number, payload: Uint8Array): Uint8Array {
  return concat([u8(tag), u8(payload.length), payload])
}

function esds(asc: Uint8Array, channels: number, sampleRate: number): Uint8Array {
  void channels; void sampleRate
  const dsi = descr(0x05, asc) // DecoderSpecificInfo = AudioSpecificConfig
  const dcd = descr(0x04, concat([
    u8(0x40), // objectTypeIndication: Audio ISO/IEC 14496-3 (AAC)
    u8(0x15), // streamType=audio(0x05)<<2 | upstream=0 | reserved=1
    u8(0, 0, 0), // bufferSizeDB
    u32(0), u32(0), // maxBitrate, avgBitrate
    dsi
  ]))
  const sl = descr(0x06, u8(0x02)) // SLConfigDescriptor (predefined)
  const es = descr(0x03, concat([u16(0), u8(0), dcd, sl])) // ES_Descriptor: ES_ID=0, flags=0
  return box('esds', u32(0), es)
}

function mp4a(a: Mp4Audio): Uint8Array {
  const body = concat([
    new Uint8Array(6), u16(1), // reserved + data_reference_index
    new Uint8Array(8), // reserved
    u16(a.channels), u16(16), // channelcount, samplesize
    u16(0), u16(0), // pre_defined, reserved
    u32(a.sampleRate << 16), // samplerate (16.16)
    esds(a.asc, a.channels, a.sampleRate)
  ])
  return box('mp4a', body)
}

const AAC_FRAME = 1024 // сэмплов на AAC-кадр

function audioTrak(a: Mp4Audio, chunkOffset: number): Uint8Array {
  const n = a.samples.length
  const dur = n * AAC_FRAME // в единицах timescale = sampleRate
  const tkhd = box('tkhd', u8(0, 0, 0, 0x07), u32(0), u32(0), u32(2), u32(0), u32(dur),
    new Uint8Array(8), u16(0), u16(0), u16(0x0100), u16(0), MATRIX, u32(0), u32(0)) // volume=1.0, w/h=0
  const mdhd = box('mdhd', u32(0), u32(0), u32(0), u32(a.sampleRate), u32(dur), u16(0x55c4), u16(0))
  const hdlr = box('hdlr', u32(0), u32(0), u8(0x73, 0x6f, 0x75, 0x6e), new Uint8Array(12),
    new Uint8Array([0x53, 0x6f, 0x75, 0x6e, 0x64, 0x48, 0x61, 0x6e, 0x64, 0x6c, 0x65, 0x72, 0])) // "SoundHandler\0"
  const smhd = box('smhd', u32(0), u16(0), u16(0))
  const sizes = concat(a.samples.map((s) => u32(s.length)))
  const stsz = box('stsz', u32(0), u32(0), u32(n), sizes)
  const stts = box('stts', u32(0), u32(1), u32(n), u32(AAC_FRAME))
  const stsc = box('stsc', u32(0), u32(1), u32(1), u32(n), u32(1))
  const stco = box('stco', u32(0), u32(1), u32(chunkOffset))
  const stsd = box('stsd', u32(0), u32(1), mp4a(a))
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco)
  const minf = box('minf', smhd, DREF, stbl)
  return box('trak', tkhd, box('mdia', mdhd, hdlr, minf))
}

// Собрать .mp4 (Blob): видео H.264 + опционально аудио AAC. Одна mdat, абсолютные chunk-смещения.
export function muxMp4(
  samples: Sample[],
  avcC: Uint8Array,
  width: number,
  height: number,
  fps: number,
  audio?: Mp4Audio | null,
  matrix = 1 // матрица цвета видео: 1 = BT.709, 6 = BT.601
): Blob {
  const head = ftyp()
  const videoBytes = concat(samples.map((s) => s.data))
  const videoOffset = head.length + 8 // данные начинаются после ftyp + заголовок mdat
  const audioBytes = audio ? concat(audio.samples) : new Uint8Array(0)
  const audioOffset = videoOffset + videoBytes.length

  const dur = samples.length
  const nextTrack = audio ? 3 : 2
  const mvhd = box('mvhd', u32(0), u32(0), u32(0), u32(fps), u32(dur),
    u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0), MATRIX, new Uint8Array(24), u32(nextTrack))
  const traks = [videoTrak(samples, avcC, width, height, fps, videoOffset, matrix)]
  if (audio) traks.push(audioTrak(audio, audioOffset))
  const mv = box('moov', mvhd, ...traks)

  const mdat = box('mdat', concat([videoBytes, audioBytes]))
  const all = concat([head, mdat, mv]) // один непрерывный ArrayBuffer — без вариантности BlobPart
  return new Blob([all.buffer as ArrayBuffer], { type: 'video/mp4' })
}

export type { Sample as Mp4Sample }
