/*
  The light that trails behind the cursor on the home page: a thin bright line with a soft haze around
  it, carried and curled by a small fluid simulation, fading out after a moment. A click throws a short
  burst of light. Written for Snipr (WebGL 2, no library), after the GlowCursor component of React Bits
  it replaces.

  Fluid: the textbook "stable fluids" loop on the GPU (Stam 1999, GPU Gems chapter 38), kept small:
  a coarse velocity grid (about 80 cells high), a light grid at most 768 texels high, 12 pressure
  iterations, and the glow read from the light grid's own mipmaps instead of a chain of blur passes.
  It only runs while there is light on screen: a still mouse costs nothing once the trail has faded.
*/

import { FULLSCREEN_VERTEX, MIN_FRAME_MS } from './gl'

export interface TrailOptions {
  /** Brightness of the light (1 = default). */
  intensity: number
  /** Width of the bright line, in CSS pixels. */
  width: number
  /** Seconds before the light has mostly faded. */
  linger: number
  /** Strength of the halo around the light (0 = none). */
  glow: number
  /** A click throws a burst of light. */
  clickBurst: boolean
}

const VELOCITY_ROWS = 80
const LIGHT_ROWS = 768
const PRESSURE_STEPS = 12

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
out vec4 fragColor;
`

// Adds light (mode 0) or steers the velocity (mode 1) along the segment a → b (CSS px), with a round
// falloff around it.
const SPLAT = `${HEAD}
uniform sampler2D uField;
uniform vec2 uView;        // CSS size of the window
uniform vec2 uA;
uniform vec2 uB;
uniform vec2 uRadius;      // x: core radius, y: wide radius (CSS px)
uniform vec4 uValue;
uniform int uMode;
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uField, 0));
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uView;
  vec2 ab = uB - uA;
  float t = clamp(dot(p - uA, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  vec2 off = p - uA - ab * t;
  float d2 = dot(off, off);
  vec4 was = texture(uField, uv);
  if (uMode == 1) {
    float k = exp(-d2 / (uRadius.x * uRadius.x));
    fragColor = vec4(mix(was.xy, uValue.xy, k * uValue.z), 0.0, 1.0);
  } else {
    float core = exp(-d2 / (uRadius.x * uRadius.x));
    float wide = exp(-d2 / (uRadius.y * uRadius.y));
    fragColor = was + vec4(uValue.x * core, uValue.y * wide, 0.0, 0.0);
  }
}`

// Moves a field along the velocity (velocity in cells of the velocity grid per second).
const ADVECT = `${HEAD}
uniform sampler2D uVelocity;
uniform sampler2D uField;
uniform float uDt;
uniform vec4 uKeep;        // what is left of each channel after this step
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uField, 0));
  vec2 back = uv - uDt * texture(uVelocity, uv).xy / vec2(textureSize(uVelocity, 0));
  fragColor = texture(uField, back) * uKeep;
}`

const DIVERGENCE = `${HEAD}
uniform sampler2D uVelocity;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(uVelocity, 0) - 1;
  vec2 here = texelFetch(uVelocity, c, 0).xy;
  // Walls: the velocity across the window's edges is mirrored.
  float l = c.x > 0 ? texelFetch(uVelocity, c - ivec2(1, 0), 0).x : -here.x;
  float r = c.x < last.x ? texelFetch(uVelocity, c + ivec2(1, 0), 0).x : -here.x;
  float b = c.y > 0 ? texelFetch(uVelocity, c - ivec2(0, 1), 0).y : -here.y;
  float t = c.y < last.y ? texelFetch(uVelocity, c + ivec2(0, 1), 0).y : -here.y;
  fragColor = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
}`

const JACOBI = `${HEAD}
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
float at(ivec2 c) {
  return texelFetch(uPressure, clamp(c, ivec2(0), textureSize(uPressure, 0) - 1), 0).x;
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float sum = at(c - ivec2(1, 0)) + at(c + ivec2(1, 0)) + at(c - ivec2(0, 1)) + at(c + ivec2(0, 1));
  fragColor = vec4(0.25 * (sum - texelFetch(uDivergence, c, 0).x), 0.0, 0.0, 1.0);
}`

const PROJECT = `${HEAD}
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
float at(ivec2 c) {
  return texelFetch(uPressure, clamp(c, ivec2(0), textureSize(uPressure, 0) - 1), 0).x;
}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 grad = 0.5 * vec2(at(c + ivec2(1, 0)) - at(c - ivec2(1, 0)), at(c + ivec2(0, 1)) - at(c - ivec2(0, 1)));
  fragColor = vec4(texelFetch(uVelocity, c, 0).xy - grad, 0.0, 1.0);
}`

const FADE = `${HEAD}
uniform sampler2D uField;
uniform float uKeep;
void main() {
  fragColor = texelFetch(uField, ivec2(gl_FragCoord.xy), 0) * uKeep;
}`

// Light grid → white light on a transparent canvas. r = bright line, g = haze; the glow comes from
// blurrier mipmap levels of the same texture.
const SHOW = `${HEAD}
uniform sampler2D uLight;
uniform float uIntensity;
uniform float uGlow;
uniform vec2 uView;        // canvas size in pixels
void main() {
  vec2 uv = gl_FragCoord.xy / uView;
  vec2 l = texture(uLight, uv).rg;
  vec2 soft = textureLod(uLight, uv, 2.5).rg * 0.6 + textureLod(uLight, uv, 4.5).rg * 0.4;
  float e = (l.r + 0.5 * l.g) * uIntensity + uGlow * uIntensity * (soft.r * 0.7 + soft.g * 0.5);
  float a = 1.0 - exp(-e);
  fragColor = vec4(vec3(a), a);
}`

interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
  w: number
  h: number
}
interface Pair {
  read: Target
  write: Target
  swap(): void
}
interface Pass {
  program: WebGLProgram
  at: (name: string) => WebGLUniformLocation | null
}

/** Starts the trail on `canvas` (covering the window). Returns a function that stops it. */
export function startTrail(canvas: HTMLCanvasElement, o: TrailOptions): () => void {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  })
  // Float render targets are needed for the fluid; without them, no trail (it is only decoration).
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return () => {}
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  const vs = gl.createShader(gl.VERTEX_SHADER)!
  gl.shaderSource(vs, FULLSCREEN_VERTEX)
  gl.compileShader(vs)
  const build = (source: string): Pass | null => {
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!
    gl.shaderSource(fs, source)
    gl.compileShader(fs)
    const program = gl.createProgram()!
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error(gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program))
      gl.deleteProgram(program)
      return null
    }
    const cache = new Map<string, WebGLUniformLocation | null>()
    return {
      program,
      at: (name) => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name))
        return cache.get(name)!
      },
    }
  }
  const pass = {
    splat: build(SPLAT),
    advect: build(ADVECT),
    divergence: build(DIVERGENCE),
    jacobi: build(JACOBI),
    project: build(PROJECT),
    fade: build(FADE),
    show: build(SHOW),
  }
  gl.deleteShader(vs)
  if (Object.values(pass).some((p) => !p)) return () => {}
  const P = pass as { [K in keyof typeof pass]: Pass }
  const vao = gl.createVertexArray()

  const target = (w: number, h: number, format: number, mip: boolean): Target => {
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const levels = mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    return { tex, fbo, w, h }
  }
  const pair = (w: number, h: number, format: number, mip = false): Pair => {
    const p = { read: target(w, h, format, mip), write: target(w, h, format, mip), swap() {} }
    p.swap = () => {
      const r = p.read
      p.read = p.write
      p.write = r
    }
    return p
  }
  const free = (t: Target) => {
    gl.deleteTexture(t.tex)
    gl.deleteFramebuffer(t.fbo)
  }

  let width = 1 // CSS px
  let height = 1
  let grids: { vel: Pair; light: Pair; pressure: Pair; div: Target } | null = null

  const allocate = () => {
    if (grids) {
      for (const p of [grids.vel, grids.light, grids.pressure]) {
        free(p.read)
        free(p.write)
      }
      free(grids.div)
    }
    const size = (rows: number): [number, number] => {
      const h = Math.min(rows, Math.max(2, canvas.height))
      return [Math.max(2, Math.round((h * width) / height)), h]
    }
    const [vw, vh] = size(VELOCITY_ROWS)
    const [lw, lh] = size(LIGHT_ROWS)
    grids = {
      vel: pair(vw, vh, gl.RG16F),
      light: pair(lw, lh, gl.RG16F, true),
      pressure: pair(vw, vh, gl.R16F),
      div: target(vw, vh, gl.R16F, false),
    }
  }

  const run = (p: Pass, out: Target | null, textures: [string, Target][]) => {
    gl.useProgram(p.program)
    textures.forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, t.tex)
      gl.uniform1i(p.at(name), i)
    })
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null)
    gl.viewport(0, 0, out ? out.w : canvas.width, out ? out.h : canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const splat = (field: Pair, ax: number, ay: number, bx: number, by: number, r: number, wide: number, value: number[], mode: 0 | 1) => {
    const p = P.splat
    gl.useProgram(p.program)
    gl.uniform2f(p.at('uView'), width, height)
    gl.uniform2f(p.at('uA'), ax, ay)
    gl.uniform2f(p.at('uB'), bx, by)
    gl.uniform2f(p.at('uRadius'), r, wide)
    gl.uniform4f(p.at('uValue'), value[0], value[1], value[2] ?? 0, 0)
    gl.uniform1i(p.at('uMode'), mode)
    run(p, field.write, [['uField', field.read]])
    field.swap()
  }

  // CSS px per second → velocity-grid cells per second (grid y goes up).
  const toCells = (vx: number, vy: number): [number, number] => {
    const g = grids!.vel.read
    return [(vx * g.w) / width, (-vy * g.h) / height]
  }
  const core = () => Math.max(o.width * 0.5, (height / grids!.light.read.h) * 0.9)

  // The point that draws the light chases the pointer like a stiff spring: smooth curves, no lag felt.
  const pointer = { x: 0, y: 0, on: false }
  const pen = { x: 0, y: 0, vx: 0, vy: 0, placed: false }
  let lastLight = -Infinity
  let clock = 0

  const draw = (dt: number) => {
    const g = grids!
    let fromX = pen.x
    let fromY = pen.y
    if (pointer.on) {
      if (!pen.placed || still) {
        // Arriving (or no motion wanted): the light starts where the pointer is, no line drawn to it.
        if (!pen.placed) {
          fromX = pointer.x
          fromY = pointer.y
        }
        pen.x = pointer.x
        pen.y = pointer.y
        pen.vx = pen.vy = 0
        pen.placed = true
      } else {
        const w = 32
        const n = Math.max(1, Math.ceil(dt / 0.004))
        const h = dt / n
        for (let k = 0; k < n; k++) {
          pen.vx += (w * w * (pointer.x - pen.x) - 2 * w * pen.vx) * h
          pen.vy += (w * w * (pointer.y - pen.y) - 2 * w * pen.vy) * h
          pen.x += pen.vx * h
          pen.y += pen.vy * h
        }
      }
    }
    const moved = Math.hypot(pen.x - fromX, pen.y - fromY)
    if (pointer.on && moved > 0.05) {
      const r = core()
      if (!still) {
        const [cx, cy] = toCells((pen.x - fromX) / Math.max(dt, 1e-3), (pen.y - fromY) / Math.max(dt, 1e-3))
        splat(g.vel, fromX, fromY, pen.x, pen.y, r * 4 + 18, 0, [cx, cy, 0.45], 1)
      }
      splat(g.light, fromX, fromY, pen.x, pen.y, r, r * 5 + 6, [5.5, 0.7], 0)
      lastLight = clock
    }

    if (!still) {
      // Make the velocity divergence-free (swirls instead of sources and sinks), then move it.
      run(P.divergence, g.div, [['uVelocity', g.vel.read]])
      gl.useProgram(P.fade.program)
      gl.uniform1f(P.fade.at('uKeep'), 0.8)
      run(P.fade, g.pressure.write, [['uField', g.pressure.read]])
      g.pressure.swap()
      for (let i = 0; i < PRESSURE_STEPS; i++) {
        run(P.jacobi, g.pressure.write, [
          ['uPressure', g.pressure.read],
          ['uDivergence', g.div],
        ])
        g.pressure.swap()
      }
      run(P.project, g.vel.write, [
        ['uPressure', g.pressure.read],
        ['uVelocity', g.vel.read],
      ])
      g.vel.swap()
      gl.useProgram(P.advect.program)
      gl.uniform1f(P.advect.at('uDt'), dt)
      const calm = Math.exp(-dt * 1.2)
      gl.uniform4f(P.advect.at('uKeep'), calm, calm, 1, 1)
      run(P.advect, g.vel.write, [
        ['uVelocity', g.vel.read],
        ['uField', g.vel.read],
      ])
      g.vel.swap()
    }

    // The light rides on the velocity and fades: the line quickly, the haze a little slower.
    gl.useProgram(P.advect.program)
    gl.uniform1f(P.advect.at('uDt'), still ? 0 : dt)
    gl.uniform4f(P.advect.at('uKeep'), Math.exp((-dt * 4.6) / (o.linger * 0.8)), Math.exp((-dt * 4.6) / (o.linger * 1.2)), 1, 1)
    run(P.advect, g.light.write, [
      ['uVelocity', g.vel.read],
      ['uField', g.light.read],
    ])
    g.light.swap()
    gl.bindTexture(gl.TEXTURE_2D, g.light.read.tex)
    gl.generateMipmap(gl.TEXTURE_2D)

    gl.useProgram(P.show.program)
    gl.uniform1f(P.show.at('uIntensity'), o.intensity)
    gl.uniform1f(P.show.at('uGlow'), o.glow)
    gl.uniform2f(P.show.at('uView'), canvas.width, canvas.height)
    run(P.show, null, [['uLight', g.light.read]])
  }

  const burst = (x: number, y: number) => {
    const g = grids!
    const r = core()
    const jets = 6
    const turn = Math.random() * Math.PI * 2
    for (let k = 0; k < jets; k++) {
      const a = turn + (k / jets) * Math.PI * 2 + (Math.random() - 0.5) * 0.5
      const reach = 22 + Math.random() * 18
      const [dx, dy] = [Math.cos(a), Math.sin(a)]
      if (!still) {
        // Thrown out and a little sideways, so the jets curl.
        const [cx, cy] = toCells(Math.cos(a + 0.6) * 950, Math.sin(a + 0.6) * 950)
        splat(g.vel, x + dx * 3, y + dy * 3, x + dx * reach, y + dy * reach, 24, 0, [cx, cy, 0.9], 1)
      }
      splat(g.light, x + dx * 3, y + dy * 3, x + dx * reach, y + dy * reach, r * 1.1, r * 5 + 6, [2.4, 0.3], 0)
    }
    splat(g.light, x, y, x + 0.01, y, r * 2.2, r * 9 + 16, [1.8, 0.8], 0)
    lastLight = clock
  }

  let raf = 0
  let last = 0
  let drawnAt = 0
  let alive = true

  const frame = (now: number) => {
    raf = 0
    if (!alive || document.hidden) return
    // Nothing left to show: stop until the pointer moves again.
    if (!pointer.on && clock - lastLight > o.linger * 2.5) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      last = 0
      return
    }
    raf = requestAnimationFrame(frame)
    if (now - drawnAt < MIN_FRAME_MS) return
    drawnAt = now
    const dt = last ? Math.min(1 / 30, (now - last) / 1000) : 1 / 60
    last = now
    clock += dt
    if (pointer.on && clock - lastLight > o.linger * 2.5 && Math.hypot(pen.x - pointer.x, pen.y - pointer.y) < 0.05) {
      // Pointer resting for a while: the trail has faded, sleep until it moves.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
      return
    }
    draw(dt)
  }
  const wake = () => {
    if (!raf && alive && !document.hidden) {
      last = 0
      raf = requestAnimationFrame(frame)
    }
  }

  const resize = () => {
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    // One device pixel per CSS pixel at most: the light is soft, more would only cost.
    canvas.width = Math.max(1, Math.round(width * Math.min(1, window.devicePixelRatio || 1)))
    canvas.height = Math.max(1, Math.round(height * Math.min(1, window.devicePixelRatio || 1)))
    allocate()
  }

  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    pointer.x = e.clientX
    pointer.y = e.clientY
    if (!pointer.on) pen.placed = false
    pointer.on = true
    lastLight = Math.max(lastLight, clock)
    wake()
  }
  const onLeave = () => {
    pointer.on = false
  }
  const onDown = (e: PointerEvent) => {
    if (!o.clickBurst || e.button !== 0) return
    lastLight = clock
    burst(e.clientX, e.clientY)
    wake()
  }
  const onVisibility = () => wake()
  const onLost = (e: Event) => {
    e.preventDefault()
    alive = false
    cancelAnimationFrame(raf)
  }

  const sizes = new ResizeObserver(() => {
    resize()
    wake()
  })
  sizes.observe(canvas)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  document.documentElement.addEventListener('pointerleave', onLeave)
  window.addEventListener('blur', onLeave)
  document.addEventListener('visibilitychange', onVisibility)
  canvas.addEventListener('webglcontextlost', onLost)
  gl.bindVertexArray(vao)
  resize()

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    sizes.disconnect()
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerdown', onDown)
    document.documentElement.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('blur', onLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onLost)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
