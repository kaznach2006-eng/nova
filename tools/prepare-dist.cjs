// Перед сборкой установщика: кладёт ffmpeg и ffprobe в vendor/ffmpeg, откуда electron-builder упакует их в resources/ffmpeg.
// Берёт C:\ffmpeg\bin или первую папку из PATH, где лежит ffmpeg.exe. Без ffmpeg экспорт и звук в Nova не работают.
const { existsSync, mkdirSync, copyFileSync, statSync } = require('fs')
const { join, dirname } = require('path')

const dirs = ['C:/ffmpeg/bin', ...(process.env.PATH || '').split(';')]
const src = dirs.find((d) => d && existsSync(join(d, 'ffmpeg.exe')) && existsSync(join(d, 'ffprobe.exe')))
if (!src) {
  console.error('Не найден ffmpeg.exe с ffprobe.exe (ни в C:\\ffmpeg\\bin, ни в PATH). Поставь ffmpeg и повтори.')
  process.exit(1)
}
const out = join(__dirname, '..', 'vendor', 'ffmpeg')
mkdirSync(out, { recursive: true })
for (const f of ['ffmpeg.exe', 'ffprobe.exe']) {
  const to = join(out, f)
  const from = join(src, f)
  if (!existsSync(to) || statSync(to).size !== statSync(from).size) copyFileSync(from, to)
}
const lic = join(dirname(src), 'LICENSE.txt')
if (existsSync(lic)) copyFileSync(lic, join(out, 'LICENSE.txt'))
console.log('ffmpeg для установщика взят из', src)
