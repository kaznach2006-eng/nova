// Смаз движения и перспектива на WebGL2. Слой один раз рисуется на плоский холст, а видеокарта
// кладёт его в кадр столько раз, сколько положений он прошёл за выдержку, и усредняет
// в 16-битной точности: 8 бит при десятках наложений дали бы полосы и уход цвета.
import { project, type Mat3 } from './place'

const QUAD = `#version 300 es
in vec2 p; uniform mat3 m; uniform vec2 box; uniform vec2 frame; out vec2 uv;
void main(){
  uv = p;
  vec3 q = m * vec3((p - 0.5) * box, 1.0);
  gl_Position = vec4(2.0 * q.x / frame.x - q.z, q.z - 2.0 * q.y / frame.y, 0.0, q.z);
}`
const QUAD_FRAG = `#version 300 es
precision highp float;
uniform sampler2D tex; uniform float part; in vec2 uv; out vec4 o;
void main(){ o = texture(tex, uv) * part; }`
const FLAT = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`
const FLAT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D tex; in vec2 uv; out vec4 o;
void main(){ o = texture(tex, uv); }`

interface Gpu {
  canvas: HTMLCanvasElement
  gl: WebGL2RenderingContext
  quad: WebGLProgram
  flat: WebGLProgram
  at: (name: string) => WebGLUniformLocation | null
  source: WebGLTexture
  sum: WebGLTexture
  buffer: WebGLFramebuffer
  lost: boolean
}
let gpu: Gpu | null = null
let failed = false
export const MAX_SIDE = 4096 // сторона плоского холста

function program(gl: WebGL2RenderingContext, vert: string, frag: string): WebGLProgram {
  const prog = gl.createProgram() as WebGLProgram
  for (const [type, text] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag]
  ] as const) {
    const s = gl.createShader(type) as WebGLShader
    gl.shaderSource(s, text)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('шейдер: ' + gl.getShaderInfoLog(s))
    gl.attachShader(prog, s)
  }
  gl.bindAttribLocation(prog, 0, 'p')
  gl.linkProgram(prog)
  return prog
}

function start(): Gpu | null {
  if (gpu && !gpu.lost) return gpu
  if (failed) return null
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
    failed = true
    return null
  }
  const texture = (): WebGLTexture => {
    const t = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const quad = program(gl, QUAD, QUAD_FRAG)
  const made: Gpu = {
    canvas,
    gl,
    quad,
    flat: program(gl, FLAT, FLAT_FRAG),
    at: (name) => gl.getUniformLocation(quad, name),
    source: texture(),
    sum: texture(),
    buffer: gl.createFramebuffer() as WebGLFramebuffer,
    lost: false
  }
  canvas.addEventListener('webglcontextlost', () => (made.lost = true))
  return (gpu = made)
}

// src — слой на плоском холсте, его центр в центре холста; paths — куда ложится холст в кадре w×h.
// null — видеокарта не годится: рисуем без смаза.
export function warp(src: HTMLCanvasElement, paths: Mat3[], w: number, h: number): HTMLCanvasElement | null {
  const g = start()
  if (!g) return null
  const { gl, canvas } = g
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
    gl.bindTexture(gl.TEXTURE_2D, g.sum)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, g.sum, 0)
  }
  gl.viewport(0, 0, w, h)
  gl.bindTexture(gl.TEXTURE_2D, g.source)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
  // уменьшенный наклоном слой без промежуточных размеров рябил бы
  const small = paths.length === 1
  if (small) gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  gl.bindFramebuffer(gl.FRAMEBUFFER, g.buffer)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(g.quad)
  gl.uniform2f(g.at('box'), src.width, src.height)
  gl.uniform2f(g.at('frame'), w, h)
  gl.uniform1f(g.at('part'), 1 / paths.length)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE)
  const where = g.at('m')
  for (const m of paths) {
    gl.uniformMatrix3fv(where, true, m)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
  gl.disable(gl.BLEND)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(g.flat)
  gl.bindTexture(gl.TEXTURE_2D, g.sum)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  return canvas
}

export const SHUTTER = 1 / 60 // выдержка: сколько времени видит один кадр
const STEP = 1.5 // px между соседними положениями: реже — видны отдельные копии
const MAX_STEPS = 64

// Положения слоя за выдержку вокруг t; w и h — его размер. null — слой стоит на месте.
export function trail(at: (t: number) => Mat3, t: number, w: number, h: number): Mat3[] | null {
  const probe = [-0.5, -0.25, 0, 0.25, 0.5].map((k) => at(t + SHUTTER * k))
  let path = 0
  for (const [x, y] of [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2]
  ]) {
    let len = 0
    for (let i = 1; i < probe.length; i++) {
      const a = project(probe[i - 1], x, y)
      const b = project(probe[i], x, y)
      if (a[2] > 0.02 && b[2] > 0.02) len += Math.hypot(a[0] - b[0], a[1] - b[1])
    }
    path = Math.max(path, len)
  }
  if (path < 0.8) return null
  const n = Math.max(6, Math.min(MAX_STEPS, Math.ceil(path / STEP)))
  return Array.from({ length: n }, (_, i) => at(t + SHUTTER * ((i + 0.5) / n - 0.5)))
}
