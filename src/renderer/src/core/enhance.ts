// Пост-обработка кадра при экспорте: адаптивная резкость (идея AMD CAS) на WebGL2.
// Усиливает детали там, где есть запас по контрасту, и почти не трогает уже резкие края —
// поэтому нет белых ореолов, как у обычного «шарпа». Это НЕ дорисовка деталей нейросетью.

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D tex; uniform vec2 px; uniform float amount;
in vec2 uv; out vec4 o;
void main(){
  vec3 e = texture(tex, uv).rgb;
  vec3 b = texture(tex, uv + vec2(0.0, -px.y)).rgb;
  vec3 d = texture(tex, uv + vec2(-px.x, 0.0)).rgb;
  vec3 f = texture(tex, uv + vec2(px.x, 0.0)).rgb;
  vec3 h = texture(tex, uv + vec2(0.0, px.y)).rgb;
  vec3 mn = min(e, min(min(b, d), min(f, h)));
  vec3 mx = max(e, max(max(b, d), max(f, h)));
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
  vec3 w = amp * (-1.0 / mix(8.0, 5.0, amount));
  vec3 sharp = clamp((w * (b + d + f + h) + e) / (1.0 + 4.0 * w), 0.0, 1.0);
  o = vec4(mix(e, sharp, min(1.0, amount * 2.0)), 1.0);
}`

// Программа, рисующая один треугольник на весь кадр, + привязанная текстура-источник (общая заготовка проходов)
export function fullscreenProgram(gl: WebGL2RenderingContext, frag: string): WebGLProgram {
  const shader = (type: number, text: string): WebGLShader => {
    const s = gl.createShader(type) as WebGLShader
    gl.shaderSource(s, text)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('шейдер: ' + gl.getShaderInfoLog(s))
    return s
  }
  const prog = gl.createProgram() as WebGLProgram
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, frag))
  gl.linkProgram(prog)
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v)
  return prog
}

export interface Enhancer {
  // обработать кадр; возвращает холст с результатом (он переиспользуется между вызовами)
  apply(src: HTMLCanvasElement, amount: number): HTMLCanvasElement
  dispose(): void
}

// null — если WebGL2 недоступен (тогда экспортируем без обработки)
export function createEnhancer(width: number, height: number): Enhancer | null {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true })
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < Math.max(width, height)) return null
  const prog = fullscreenProgram(gl, FRAG)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.uniform2f(gl.getUniformLocation(prog, 'px'), 1 / width, 1 / height)
  const uAmount = gl.getUniformLocation(prog, 'amount')
  gl.viewport(0, 0, width, height)
  return {
    apply(src, amount) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
      gl.uniform1f(uAmount, Math.max(0, Math.min(1, amount)))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return canvas
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
