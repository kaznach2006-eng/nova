// Файлы с диска внутри Nova — это ссылки nova-media://file/<путь>. Видео не копируется ни в память,
// ни в проект: окно читает его кусками через протокол, который держит main (src/main/media.ts).
export const MEDIA_SCHEME = 'nova-media'
const PREFIX = `${MEDIA_SCHEME}://file/`

export const MEDIA_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4', // контейнер тот же; на video/quicktime Chromium отказывается раньше, чем откроет файл
  mkv: 'video/webm',
  webm: 'video/webm',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac'
}

export const extOf = (path: string): string => path.split('.').pop()?.toLowerCase() ?? ''

export function mediaUrl(path: string): string {
  return PREFIX + encodeURIComponent(path.replace(/\\/g, '/'))
}

// Путь на диске по ссылке; null — содержимое лежит внутри проекта (data:)
export function mediaPath(src: string | undefined): string | null {
  return src?.startsWith(PREFIX) ? decodeURIComponent(src.slice(PREFIX.length)) : null
}

export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path
