// Перевод готового кадра в NV12 с матрицей BT.709 — стандартной для HD-видео.
// Если отдать кодеру холст как есть, Chromium сам переведёт его в BT.601, а 4K ещё и не пометит.
// Плееры и площадки, которые ждут от HD матрицу BT.709, показали бы тогда сдвинутые цвета.
import { fullscreenProgram } from './enhance'

// Четыре байта результата упакованы в один RGBA-пиксель: сверху яркость, под ней пары цветности.
const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D tex; uniform ivec2 size;
out vec4 o;
const vec3 K = vec3(0.2126, 0.7152, 0.0722);
vec3 at(int x, int y){ return texelFetch(tex, clamp(ivec2(x, y), ivec2(0), size - 1), 0).rgb; }
float luma(int x, int y){ return (16.0 + 219.0 * dot(at(x, y), K)) / 255.0; }
vec2 chroma(int cx, int cy){
  int x = cx * 2, y = cy * 2;
  // отсчёт цветности лежит на левом столбце пары — поэтому веса 1-2-1 по горизонтали
  vec3 c = (at(x - 1, y) + at(x - 1, y + 1) + 2.0 * (at(x, y) + at(x, y + 1)) + at(x + 1, y) + at(x + 1, y + 1)) / 8.0;
  float l = dot(c, K);
  return (128.0 + 224.0 * vec2((c.b - l) / 1.8556, (c.r - l) / 1.5748)) / 255.0;
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (p.y < size.y) {
    int x = p.x * 4;
    o = vec4(luma(x, p.y), luma(x + 1, p.y), luma(x + 2, p.y), luma(x + 3, p.y));
  } else {
    o = vec4(chroma(p.x * 2, p.y - size.y), chroma(p.x * 2 + 1, p.y - size.y));
  }
}`

export interface YuvConverter {
  frame(src: HTMLCanvasElement, init: { timestamp: number; duration: number }): VideoFrame
  // тот же кадр плотным массивом NV12 (для ffmpeg); массив переиспользуется между вызовами
  bytes(src: HTMLCanvasElement): Uint8Array
  dispose(): void
}

// null — если видеокарта не тянет такой размер (тогда кадр уходит в кодер без перевода)
export function createYuvConverter(width: number, height: number): YuvConverter | null {
  const cols = Math.ceil(width / 4)
  const rows = height + height / 2
  const canvas = document.createElement('canvas')
  canvas.width = cols
  canvas.height = rows
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false })
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(width, rows)) return null
  const prog = fullscreenProgram(gl, FRAG)
  gl.uniform2i(gl.getUniformLocation(prog, 'size'), width, height)
  // рисуем в текстуру, а не в холст: иначе альфа (а это байт данных) могла бы исказиться
  const source = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture
  const target = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, target)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, cols, rows)
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null
  gl.bindTexture(gl.TEXTURE_2D, source)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false) // строка 0 результата — верхняя строка кадра
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true) // прозрачное ложится на чёрный
  gl.viewport(0, 0, cols, rows)
  const stride = cols * 4
  const bytes = new Uint8Array(stride * rows)
  const tight = stride === width ? bytes : new Uint8Array(width * rows)
  const convert = (src: HTMLCanvasElement): void => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.readPixels(0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
  }
  return {
    bytes(src) {
      convert(src)
      // ширина не кратна четырём — убираем добивку в конце строк
      if (tight !== bytes) for (let y = 0; y < rows; y++) tight.set(bytes.subarray(y * stride, y * stride + width), y * width)
      return tight
    },
    frame(src, init) {
      convert(src)
      return new VideoFrame(bytes, {
        ...init,
        format: 'NV12',
        codedWidth: width,
        codedHeight: height,
        layout: [
          { offset: 0, stride },
          { offset: stride * height, stride }
        ],
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false }
      })
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
