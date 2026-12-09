/*
  The floor grid behind the sections: square cells on a plane tilted away from the viewer, drifting
  slowly upwards. Cells light up in white around the pointer and fade out behind it; a click sends a
  ring of light across the floor; the grid unrolls from the middle the first time it is shown.
  Written for Snipr (WebGL 2, no library).

  - One fragment shader works out, for each pixel, where it lands on the floor (inverse perspective),
    then draws the lines with an exact box-filtered coverage, so they stay crisp and never shimmer.
  - The light left by the pointer lives in a tiny 64 x 64 texture indexed by cell (wrapping around):
    the CPU decays and stamps it, the shader reads it. Clicks and the reveal are computed in the shader.
  - At most 60 frames a second, nothing drawn while paused, hidden, or in a background tab.
*/

import { fitCanvas, fullscreenProgram, MIN_FRAME_MS } from './gl'

export interface FloorOptions {
  /** Side of a cell on the floor, in CSS pixels (at the depth of the middle of the window). */
  cellSize: number
  /** Tilt of the floor, in degrees (0 = flat, facing the viewer). */
  tilt: number
  /** Upward drift, in CSS pixels per second on the floor. */
  speed: number
  lineColor: string
  lightColor: string
  /** Line width on the floor, in CSS pixels. */
  lineWidth: number
  /** Radius of the light around the pointer, in cells. */
  radius: number
  /** Seconds for the light to fade behind the pointer. */
  trail: number
  /** Halo around lit lines (0 to 1). */
  glow: number
}

const LIGHT = 64 // light map size, in cells (wraps around)
const RINGS = 6

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uCenter;      // middle of the window, buffer pixels (y down)
uniform float uFocal;      // perspective distance, buffer pixels
uniform vec2 uTilt;        // cos, sin of the tilt
uniform float uRatio;      // buffer pixels per CSS pixel
uniform float uCell;       // cell size, CSS pixels
uniform float uScroll;     // drift, CSS pixels on the floor
uniform float uHalf;       // half the line width, CSS pixels
uniform vec3 uLine;
uniform vec3 uLight;
uniform float uGlow;
uniform float uTime;
uniform float uReveal;     // radius of the reveal, CSS pixels on the floor (huge once done)
uniform vec4 uRing[${RINGS}];  // x, y: cell of the click, z: start time, w: reach in cells
uniform int uRings;        // how many rings are live
uniform bool uAnyLight;    // false: nothing is lit, skip the light lookups
uniform highp sampler2D uLit;
out vec4 fragColor;

// Light of one cell: left by the pointer, from a click ring, or on the reveal front.
float lightOf(ivec2 cell, vec2 middle) {
  ivec2 slot = ivec2(cell.x & ${LIGHT - 1}, cell.y & ${LIGHT - 1});
  float v = texelFetch(uLit, slot, 0).r;
  vec2 c = vec2(cell) + 0.5;
  for (int k = 0; k < uRings; k++) {
    vec4 r = uRing[k];
    float ring = floor(length(c - r.xy) + 0.5);
    float t = (uTime - r.z - ring * 0.055) / 0.085;
    if (t < -3.0) continue;
    v = max(v, exp(-t * t) * max(0.0, 1.0 - ring / r.w));
  }
  float front = uReveal - length(c * uCell - middle);
  if (front >= 0.0 && uReveal < 1e5) v = max(v, 0.85 * exp(-pow(front / (uCell * 1.4), 2.0)));
  return v;
}

// Share of a pixel of width w covered by a line of half width h at distance d (box filter).
float cover(float d, float w, float h) {
  return clamp(min(d + 0.5 * w, h) - max(d - 0.5 * w, -h), 0.0, w) / w;
}

void main() {
  // Where this pixel lands on the floor, in CSS pixels from the middle of the window.
  vec2 s = gl_FragCoord.xy - uCenter;
  s.y = -s.y;                                   // y down, like the page
  float below = uFocal * uTilt.x + s.y * uTilt.y;
  if (below <= 0.0) { fragColor = vec4(0.0); return; }   // above the horizon
  float v = s.y * uFocal / below;
  float depth = (uFocal - v * uTilt.y) / uFocal;          // 1 in the middle, more further away
  vec2 floorPos = vec2(s.x * depth, v) / uRatio;          // CSS pixels on the floor
  vec2 middle = vec2(0.0, uScroll);                        // where the reveal starts
  vec2 world = floorPos + vec2(0.0, uScroll);

  vec2 g = world / uCell;
  ivec2 cell = ivec2(floor(g));
  vec2 f = g - floor(g);
  vec2 foot = fwidth(world);                               // floor size of this pixel

  // Nearest vertical and horizontal line, their distance and the cell on the other side of each.
  float sideX = f.x < 0.5 ? -1.0 : 1.0;
  float sideY = f.y < 0.5 ? -1.0 : 1.0;
  vec2 dist = min(f, 1.0 - f) * uCell;
  float lineX = cover(dist.x, max(foot.x, 1e-3), uHalf);
  float lineY = cover(dist.y, max(foot.y, 1e-3), uHalf);
  float line = max(lineX, lineY);

  float litX = 0.0;
  float litY = 0.0;
  if (uAnyLight) {
    float here = lightOf(cell, middle);
    litX = max(here, lightOf(cell + ivec2(int(sideX), 0), middle));
    litY = max(here, lightOf(cell + ivec2(0, int(sideY)), middle));
  }

  // The reveal: lines only inside the circle, fading at its edge.
  float shown = 1.0;
  if (uReveal < 1e5) shown = 1.0 - smoothstep(uReveal * 0.82, uReveal, length(world - middle));

  float lit = max(lineX * litX, lineY * litY);
  vec3 col = uLine * line * shown;
  col = mix(col, uLight, clamp(lit * 0.85, 0.0, 1.0));
  // Halo: soft light on both sides of a lit line, a few pixels wide on screen.
  vec2 px = dist / max(foot, vec2(1e-3)) / uRatio;        // distance in CSS pixels on screen
  float halo = litX * exp(-px.x * px.x / 12.0) + litY * exp(-px.y * px.y / 12.0);
  col += uLight * uGlow * 0.3 * halo;

  // Very far away (only on very tall windows), the floor fades out.
  float fade = 1.0 - smoothstep(2.0, 2.5, depth);
  fragColor = vec4(col * fade, 1.0);
}`

const UNIFORMS = [
  'uCenter',
  'uFocal',
  'uTilt',
  'uRatio',
  'uCell',
  'uScroll',
  'uHalf',
  'uLine',
  'uLight',
  'uGlow',
  'uTime',
  'uReveal',
  'uRing',
  'uRings',
  'uAnyLight',
  'uLit',
] as const

function rgb(css: string): [number, number, number] {
  const hex = css.trim().replace(/^#/, '')
  const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex.slice(0, 6)
  if (!/^[0-9a-f]{6}$/i.test(full)) return [0.5, 0.5, 0.5]
  const n = parseInt(full, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export interface Floor {
  setPaused(paused: boolean): void
  stop(): void
}

/** Starts the floor grid in `canvas`, which covers the window. */
export function startFloor(canvas: HTMLCanvasElement, o: FloorOptions, paused: boolean): Floor {
  const none: Floor = { setPaused() {}, stop() {} }
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  })
  if (!gl) return none
  const prog = fullscreenProgram(gl, FRAGMENT, UNIFORMS)
  if (!prog) return none
  const u = prog.at
  const vao = gl.createVertexArray()
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  // Light map: one byte per cell, wrapping every LIGHT cells.
  const lit = new Float32Array(LIGHT * LIGHT)
  const bytes = new Uint8Array(LIGHT * LIGHT)
  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LIGHT, LIGHT, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  let litCount = 0

  const cos = Math.cos((o.tilt * Math.PI) / 180)
  const sin = Math.sin((o.tilt * Math.PI) / 180)
  const line = rgb(o.lineColor)
  const light = rgb(o.lightColor)
  const rings: { x: number; y: number; t: number; reach: number }[] = []
  const ringData = new Float32Array(RINGS * 4)

  let width = 1
  let height = 1
  let ratio = 1
  let focal = 1
  let time = 0
  let scroll = 0
  let reveal = still ? Infinity : 0 // seconds since the grid was first unpaused
  let started = false
  // Pointer on the floor (CSS px, drift included), and the light that follows it.
  const pointer = { x: 0, y: 0, on: false }
  const spot = { x: 0, y: 0, power: 0 }

  let raf = 0
  let last = 0
  let drawnAt = 0
  let alive = true
  let hold = paused

  /** Floor position of a point of the window (CSS px), or null above the horizon. */
  const toFloor = (cx: number, cy: number): [number, number] | null => {
    const sx = cx - width / 2
    const sy = cy - height / 2
    const f = focal / ratio
    const below = f * cos + sy * sin
    if (below <= f * 0.05) return null
    const v = (sy * f) / below
    const depth = (f - v * sin) / f
    return [sx * depth, v + scroll]
  }

  const revealRadius = () => {
    if (!Number.isFinite(reveal)) return 1e6
    const reach = Math.hypot(width, height) * 0.75
    const r = reveal * reach * 1.8
    return r > reach * 1.4 ? 1e6 : r
  }

  const draw = () => {
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(prog.program)
    gl.bindVertexArray(vao)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(u.uLit, 0)
    gl.uniform2f(u.uCenter, canvas.width / 2, canvas.height / 2)
    gl.uniform1f(u.uFocal, focal)
    gl.uniform2f(u.uTilt, cos, sin)
    gl.uniform1f(u.uRatio, ratio)
    gl.uniform1f(u.uCell, o.cellSize)
    gl.uniform1f(u.uScroll, scroll)
    gl.uniform1f(u.uHalf, o.lineWidth / 2)
    gl.uniform3f(u.uLine, line[0], line[1], line[2])
    gl.uniform3f(u.uLight, light[0], light[1], light[2])
    gl.uniform1f(u.uGlow, o.glow)
    gl.uniform1f(u.uTime, time)
    gl.uniform1f(u.uReveal, revealRadius())
    ringData.fill(0)
    rings.forEach((r, k) => ringData.set([r.x, r.y, r.t, r.reach], k * 4))
    gl.uniform4fv(u.uRing, ringData)
    gl.uniform1i(u.uRings, rings.length)
    gl.uniform1i(u.uAnyLight, litCount > 0 || rings.length > 0 || revealRadius() < 1e5 ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** Decays the light left by the pointer and adds the light around it. */
  const stamp = (dt: number) => {
    if (litCount === 0 && spot.power < 0.01) return
    const fade = Math.exp(-dt / Math.max(0.05, o.trail))
    litCount = 0
    for (let k = 0; k < lit.length; k++) {
      if (lit[k] === 0) continue
      const next = lit[k] * fade
      lit[k] = next < 0.004 ? 0 : next
      if (lit[k]) litCount++
    }
    if (spot.power >= 0.01) {
      const size = o.cellSize
      const reach = Math.max(0.5, o.radius) * size
      const ci = Math.floor(spot.x / size)
      const cj = Math.floor(spot.y / size)
      const span = Math.ceil(o.radius) + 1
      for (let i = ci - span; i <= ci + span; i++) {
        for (let j = cj - span; j <= cj + span; j++) {
          const d = Math.hypot((i + 0.5) * size - spot.x, (j + 0.5) * size - spot.y)
          let v = smooth(reach, reach * 0.15, d)
          if (i === ci && j === cj) v = 1
          v *= spot.power
          const k = (j & (LIGHT - 1)) * LIGHT + (i & (LIGHT - 1))
          if (v > lit[k]) {
            if (!lit[k]) litCount++
            lit[k] = v
          }
        }
      }
    }
    for (let k = 0; k < lit.length; k++) bytes[k] = Math.round(lit[k] * 255)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LIGHT, LIGHT, gl.RED, gl.UNSIGNED_BYTE, bytes)
  }

  const step = (dt: number) => {
    if (client) aim() // the floor drifts under a still mouse: keep the light under it
    time += dt
    if (!still) {
      scroll += o.speed * dt
      if (Number.isFinite(reveal)) reveal += dt
    }
    // The light chases the pointer with a little lag, and fades in or out as it enters or leaves.
    spot.power += ((pointer.on ? 1 : 0) - spot.power) * (1 - Math.exp(-dt * (pointer.on ? 10 : 5)))
    const k = 1 - Math.exp(-dt / 0.07)
    spot.x += (pointer.x - spot.x) * k
    spot.y += (pointer.y - spot.y) * k
    stamp(dt)
    const end = (r: (typeof rings)[number]) => time - r.t > r.reach * 0.055 + 0.4
    while (rings.length && end(rings[0])) rings.shift()
  }

  const frame = (now: number) => {
    raf = 0
    if (!alive || hold || document.hidden) return
    raf = requestAnimationFrame(frame)
    if (now - drawnAt < MIN_FRAME_MS) return
    drawnAt = now
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
    last = now
    if (!started) {
      started = true
      reveal = still ? Infinity : 0
    }
    step(dt)
    draw()
  }

  const wake = () => {
    if (!raf && alive && !hold && !document.hidden) {
      last = 0
      raf = requestAnimationFrame(frame)
    }
  }

  const resize = () => {
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    ratio = fitCanvas(canvas, width, height, 4e6)
    focal = Math.max(width, height) * 1.25 * ratio
    if (!hold) draw()
  }

  // The pointer on the floor; the point under it scrolls with the floor even if the mouse stays still.
  let client: [number, number] | null = null
  const aim = () => {
    const at = client ? toFloor(client[0], client[1]) : null
    if (at && !pointer.on && spot.power < 0.02) {
      spot.x = at[0]
      spot.y = at[1]
    }
    pointer.on = at !== null
    if (at) {
      pointer.x = at[0]
      pointer.y = at[1]
    }
  }
  const onMove = (e: PointerEvent) => {
    client = [e.clientX, e.clientY]
    aim()
  }
  const onLeave = () => {
    client = null
    pointer.on = false
  }
  const onDown = (e: PointerEvent) => {
    if (hold || still) return
    const at = toFloor(e.clientX, e.clientY)
    if (!at) return
    rings.push({
      x: at[0] / o.cellSize,
      y: at[1] / o.cellSize,
      t: time,
      reach: (Math.hypot(width, height) * 1.6) / o.cellSize,
    })
    if (rings.length > RINGS) rings.shift()
  }
  const onVisibility = () => wake()
  const onLost = (e: Event) => {
    e.preventDefault()
    alive = false
    cancelAnimationFrame(raf)
  }

  const sizes = new ResizeObserver(resize)
  sizes.observe(canvas)
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  document.documentElement.addEventListener('pointerleave', onLeave)
  window.addEventListener('blur', onLeave)
  document.addEventListener('visibilitychange', onVisibility)
  canvas.addEventListener('webglcontextlost', onLost)
  resize()
  wake()

  return {
    setPaused(p) {
      hold = p
      if (!p) wake()
    },
    stop() {
      alive = false
      cancelAnimationFrame(raf)
      sizes.disconnect()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('blur', onLeave)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('webglcontextlost', onLost)
      if (!gl.isContextLost()) {
        gl.deleteTexture(tex)
        gl.deleteVertexArray(vao)
        gl.deleteProgram(prog.program)
      }
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
