/*
  The little WebGL 2 plumbing shared by the two animated backgrounds of the home page (the waves behind
  the hero and the floor grid behind the sections). Both draw one triangle that covers the canvas and do
  all the work in a fragment shader, so the CPU only updates a handful of uniforms per frame.
*/

/** One triangle larger than the screen, built from gl_VertexID: no buffer to upload. */
export const FULLSCREEN_VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(corner, 0.0, 1.0);
}`

export interface Program {
  program: WebGLProgram
  /** Uniform locations by name (null when the compiler dropped an unused one). */
  at: Record<string, WebGLUniformLocation | null>
}

function shader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const s = gl.createShader(type)
  if (!s) return null
  gl.shaderSource(s, source)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (!gl.isContextLost()) console.error(gl.getShaderInfoLog(s))
    gl.deleteShader(s)
    return null
  }
  return s
}

/** Compiles and links a fullscreen program; returns null if the GPU refuses it. */
export function fullscreenProgram(gl: WebGL2RenderingContext, fragment: string, uniforms: readonly string[]): Program | null {
  const vs = shader(gl, gl.VERTEX_SHADER, FULLSCREEN_VERTEX)
  const fs = shader(gl, gl.FRAGMENT_SHADER, fragment)
  const program = vs && fs ? gl.createProgram() : null
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (!gl.isContextLost()) console.error(gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return null
  }
  const at: Program['at'] = {}
  for (const name of uniforms) at[name] = gl.getUniformLocation(program, name)
  return { program, at }
}

/**
  Sizes the drawing buffer to the element: device pixels, at most 2 per CSS pixel, and at most `budget`
  pixels in all (big 4K screens get a slightly softer picture rather than a slower page).
  Returns the CSS-pixel to buffer-pixel ratio.
*/
export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number, budget: number): number {
  let ratio = Math.min(window.devicePixelRatio || 1, 2)
  const pixels = width * height * ratio * ratio
  if (pixels > budget) ratio *= Math.sqrt(budget / pixels)
  const w = Math.max(1, Math.round(width * ratio))
  const h = Math.max(1, Math.round(height * ratio))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  return ratio
}

/** Frames closer than this are skipped: 60 images a second is plenty for a background, even on 144 Hz screens. */
export const MIN_FRAME_MS = 1000 / 62
