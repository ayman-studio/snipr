/**
 * The Snipr mark in real-time 3D: a strip of film in brushed metal that ripples like a wave, and
 * that the pointer cuts wherever it passes. Plain WebGL 1, no library (the whole thing is a few
 * kilobytes).
 *
 * The strip is built flat (perforations are real holes, the frames are a glossy black inlay drawn in
 * the fragment shader) and the wave is applied in the vertex shader, so it costs nothing on the CPU.
 * Shading is faked, not physically based: a procedural studio environment blurred along the brush
 * direction, plus one anisotropic glint.
 *
 * The strip turns towards the pointer. When the pointer comes onto it, the strip is cut right there,
 * along the gesture whatever its direction (across the strip, along its length, at any slant): the
 * pieces come apart, then glue themselves back a moment later. A tap cuts too. The mesh is only rebuilt when a cut appears or heals, never per frame. It
 * only listens on `window`, so it never takes a click or a drop from the page. It stops drawing when
 * the tab is hidden or the canvas is off screen, draws a single still frame (cut like the flat logo)
 * under `prefers-reduced-motion`, and the returned function frees everything (the hero unmounts when
 * the editor opens).
 */

type V2 = [number, number]
type Mat4 = Float32Array

/** A cut through the strip: the whole line through (px, py) along the unit direction (dx, dy). */
interface Cut {
  px: number
  py: number
  dx: number
  dy: number
  /** 0 when the two sides are glued, 1 when they are fully apart. */
  open: number
  speed: number
  /** How far this cut moves its two sides, set once when it is made: it never changes after. */
  size: number
  /** The cut stays open until this time (seconds), then glues itself back. Negative: not started. */
  until: number
}

/** One side of a cut: 1 on the right of its direction, -1 on the left. */
interface Bound {
  cut: Cut
  side: number
}

// The flat strip, x along its length and y across. Everything sits on a grid of STEP along x, fine
// enough for the wave: a perforation is 4 steps wide every 8 steps, a frame every 32 steps.
const STEP = 0.045
const HALF_STEPS = 49
const END = HALF_STEPS * STEP
const HALF_WIDTH = 0.62
const HALF_THICKNESS = 0.022
const HOLE_Y = 0.46
const HOLE_HALF_Y = 0.065
const YS = [-HALF_WIDTH, -HOLE_Y - HOLE_HALF_Y, -HOLE_Y + HOLE_HALF_Y, -0.2, 0, 0.2, HOLE_Y - HOLE_HALF_Y, HOLE_Y + HOLE_HALF_Y, HALF_WIDTH]

// The direction of the cut in the flat logo: the strip shows up cut that way, and a tap cuts that way.
const LOGO_CUT: V2 = [-0.608, 0.794]
// Past this many open cuts, a new one makes the oldest start gluing itself back.
const MAX_CUTS = 5
// A pass this close to a cut, along it, is the same cut again: it springs back open.
const SAME_CUT = 0.08
// How long a cut stays open, in seconds. Each cut has its own clock.
const HOLD = 1.3
const FIRST_HOLD = 2.2
// What an open cut does to its two sides: move apart, slide along the cut, wave out of step.
const GAP = 0.1
const SLIDE = 0.05
const DRIFT = 0.3
// The direction of a gesture is read over its last pixels.
const TRAIL = 28

const VERT = `
attribute vec3 a_pos;
attribute vec3 a_nrm;
attribute vec3 a_tan;
attribute vec2 a_uv;
uniform mat4 u_model;
uniform mat4 u_viewProj;
uniform vec2 u_offset;
uniform float u_time;
uniform float u_phase;
varying vec3 v_pos;
varying vec3 v_nrm;
varying vec3 v_tan;
varying vec2 v_uv;
varying vec3 v_flat;
void main() {
  // Two waves travelling along the strip, their fronts slightly askew so the strip also twists.
  vec2 p = a_pos.xy + u_offset;
  float a = 1.9 * p.x + 0.55 * p.y - 1.25 * u_time + u_phase;
  float b = 3.3 * p.x - 0.9 * p.y - 2.05 * u_time + 1.7 + u_phase;
  float z = 0.36 * sin(a) + 0.06 * sin(b);
  float zx = 0.684 * cos(a) + 0.198 * cos(b);
  float zy = 0.198 * cos(a) - 0.054 * cos(b);
  vec3 N = normalize(vec3(-zx, -zy, 1.0));
  vec3 T = normalize(vec3(1.0, 0.0, zx));
  vec3 B = cross(N, T);

  vec4 world = u_model * vec4(vec3(p, z) + N * a_pos.z, 1.0);
  v_pos = world.xyz;
  v_nrm = (u_model * vec4(a_nrm.x * T + a_nrm.y * B + a_nrm.z * N, 0.0)).xyz;
  v_tan = (u_model * vec4(a_tan.x * T + a_tan.y * B + a_tan.z * N, 0.0)).xyz;
  v_uv = a_uv;
  v_flat = vec3(a_pos.xy, abs(a_nrm.z));
  gl_Position = u_viewProj * world;
}
`

const FRAG = `
precision highp float;
uniform vec3 u_cam;
uniform float u_seed;
varying vec3 v_pos;
varying vec3 v_nrm;
varying vec3 v_tan;
varying vec2 v_uv;
varying vec3 v_flat;

float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}

// A studio: dark floor, grey ceiling, a bright horizon band, a big soft box up left behind the
// viewer, a strip light on the right, a rim light behind, a bounce card low on the left.
vec3 env(vec3 r) {
  vec3 c = mix(vec3(0.02), vec3(0.26), smoothstep(-0.4, 0.9, r.y));
  c += vec3(0.55) * exp(-pow((r.y - 0.12) * 5.0, 2.0));
  c += vec3(1.8) * smoothstep(0.78, 0.98, dot(r, normalize(vec3(-0.45, 0.45, 0.77))));
  c += vec3(1.1) * smoothstep(0.90, 0.99, dot(r, normalize(vec3(0.95, 0.1, 0.3))));
  c += vec3(0.7) * smoothstep(0.70, 0.96, dot(r, normalize(vec3(0.1, 0.8, -0.6))));
  c += vec3(0.5) * smoothstep(0.6, 0.97, dot(r, normalize(vec3(-0.6, -0.1, 0.8))));
  return c;
}

void main() {
  vec3 n = normalize(v_nrm);
  vec3 t = normalize(v_tan - n * dot(v_tan, n));
  vec3 b = cross(n, t);
  vec3 v = normalize(u_cam - v_pos);
  // Lights are treated as close: the reflected ray leans with the position, so a flat area shows a
  // gradient instead of one flat tone.
  vec3 lean = v_pos * 0.3;

  // Brush marks: fine lines across the brush direction, broken up a little along it.
  float s = vn(vec2(v_uv.x * 3.0, v_uv.y * 240.0 + u_seed)) * 0.5 + vn(vec2(v_uv.x * 0.9, v_uv.y * 60.0 - u_seed)) * 0.5;
  vec3 nb = normalize(n + b * (s - 0.5) * 0.04);

  // Brushed metal smears reflections across the grooves: average the environment over normals
  // tilted along b.
  vec3 acc = vec3(0.0);
  for (int i = -3; i <= 3; i++) {
    acc += env(normalize(reflect(-v, normalize(nb + b * (float(i) / 3.0) * 0.32)) + lean));
  }
  acc /= 7.0;

  // One sharp anisotropic glint (Ward), stretched across the grooves.
  vec3 l = normalize(vec3(-0.4, 0.6, 0.7));
  vec3 h = normalize(l + v);
  float nl = max(dot(nb, l), 0.0);
  float nv = max(dot(nb, v), 1e-3);
  float ht = dot(h, t) / 0.10;
  float hb = dot(h, b) / 0.45;
  float spec = nl * exp(-2.0 * (ht * ht + hb * hb) / (1.0 + max(dot(h, nb), 0.0))) / (4.0 * 3.1416 * 0.045 * sqrt(max(nl * nv, 1e-4)));

  vec3 base = vec3(0.74, 0.75, 0.78);
  vec3 f = base + (1.0 - base) * pow(1.0 - nv, 5.0);
  vec3 c = f * acc * (0.86 + 0.28 * s) + base * spec * 0.35 + vec3(0.012);

  // The frames: rounded rectangles of glossy black glass set in the metal, on both faces.
  if (v_flat.z > 0.5) {
    vec2 q = abs(vec2(mod(v_flat.x + 0.72, 1.44) - 0.72, v_flat.y)) - vec2(0.53, 0.2);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.07;
    float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 glass = env(normalize(reflect(-v, n) + lean)) * fresnel + vec3(0.008);
    c = mix(c, glass, smoothstep(0.012, -0.012, d));
    // A thin bright bevel where the metal meets the glass.
    c += vec3(0.1) * smoothstep(0.03, 0.0, abs(d - 0.012));
  }

  // Filmic tone map, then gamma.
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`

export function startFilm3D(canvas: HTMLCanvasElement, onReady: () => void, onFail: () => void): () => void {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' })
  if (!gl) {
    onFail()
    return () => {}
  }

  const program = link(gl, VERT, FRAG)
  if (!program) {
    onFail()
    return () => {}
  }

  const loc = {
    pos: gl.getAttribLocation(program, 'a_pos'),
    nrm: gl.getAttribLocation(program, 'a_nrm'),
    tan: gl.getAttribLocation(program, 'a_tan'),
    uv: gl.getAttribLocation(program, 'a_uv'),
    model: gl.getUniformLocation(program, 'u_model'),
    viewProj: gl.getUniformLocation(program, 'u_viewProj'),
    cam: gl.getUniformLocation(program, 'u_cam'),
    seed: gl.getUniformLocation(program, 'u_seed'),
    offset: gl.getUniformLocation(program, 'u_offset'),
    time: gl.getUniformLocation(program, 'u_time'),
    phase: gl.getUniformLocation(program, 'u_phase'),
  }

  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0, 0, 0, 0)

  const DIST = 7
  const FOV = (30 * Math.PI) / 180
  gl.uniform3f(loc.cam, 0, 0, DIST)
  // One brush pattern for the whole strip, so nothing jumps when it is cut or glued back.
  gl.uniform1f(loc.seed, 0)

  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

  // The strip shows up cut like the flat logo, then glues itself back: a hint that it can be cut.
  // Without motion it simply stays cut, a little open.
  const cuts: Cut[] = [{ px: 0, py: 0, dx: LOGO_CUT[0], dy: LOGO_CUT[1], open: reduce ? 0.3 : 0, speed: 0, size: 1, until: reduce ? Infinity : -1 }]
  // One mesh per piece of strip. `sides` says on which side of each cut the piece is.
  const pieces: { buffer: WebGLBuffer | null; count: number; sides: number[] }[] = []
  let stale = true

  function rebuild() {
    stale = false
    const cells = splitStrip(cuts)
    cells.forEach((cell, k) => {
      const data = filmPiece(cell.poly, cell.bounds)
      const piece = pieces[k] ?? (pieces[k] = { buffer: gl!.createBuffer(), count: 0, sides: [] })
      gl!.bindBuffer(gl!.ARRAY_BUFFER, piece.buffer)
      gl!.bufferData(gl!.ARRAY_BUFFER, data, gl!.DYNAMIC_DRAW)
      piece.count = data.length / 11
      piece.sides = cell.sides
    })
    for (const extra of pieces.splice(cells.length)) gl!.deleteBuffer(extra.buffer)
  }

  // Springs: current values ease towards their targets.
  // At rest the strip faces straight ahead, so it turns as far to the right as to the left.
  const BASE_YAW = 0
  const BASE_PITCH = 0.3
  const TURN = 0.55
  const NOD = 0.35
  const ROLL = 0.3
  const state = { yaw: BASE_YAW, pitch: BASE_PITCH }
  const target = { yaw: BASE_YAW, pitch: BASE_PITCH }
  // What the last frame was drawn with: the pointer is located on the strip as it is on screen.
  let shownModel: Mat4 | null = null
  let shownTime = 0

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl!.viewport(0, 0, w, h)
    gl!.uniformMatrix4fv(loc.viewProj, false, mul(perspective(FOV, w / h, 0.5, 20), translation(0, 0, -DIST)))
  }

  function draw(time: number) {
    const idleYaw = reduce ? 0 : Math.sin(time * 0.4) * 0.1
    const idlePitch = reduce ? 0 : Math.sin(time * 0.29 + 1) * 0.05
    const model = mul(rotationX(state.pitch + idlePitch), mul(rotationY(state.yaw + idleYaw), rotationZ(ROLL)))
    shownModel = model
    shownTime = reduce ? 0.9 : time % 1000
    if (stale) rebuild()

    gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT)
    gl!.uniformMatrix4fv(loc.model, false, model)
    gl!.uniform1f(loc.time, shownTime)
    pieces.forEach((piece) => {
      // Every open cut pushes the pieces on its right one way and the pieces on its left the other.
      let x = 0
      let y = 0
      let phase = 0
      cuts.forEach((cut, i) => {
        const open = piece.sides[i] * Math.max(cut.open, 0) * cut.size
        x += open * (GAP * cut.dy + SLIDE * cut.dx)
        y += open * (SLIDE * cut.dy - GAP * cut.dx)
        phase += open * DRIFT
      })
      gl!.uniform2f(loc.offset, x, y)
      gl!.uniform1f(loc.phase, phase)
      gl!.bindBuffer(gl!.ARRAY_BUFFER, piece.buffer)
      bindAttrib(gl!, loc.pos, 3, 0)
      bindAttrib(gl!, loc.nrm, 3, 3)
      bindAttrib(gl!, loc.tan, 3, 6)
      bindAttrib(gl!, loc.uv, 2, 9)
      gl!.drawArrays(gl!.TRIANGLES, 0, piece.count)
    })
  }

  /** Opens the fresh cuts with a snap and a little bounce, glues the old ones back, softly. */
  function animateCuts(t: number, dt: number) {
    for (let i = cuts.length - 1; i >= 0; i--) {
      const cut = cuts[i]
      if (cut.until < 0) cut.until = t + FIRST_HOLD
      const goal = t < cut.until ? 1 : 0
      const stiffness = goal ? 170 : 38
      const damping = goal ? 15 : 12.5
      for (let left = dt; left > 0; left -= 1 / 120) {
        const h = Math.min(left, 1 / 120)
        cut.speed += ((goal - cut.open) * stiffness - cut.speed * damping) * h
        cut.open += cut.speed * h
      }
      // Glued back: the cut is gone and its two sides become one piece again.
      if (!goal && cut.open < 0.004) {
        cuts.splice(i, 1)
        stale = true
      }
    }
  }

  let raf = 0
  let last = 0
  let visible = true
  let alive = true
  let readySent = false

  function frame(now: number) {
    raf = 0
    const t = now / 1000
    const dt = last ? Math.min(t - last, 0.1) : 0
    last = t
    const k = 1 - Math.exp(-dt * 5)
    state.yaw += (target.yaw - state.yaw) * k
    state.pitch += (target.pitch - state.pitch) * k
    animateCuts(t, dt)
    resize()
    draw(t)
    if (!readySent) {
      readySent = true
      onReady()
    }
    schedule()
  }

  function schedule() {
    if (!raf && alive && visible && !document.hidden && !reduce) raf = requestAnimationFrame(frame)
  }

  function drawStill() {
    resize()
    draw(0)
    if (!readySent) {
      readySent = true
      onReady()
    }
  }

  /**
   * Where a point of the window lands on the flat strip, following the wave as it is on screen.
   * With `flat`, the wave is left out: the point is taken on the plane the strip waves around.
   */
  function onStrip(clientX: number, clientY: number, rect: DOMRect, flat = false): V2 | null {
    const m = shownModel
    if (!m || !rect.width || !rect.height) return null
    const tan = Math.tan(FOV / 2)
    const ray = [(((clientX - rect.left) / rect.width) * 2 - 1) * tan * (rect.width / rect.height), (1 - ((clientY - rect.top) / rect.height) * 2) * tan, -1]
    // The model only rotates: its transpose brings the camera and the ray into the strip's space.
    const from = [m[2] * DIST, m[6] * DIST, m[10] * DIST]
    const dir = [0, 1, 2].map((i) => m[i * 4] * ray[0] + m[i * 4 + 1] * ray[1] + m[i * 4 + 2] * ray[2])
    if (Math.abs(dir[2]) < 1e-4) return null
    let x = 0
    let y = 0
    let z = 0
    for (let i = flat ? 3 : 0; i < 4; i++) {
      const s = (z - from[2]) / dir[2]
      x = from[0] + dir[0] * s
      y = from[1] + dir[1] * s
      z = 0.36 * Math.sin(1.9 * x + 0.55 * y - 1.25 * shownTime) + 0.06 * Math.sin(3.3 * x - 0.9 * y - 2.05 * shownTime + 1.7)
    }
    return [x, y]
  }

  // A point that follows the pointer from TRAIL pixels behind: from there to the pointer is the gesture.
  let trail: V2 | null = null
  let lastSpot: V2 | null = null
  let lastMove = 0
  // One cut per pass: the strip is cut where the pointer comes onto it, not again while it stays on it.
  let onIt = false

  function slice(e: PointerEvent, rect: DOMRect) {
    const now = performance.now() / 1000
    const spot: V2 = [e.clientX, e.clientY]
    const tap = e.type === 'pointerdown' && e.pointerType !== 'mouse'
    if (tap) onIt = false
    if (!trail || tap) trail = spot
    const lag = Math.hypot(spot[0] - trail[0], spot[1] - trail[1])
    if (lag > TRAIL) trail = [spot[0] - ((spot[0] - trail[0]) * TRAIL) / lag, spot[1] - ((spot[1] - trail[1]) * TRAIL) / lag]
    // A tap or a pointer that barely moved has no direction.
    const gesture: V2 | null = lag > 6 ? [spot[0] - trail[0], spot[1] - trail[1]] : null

    // A quick gesture jumps over the strip between two events: walk the path it took.
    const from = lastSpot && !tap && now - lastMove < 0.1 ? lastSpot : spot
    lastSpot = spot
    lastMove = now
    const steps = clamp(Math.ceil(Math.hypot(spot[0] - from[0], spot[1] - from[1]) / 14), 1, 10)
    for (let i = 1; i <= steps; i++) passAt(from[0] + ((spot[0] - from[0]) * i) / steps, from[1] + ((spot[1] - from[1]) * i) / steps, gesture, rect, now)
  }

  /** The pointer is at this point of the window: cuts the strip if it just came onto it. */
  function passAt(clientX: number, clientY: number, gesture: V2 | null, rect: DOMRect, now: number) {
    const p = onStrip(clientX, clientY, rect)
    if (!p || Math.abs(p[1]) > HALF_WIDTH || Math.abs(p[0]) > END) {
      onIt = false
      return
    }
    const entering = !onIt
    onIt = true

    if (!entering) return

    // The cut goes through the pointer, along the gesture as it lies on the strip: across it, along
    // its length or at any slant. Without a direction, it is slanted like the logo's.
    // The direction is read on the plane the strip waves around, not on the slope of the wave under
    // the pointer: that way the whole cut lies along the gesture on screen, not just its first bit.
    let dir: V2 = LOGO_CUT
    const head = gesture && onStrip(clientX, clientY, rect, true)
    const back = gesture && onStrip(clientX - gesture[0], clientY - gesture[1], rect, true)
    const reach = head && back ? Math.hypot(head[0] - back[0], head[1] - back[1]) : 0
    if (head && back && reach > 1e-4) {
      const sign = head[1] - back[1] < 0 ? -1 : 1
      dir = [(sign * (head[0] - back[0])) / reach, (sign * (head[1] - back[1])) / reach]
    }
    // Cut again right along a cut that is still there: that one springs back open.
    const same = cuts.find((cut) => Math.abs(across({ cut, side: 1 }, p)) < SAME_CUT && (!reach || Math.abs(cut.dx * dir[0] + cut.dy * dir[1]) > 0.9))
    if (same) {
      same.until = now + HOLD
      same.speed += 4
      return
    }

    // Every cut lives on its own: a new one never moves, resets or closes the others. Only past the
    // limit does the oldest start gluing itself back, at its usual pace. A cut made while others are
    // open is a little smaller, so that the pieces stay in the picture.
    const open = cuts.filter((cut) => cut.until > now)
    if (cuts.length >= MAX_CUTS + 3) return
    if (open.length >= MAX_CUTS) open.reduce((oldest, cut) => (cut.until < oldest.until ? cut : oldest)).until = now
    cuts.push({ px: p[0], py: p[1], dx: dir[0], dy: dir[1], open: 0, speed: 5, size: 1 / (1 + 0.3 * Math.min(open.length, MAX_CUTS - 1)), until: now + HOLD })
    stale = true
  }

  function onPointer(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    // The strip looks at the pointer: neutral when the pointer is on it, a full turn at the far
    // edge of the window, whichever side that is.
    const px = clamp((e.clientX - cx) / Math.max(cx, window.innerWidth - cx, 1), -1, 1)
    const py = clamp((e.clientY - cy) / Math.max(cy, window.innerHeight - cy, 1), -1, 1)
    target.yaw = BASE_YAW + px * TURN
    target.pitch = BASE_PITCH + py * NOD
    slice(e, rect)
  }

  function onLeave() {
    target.yaw = BASE_YAW
    target.pitch = BASE_PITCH
    onIt = false
  }

  /** A finger that lifts leaves no pointer behind: the strip turns back to its resting pose. */
  function onLift(e: PointerEvent) {
    if (e.pointerType !== 'mouse') onLeave()
  }

  function onVisibility() {
    if (document.hidden) {
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
    } else schedule()
  }

  function onLost(e: Event) {
    e.preventDefault()
    alive = false
    cancelAnimationFrame(raf)
    onFail()
  }

  const intersection = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting
    if (!visible) {
      cancelAnimationFrame(raf)
      raf = 0
      last = 0
    } else schedule()
  })
  intersection.observe(canvas)
  canvas.addEventListener('webglcontextlost', onLost)

  let resizeObserver: ResizeObserver | undefined
  if (reduce) {
    resizeObserver = new ResizeObserver(drawStill)
    resizeObserver.observe(canvas)
    drawStill()
  } else {
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onPointer, { passive: true })
    window.addEventListener('pointerup', onLift, { passive: true })
    window.addEventListener('pointercancel', onLift, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
    document.addEventListener('visibilitychange', onVisibility)
    schedule()
  }

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    intersection.disconnect()
    resizeObserver?.disconnect()
    window.removeEventListener('pointermove', onPointer)
    window.removeEventListener('pointerdown', onPointer)
    window.removeEventListener('pointerup', onLift)
    window.removeEventListener('pointercancel', onLift)
    document.documentElement.removeEventListener('pointerleave', onLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onLost)
    for (const p of pieces) gl.deleteBuffer(p.buffer)
    gl.deleteProgram(program)
  }
}

// ---- Geometry ----------------------------------------------------------------------------------

/** How far a point is on the bound's side of its cut (negative: on the other side). */
function across(b: Bound, p: V2): number {
  return b.side * ((p[0] - b.cut.px) * b.cut.dy - (p[1] - b.cut.py) * b.cut.dx)
}

/** Where the segment from p to q meets the cut. */
function meet(b: Bound, p: V2, q: V2): V2 {
  const t = across(b, p) / (across(b, p) - across(b, q))
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
}

/** The part of a convex polygon on the bound's side of its cut. */
function clip(poly: V2[], b: Bound): V2[] {
  const res: V2[] = []
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    const inside = across(b, p) >= 0
    if (inside) res.push(p)
    if (inside !== across(b, q) >= 0) res.push(meet(b, p, q))
  })
  return res
}

function area(poly: V2[]): number {
  let sum = 0
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    sum += p[0] * q[1] - q[0] * p[1]
  })
  return Math.abs(sum) / 2
}

/**
 * The pieces the cuts make of the strip. Cuts may run any way and cross each other: every cut splits
 * each piece it goes through. A piece keeps its outline, the cuts that shaped it, and its side of
 * every cut (also the ones that pass beside it: they push it too).
 */
function splitStrip(cuts: Cut[]): { poly: V2[]; bounds: Bound[]; sides: number[] }[] {
  let cells: { poly: V2[]; bounds: Bound[]; sides: number[] }[] = [
    {
      poly: [
        [-END, -HALF_WIDTH],
        [END, -HALF_WIDTH],
        [END, HALF_WIDTH],
        [-END, HALF_WIDTH],
      ],
      bounds: [],
      sides: [],
    },
  ]
  for (const cut of cuts) {
    const next: typeof cells = []
    for (const cell of cells) {
      const halves = [1, -1].map((side) => ({ side, poly: clip(cell.poly, { cut, side }) }))
      const sizes = halves.map((half) => area(half.poly))
      // A cut that only grazes a piece leaves it whole.
      if (Math.min(...sizes) > 1e-3) for (const half of halves) next.push({ poly: half.poly, bounds: [...cell.bounds, { cut, side: half.side }], sides: [...cell.sides, half.side] })
      else next.push({ ...cell, sides: [...cell.sides, sizes[0] > sizes[1] ? 1 : -1] })
    }
    cells = next
  }
  return cells
}

/**
 * One piece of the flat strip: what the `bounds` leave of it (`poly` is its outline). Interleaved per
 * vertex: position (3, z is the offset along the strip's normal), normal (3), brush tangent (3),
 * uv (2) where u runs along the brush and v across it. All in the flat strip's space: the vertex
 * shader bends them along the wave.
 */
function filmPiece(poly: V2[], bounds: Bound[]): Float32Array {
  const out: number[] = []
  const h = HALF_THICKNESS
  const push = (p: V2, z: number, n: number[], t: number[], uv: number[]) => out.push(p[0], p[1], z, ...n, ...t, ...uv)

  /** The part of a convex polygon that belongs to this piece. */
  const keep = (cell: V2[]): V2[] => {
    for (const b of bounds) if (cell.length) cell = clip(cell, b)
    return cell
  }
  /** The part of a segment that belongs to this piece. */
  const keepSegment = (p: V2, q: V2): [V2, V2] | null => {
    for (const b of bounds) {
      const dp = across(b, p)
      const dq = across(b, q)
      if (dp < 0 && dq < 0) return null
      if (dp < 0) p = meet(b, p, q)
      else if (dq < 0) q = meet(b, p, q)
    }
    return [p, q]
  }
  const isHole = (i: number, j: number) => (j === 1 || j === 6) && [2, 3, 4, 5].includes(((i % 8) + 8) % 8)

  // Only the columns of the grid this piece reaches.
  const xs = poly.map((p) => p[0])
  const first = Math.max(-HALF_STEPS, Math.floor(Math.min(...xs) / STEP))
  const end = Math.min(HALF_STEPS, Math.ceil(Math.max(...xs) / STEP))

  // Both faces, brushed along the strip.
  for (let i = first; i < end; i++)
    for (let j = 0; j < YS.length - 1; j++) {
      if (isHole(i, j)) continue
      const cell = keep([
        [i * STEP, YS[j]],
        [(i + 1) * STEP, YS[j]],
        [(i + 1) * STEP, YS[j + 1]],
        [i * STEP, YS[j + 1]],
      ])
      for (let k = 1; k < cell.length - 1; k++)
        for (const nz of [1, -1]) for (const p of [cell[0], cell[k], cell[k + 1]]) push(p, nz * h, [0, 0, nz], [1, 0, 0], [p[0], p[1]])
    }

  // Edges, brushed along their length: a thin wall between the two faces.
  let row = 0
  const wall = (a: V2, b: V2, n: V2) => {
    const seg = keepSegment(a, b)
    if (!seg) return
    const [p, q] = seg
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (len < 1e-6) return
    const t = [(q[0] - p[0]) / len, (q[1] - p[1]) / len, 0]
    const along = p[0] * t[0] + p[1] * t[1]
    const quad: [V2, number, number][] = [
      [p, h, along],
      [q, h, along + len],
      [q, -h, along + len],
      [p, -h, along],
    ]
    for (const k of [0, 1, 2, 0, 2, 3]) push(quad[k][0], quad[k][1], [n[0], n[1], 0], t, [quad[k][2], quad[k][1] + row * 3.1])
  }

  for (let i = first; i < end; i++) {
    row = 1
    wall([i * STEP, -HALF_WIDTH], [(i + 1) * STEP, -HALF_WIDTH], [0, -1])
    row = 2
    wall([i * STEP, HALF_WIDTH], [(i + 1) * STEP, HALF_WIDTH], [0, 1])
    // Perforations: the two long sides on every step, the two short sides where a hole starts and ends.
    for (const j of [1, 6]) {
      if (!isHole(i, j)) continue
      row = 3
      wall([i * STEP, YS[j]], [(i + 1) * STEP, YS[j]], [0, 1])
      wall([i * STEP, YS[j + 1]], [(i + 1) * STEP, YS[j + 1]], [0, -1])
      if (!isHole(i - 1, j)) wall([i * STEP, YS[j]], [i * STEP, YS[j + 1]], [1, 0])
      if (!isHole(i + 1, j)) wall([(i + 1) * STEP, YS[j]], [(i + 1) * STEP, YS[j + 1]], [-1, 0])
    }
  }
  row = 4
  for (let j = 0; j < YS.length - 1; j++) {
    if (first === -HALF_STEPS) wall([-END, YS[j]], [-END, YS[j + 1]], [-1, 0])
    if (end === HALF_STEPS) wall([END, YS[j]], [END, YS[j + 1]], [1, 0])
  }

  // The cuts themselves. Each wall is split where it leaves a cell of the grid, so that it follows
  // the wave exactly like the faces do, and it skips the perforations it goes through.
  row = 5
  for (const b of bounds) {
    const { px, py, dx, dy } = b.cut
    // The stretch of the cut that borders this piece: inside the strip and inside the other cuts.
    let t0 = -20
    let t1 = 20
    /** Keeps the part of the cut where `at + t * slope` is positive. */
    const limit = (at: number, slope: number) => {
      if (Math.abs(slope) < 1e-9) {
        if (at < 0) t1 = t0 - 1
      } else if (slope > 0) t0 = Math.max(t0, -at / slope)
      else t1 = Math.min(t1, -at / slope)
    }
    limit(px + END, dx)
    limit(END - px, -dx)
    limit(py + HALF_WIDTH, dy)
    limit(HALF_WIDTH - py, -dy)
    for (const o of bounds) if (o !== b) limit(across(o, [px, py]), o.side * (dx * o.cut.dy - dy * o.cut.dx))
    if (t1 - t0 < 1e-5) continue

    const stops = [t0, t1]
    if (Math.abs(dx) > 1e-9) {
      const from = Math.min(px + t0 * dx, px + t1 * dx)
      const to = Math.max(px + t0 * dx, px + t1 * dx)
      for (let i = Math.ceil(from / STEP); i * STEP < to; i++) stops.push((i * STEP - px) / dx)
    }
    if (Math.abs(dy) > 1e-9) for (const y of YS) stops.push((y - py) / dy)
    const cuts = stops.filter((t) => t >= t0 && t <= t1).sort((u, v) => u - v)

    const t = [dx, dy, 0]
    const n = [-b.side * dy, b.side * dx, 0]
    for (let k = 0; k < cuts.length - 1; k++) {
      const ta = cuts[k]
      const tb = cuts[k + 1]
      if (tb - ta < 1e-6) continue
      const mx = px + ((ta + tb) / 2) * dx
      const my = py + ((ta + tb) / 2) * dy
      if (isHole(Math.floor(mx / STEP), YS.findIndex((_, r) => my < YS[r + 1]))) continue
      const pa: V2 = [px + ta * dx, py + ta * dy]
      const pb: V2 = [px + tb * dx, py + tb * dy]
      const quad: [V2, number, number][] = [
        [pa, h, ta],
        [pb, h, tb],
        [pb, -h, tb],
        [pa, -h, ta],
      ]
      for (const q of [0, 1, 2, 0, 2, 3]) push(quad[q][0], quad[q][1], n, t, [quad[q][2], quad[q][1] + row * 3.1])
    }
  }

  return new Float32Array(out)
}

// ---- GL helpers --------------------------------------------------------------------------------

function link(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
  const program = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('Snipr 3D mark:', gl.getShaderInfoLog(shader))
      return null
    }
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Snipr 3D mark:', gl.getProgramInfoLog(program))
    return null
  }
  return program
}

function bindAttrib(gl: WebGLRenderingContext, location: number, size: number, offset: number) {
  if (location < 0) return
  gl.enableVertexAttribArray(location)
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 11 * 4, offset * 4)
}

// ---- Math (column-major 4x4) -------------------------------------------------------------------

function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]
      o[c * 4 + r] = s
    }
  return o
}

function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2)
  const nf = 1 / (near - far)
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0])
}

function translation(x: number, y: number, z: number): Mat4 {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1])
}

function rotationX(a: number): Mat4 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1])
}

function rotationY(a: number): Mat4 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1])
}

function clamp(x: number, a: number, b: number) {
  return Math.min(b, Math.max(a, x))
}

function rotationZ(a: number): Mat4 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
}
