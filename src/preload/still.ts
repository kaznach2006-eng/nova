// Стоп-кадр: один кадр записи в PNG рядом с проектом (userData/still). Тот же кадр — тот же файл.
// Цвет переводим по матрице исходника: без этого HD без пометок ffmpeg считал бы как BT.601, и стоп-кадр отличался бы оттенком.
import { ipcRenderer } from 'electron'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir } from 'fs/promises'
import { join } from 'path'
import { FFMPEG } from './ffmpeg'
import { picture } from './reverse'

async function grab(path: string, t: number): Promise<string> {
  const dir = join((await ipcRenderer.invoke('nova:user-data')) as string, 'still')
  await mkdir(dir, { recursive: true })
  const at = Math.max(0, t).toFixed(3)
  const out = join(dir, createHash('sha1').update(`${path}|${at}`).digest('hex').slice(0, 16) + '.png')
  if (existsSync(out)) return out
  const pic = await picture({ path, width: 0, height: 0 }, 'стоп-кадр')
  await new Promise<void>((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-y', '-ss', at, '-i', path, '-frames:v', '1', '-vf', `scale=in_color_matrix=${pic.color[0]}:in_range=${pic.color[1]},format=rgb24`, '-update', '1', out], {
      windowsHide: true
    })
    let err = ''
    p.stderr.on('data', (d: Buffer) => (err += d.toString()))
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 && existsSync(out) ? resolve() : reject(new Error('ffmpeg: ' + (err.trim().split('\n').pop() || 'кадр не достался')))
    )
  })
  return out
}

export const novaStill = { grab }
export type NovaStillApi = typeof novaStill
