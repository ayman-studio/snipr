/*
  The waves behind the hero: grey arcs that rise from below the import box and spread out across the
  window, with a film grain that changes on every frame. Written for Snipr (WebGL 2, no library).

  - Everything is computed per pixel in one fragment shader; the CPU only moves a few numbers per frame.
  - The pointer bends the arcs a little (a soft lens that lags behind it) and warms them up under it.
  - A click on the background sends a brighter arc out from the source and speeds the flow up briefly.
  - On arrival, the arcs come out of the source in a bright front.
  - At most 60 frames a second, nothing drawn while the tab or the hero is hidden, still image when the
    system asks for less motion.
*/

import { fitCanvas, fullscreenProgram, MIN_FRAME_MS } from './gl'

export interface WavesOptions {
  /** Grey ramp, from the faintest to the hottest part of an arc. */
  colors: string[]
  /** Arcs per unit of height, relative (1 = default). */
  spacing?: number
  /** How wide the arcs open towards the sides (1 = default). */
  spread?: number
  /** Overall brightness (1 = default). */
  heat?: number
  /** Flow speed (1 = default). */
  speed?: number
  /** How much light stays between two arcs, far from the source (0 to 1). */
  fill?: number
  /** Strength of the moving film grain (0 to 1). */
  grain?: number
  /** Pointer bends and warms the arcs. */
  pointer?: boolean
  /** A click on the background sends a wave. */
  clickWave?: boolean
}

const PULSES = 3
const PULSE_LIFE = 2.8
const INTRO = 3.2
/** Where the arcs come from: horizontal centre, a little above the bottom (fraction of the height). */
const SOURCE_Y = 0.08

const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uSize;        // buffer size in pixels
uniform vec2 uSource;      // source of the arcs, in pixels
uniform float uPhase;      // flow position
uniform float uSpacing;
uniform float uSpread;
uniform float uHeat;
uniform float uFill;
uniform float uGrain;
uniform uint uFrame;
uniform vec3 uRamp[4];     // black, then the three greys
uniform vec4 uPointer;     // xy: pointer (height units, from the source), z: warmth, w: lens strength
uniform vec2 uTug;         // how far the lens lags behind the pointer
uniform vec2 uPulse[${PULSES}];   // x: front position (arc units), y: strength
uniform vec2 uIntro;       // x: reveal front (arc units), y: brightness of that front
out vec4 fragColor;

// Integer hash for the grain (PCG-style permutation): a different value per pixel and per frame.
uint mixBits(uint v) {
  v = v * 747796405u + 2891336453u;
  uint w = ((v >> ((v >> 28u) + 4u)) ^ v) * 277803737u;
  return (w >> 22u) ^ w;
}
float grain(uvec2 px, uint frame) {
  return float(mixBits(px.x + mixBits(px.y + mixBits(frame)))) * (1.0 / 4294967295.0);
}

// Grey ramp: 0 = black, 1 = hottest. Each stop takes over smoothly from the previous one.
vec3 ramp(float v) {
  float x = clamp(v, 0.0, 1.0) * 3.0;
  vec3 c = uRamp[0];
  c = mix(c, uRamp[1], smoothstep(0.0, 1.0, x));
  c = mix(c, uRamp[2], smoothstep(1.0, 2.0, x));
  c = mix(c, uRamp[3], smoothstep(2.0, 3.0, x));
  return c;
}

void main() {
  vec2 p = (gl_FragCoord.xy - uSource) / uSize.y;

  // Pointer: the arcs bulge towards it (a soft lens) and get dragged a little in the way it moves.
  vec2 toPointer = p - uPointer.xy;
  float near = exp(-dot(toPointer, toPointer) * 30.0);
  p -= toPointer * (uPointer.w * near) + uTug * sqrt(near);

  // Elliptic distance from the source (arcs wider than tall), and how far off the vertical axis we are.
  vec2 e = vec2(p.x * 0.7 / uSpread, p.y);
  float dist = length(e);
  float side = atan(abs(e.x), e.y);
  float aim = exp(-2.9 * side * side);

  // Position across the arcs (they get further apart as they travel out), then the shape of one arc:
  // a quick rise, a slower fall, thinner on the sides than straight up.
  float across = 6.3 * pow(dist + 1e-4, 0.62);
  float f = fract(across / uSpacing - uPhase);
  float arcShape = smoothstep(0.0, 0.62, f) * (1.0 - smoothstep(0.62, 1.0, f));
  float crest = pow(arcShape, mix(4.2, 1.4, aim));

  float source = smoothstep(0.0, 0.11, dist);                       // dark right at the source
  float far = smoothstep(0.1, 0.9, dist);
  float v = mix(0.55, 1.0, far) * source * aim * mix(crest, 1.0, uFill * smoothstep(0.4, 0.9, dist));
  v += 0.03 * aim * smoothstep(0.0, 0.35, dist);                     // a faint haze between the arcs
  v *= uHeat;

  for (int i = 0; i < ${PULSES}; i++) {
    if (uPulse[i].y <= 0.0) continue;
    float gap = across - uPulse[i].x;
    v += uPulse[i].y * exp(-gap * gap * 4.0) * aim * source * (0.4 + 0.6 * crest);
  }

  v *= 1.0 + uPointer.z * near;

  // Arrival: nothing beyond the front, a bright band riding on it.
  v *= 1.0 - smoothstep(uIntro.x - 1.2, uIntro.x, across);
  float band = (across - uIntro.x + 0.5) * 2.4;
  v += 0.5 * uIntro.y * exp(-band * band) * aim * source * (0.3 + 0.7 * crest);

  vec3 ink = ramp(v);
  float lit = clamp(v * 3.0, 0.0, 1.0);
  float noise = (grain(uvec2(gl_FragCoord.xy), uFrame) - 0.5) * uGrain;
  fragColor = vec4(clamp(ink + noise * lit, 0.0, 1.0), 1.0);
}`

const UNIFORMS = [
  'uSize',
  'uSource',
  'uPhase',
  'uSpacing',
  'uSpread',
  'uHeat',
  'uFill',
  'uGrain',
  'uFrame',
  'uRamp',
  'uPointer',
  'uTug',
  'uPulse',
  'uIntro',
] as const

function rgb(css: string): [number, number, number] {
  const hex = css.trim().replace(/^#/, '')
  const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex.slice(0, 6)
  const n = parseInt(full, 16)
  if (!/^[0-9a-f]{6}$/i.test(full)) return [0.5, 0.5, 0.5]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const ease = (k: number) => 1 - (1 - k) * (1 - k)

/** Starts the waves in `canvas` (sized like `box`). Returns a function that stops them and frees the GPU. */
export function startWaves(box: HTMLElement, canvas: HTMLCanvasElement, o: WavesOptions): () => void {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: 'low-power',
  })
  if (!gl) return () => {}
  const prog = fullscreenProgram(gl, FRAGMENT, UNIFORMS)
  if (!prog) return () => {}
  const u = prog.at
  const vao = gl.createVertexArray()

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const spacing = o.spacing ?? 1
  const speed = o.speed ?? 1

  const ramp = new Float32Array(12)
  o.colors.slice(0, 3).forEach((c, i) => ramp.set(rgb(c), (i + 1) * 3))
  const pulseData = new Float32Array(PULSES * 2)

  let width = 1 // CSS pixels
  let height = 1
  let phase = 0
  let clock = 0
  let frameNo = 0
  let rush = 0 // extra speed after a click, fades out
  let intro = still ? INTRO : 0
  const pulses: number[] = [] // start times
  // Pointer, in fractions of the box (y up): where it is, where the light follows, and a lagging tail.
  const target = { x: 0.5, y: 0.5, inside: false, seen: false }
  const spot = { x: 0.5, y: 0.5, energy: 0, glow: 0 }
  const tail = { x: 0.5, y: 0.5 }

  let raf = 0
  let last = 0
  let drawnAt = 0
  let shown = true
  let alive = true

  const draw = () => {
    const aspect = width / height
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(prog.program)
    gl.bindVertexArray(vao)
    gl.uniform2f(u.uSize, canvas.width, canvas.height)
    gl.uniform2f(u.uSource, canvas.width / 2, canvas.height * SOURCE_Y)
    gl.uniform1f(u.uPhase, phase * 0.15)
    gl.uniform1f(u.uSpacing, spacing)
    gl.uniform1f(u.uSpread, o.spread ?? 1)
    gl.uniform1f(u.uHeat, o.heat ?? 1)
    gl.uniform1f(u.uFill, o.fill ?? 0.3)
    gl.uniform1f(u.uGrain, still ? (o.grain ?? 0.25) * 0.6 : (o.grain ?? 0.25))
    gl.uniform1ui(u.uFrame, frameNo)
    gl.uniform3fv(u.uRamp, ramp)
    const lens = spot.glow * 0.1
    const warmth = spot.glow * (0.3 + 0.5 * spot.energy)
    gl.uniform4f(u.uPointer, (spot.x - 0.5) * aspect, spot.y - SOURCE_Y, warmth, lens)
    // The tail lags behind the light; the gap between them drags the arcs, up to a small limit.
    let tx = (spot.x - tail.x) * 0.6 * aspect
    let ty = (spot.y - tail.y) * 0.6
    const tug = Math.hypot(tx, ty)
    const limit = 0.03 * spot.glow
    if (tug > limit) {
      tx *= limit / tug
      ty *= limit / tug
    }
    gl.uniform2f(u.uTug, tx, ty)
    pulseData.fill(0)
    pulses.forEach((start, i) => {
      const age = clock - start
      pulseData[i * 2] = age * 3.4
      pulseData[i * 2 + 1] = 0.75 * Math.pow(Math.max(0, 1 - age / PULSE_LIFE), 1.5)
    })
    gl.uniform2fv(u.uPulse, pulseData)
    const k = Math.min(1, intro / INTRO)
    gl.uniform2f(u.uIntro, k >= 1 ? 1e4 : -0.5 + ease(k) * 11.5, k >= 1 ? 0 : 1 - ease(k))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const step = (dt: number) => {
    clock += dt
    frameNo = (frameNo + 1) % 65536
    intro += dt
    rush *= Math.exp(-dt / 0.7)
    phase += dt * speed * (1 + rush * 2.2)
    while (pulses.length && clock - pulses[0] > PULSE_LIFE) pulses.shift()

    const on = o.pointer !== false && target.inside
    if (on) {
      const k = 1 - Math.exp(-dt / 0.08)
      const dx = (target.x - spot.x) * k
      const dy = (target.y - spot.y) * k
      spot.x += dx
      spot.y += dy
      const pace = Math.hypot(dx * (width / height), dy) / dt
      spot.energy += (Math.min(1, pace * 0.8) - spot.energy) * (1 - Math.exp(-dt / 0.3))
    } else spot.energy *= Math.exp(-dt / 0.4)
    const lag = 1 - Math.exp(-dt / 0.25)
    tail.x += (spot.x - tail.x) * lag
    tail.y += (spot.y - tail.y) * lag
    spot.glow += ((on ? 1 : 0) - spot.glow) * (1 - Math.exp(-dt / (on ? 0.3 : 0.6)))
  }

  const frame = (now: number) => {
    raf = 0
    if (!alive || !shown || document.hidden) return
    raf = requestAnimationFrame(frame)
    if (now - drawnAt < MIN_FRAME_MS) return
    drawnAt = now
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
    last = now
    step(dt)
    draw()
  }

  const wake = () => {
    if (still) {
      draw()
      return
    }
    if (!raf && alive && shown && !document.hidden) {
      last = 0
      raf = requestAnimationFrame(frame)
    }
  }

  const resize = () => {
    width = Math.max(1, box.clientWidth)
    height = Math.max(1, box.clientHeight)
    fitCanvas(canvas, width, height, 3.3e6)
    draw()
  }

  const locate = (e: PointerEvent) => {
    const r = box.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    return { x: x / Math.max(1, r.width), y: 1 - y / Math.max(1, r.height), inside: x >= 0 && y >= 0 && x <= r.width && y <= r.height }
  }
  const onMove = (e: PointerEvent) => {
    const at = locate(e)
    // Coming back in after a while: the light starts where the pointer is instead of sliding over.
    if (at.inside && !target.seen && spot.glow < 0.05) {
      spot.x = tail.x = at.x
      spot.y = tail.y = at.y
    }
    target.x = at.x
    target.y = at.y
    target.inside = target.seen = at.inside
  }
  const onDown = (e: PointerEvent) => {
    if (o.clickWave === false || still || e.button !== 0) return
    if (e.target instanceof Element && e.target.closest('a, button, input, textarea, select, label, [role="button"]')) return
    if (!locate(e).inside) return
    rush = Math.min(1.4, rush + 0.9)
    pulses.push(clock)
    if (pulses.length > PULSES) pulses.shift()
  }
  const onLeave = () => {
    target.inside = target.seen = false
  }
  const onVisibility = () => wake()
  const onLost = (e: Event) => {
    e.preventDefault()
    alive = false
    cancelAnimationFrame(raf)
  }

  const sizes = new ResizeObserver(resize)
  sizes.observe(box)
  const seen = new IntersectionObserver((entries) => {
    shown = entries.some((en) => en.isIntersecting)
    wake()
  })
  seen.observe(box)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  document.documentElement.addEventListener('pointerleave', onLeave)
  document.addEventListener('visibilitychange', onVisibility)
  canvas.addEventListener('webglcontextlost', onLost)
  resize()
  wake()

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    sizes.disconnect()
    seen.disconnect()
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerdown', onDown)
    document.documentElement.removeEventListener('pointerleave', onLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onLost)
    if (!gl.isContextLost()) {
      gl.deleteVertexArray(vao)
      gl.deleteProgram(prog.program)
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
