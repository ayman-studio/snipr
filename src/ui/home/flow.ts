/*
  The passage from the hero to the sections under it, driven by the scroll position (no React here:
  styles are written straight to the DOM, once per frame, and only while something moves).

  Three things happen as the hero leaves:
  1. The hero behaves like a sheet of film caught in a wave: its bottom edge undulates, a strip of film
     runs along that edge, and everything on the sheet (headline words, tags, import box...) rides the
     same wave.
  2. The sections come up from behind the sheet, slower than the scroll, and "how it works" grows a
     little as it arrives.
  3. A second strip of film unrolls through "how it works", then waves across the gap before the next
     section, like the logo.

  Nothing here runs for people who asked their system for less motion: the page then scrolls plainly.
*/

const TAU = Math.PI * 2

/** Everything in the hero (and the floating bar) that rides the wave. */
const RIDERS = '.hero-mark, .hero-title .word, .tags li, .hero-sub, .drop-box, .drop-error, .info-bar, .bar .wordmark, .bar .link'

/** How far behind the hero the sections start, as a share of the hero height. */
const DEPTH = 0.5

/** Width of the strip in "how it works", and how far its two rows of perforations sit from its middle. */
const STRIP = 46
const HOLES = 17

interface Rider {
  el: HTMLElement
  /** Middle of the element, in pixels from the left of the window. */
  x: number
  /** Wide elements are stiff planks on the wave: they tilt less than small ones. */
  tilt: number
}

type Point = [number, number]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const px = (v: number) => v.toFixed(1)

/** Starts the transition on the home page. Returns the function that stops it and puts the page back. */
export function mountFlow(home: HTMLElement): () => void {
  const hero = home.querySelector<HTMLElement>('.hero')
  const rest = home.querySelector<HTMLElement>('.hs-wrap')
  const how = home.querySelector<HTMLElement>('#how')
  const edge = home.querySelector<SVGSVGElement>('.home-edge')
  const edgeLine = edge?.querySelector<SVGPathElement>('.film-line')
  const sheen = hero?.querySelector<HTMLElement>('.hero-sheen')
  const sheenBands = sheen?.firstElementChild as HTMLElement | null | undefined
  const ribbon = how?.querySelector<SVGSVGElement>('.hs-ribbon')
  if (!hero || !rest || !how || !edge || !edgeLine) return () => {}

  home.classList.add('has-flow')

  let width = 0
  let viewHeight = 0
  let heroHeight = 0
  let wavelength = 1
  let edgeSwing = 0
  let rideSwing = 0
  let edgeBox = 0
  let edgePad = 0
  let riders: Rider[] = []
  let ribbonLength = 0
  let drawn = -1
  let drawnTarget = 0
  let frame = 0
  let idle = false

  function measure() {
    for (const r of riders) r.el.style.transform = ''
    width = home.clientWidth
    viewHeight = home.clientHeight
    heroHeight = hero!.offsetHeight
    const small = width < 760
    // About a wave and a half across the window, like the strip of the logo.
    wavelength = width / (small ? 0.9 : 1.5)
    edgeSwing = small ? 20 : clamp(viewHeight * 0.055, 22, 52)
    rideSwing = small ? 10 : clamp(viewHeight * 0.028, 12, 26)

    riders = Array.from(home.querySelectorAll<HTMLElement>(RIDERS), (el) => {
      const box = el.getBoundingClientRect()
      return { el, x: box.left + box.width / 2, tilt: clamp(wavelength / 4 / Math.max(1, box.width), 0.2, 1) }
    })

    // The strip along the hero's edge sits in a box that straddles the bottom of the hero.
    edgePad = STRIP
    edgeBox = Math.ceil(2 * edgeSwing + 2 * edgePad)
    edge!.style.top = `${heroHeight - (edgeBox - edgePad)}px`
    edge!.style.height = `${edgeBox}px`
    edge!.setAttribute('viewBox', `0 0 ${width} ${edgeBox}`)

    layoutRibbon()
    idle = false
    drawn = -1
    schedule()
  }

  /** Lays the strip of "how it works" out around the title, behind the cards, then across the gap under them. */
  function layoutRibbon() {
    if (!ribbon) return
    const grid = how!.querySelector<HTMLElement>('.hs-grid3')
    const stats = how!.querySelector<HTMLElement>('.hs-stats')
    // On narrow windows the cards stack and leave no room for the strip.
    if (!grid || !stats || width < 900) {
      ribbon.style.display = 'none'
      ribbonLength = 0
      return
    }
    ribbon.style.display = ''

    // Positions in the section's own box (it is the offset parent of its children).
    let left = 0
    for (let el: HTMLElement | null = how; el && el !== home; el = el.offsetParent as HTMLElement | null) left += el.offsetLeft
    const height = how!.offsetHeight
    const gx = left + grid.offsetLeft
    const gw = grid.offsetWidth
    const top = grid.offsetTop
    const bottom = stats.offsetTop + stats.offsetHeight
    const over = 110

    ribbon.style.left = `${-left}px`
    ribbon.style.width = `${width}px`
    ribbon.style.height = `${height + over}px`
    ribbon.setAttribute('viewBox', `0 0 ${width} ${height + over}`)

    const way: Point[] = [
      // In from the right edge, where the strip of the hero went out.
      [width + 90, top * 0.3],
      [gx + gw * 0.99, top * 0.2],
      [gx + gw * 0.82, top * 0.24],
      // One bend in the empty space beside the title...
      [gx + gw * 0.7, top * 0.52],
      [gx + gw * 0.78, top * 0.84],
      // ...then under the cards, out of sight...
      [gx + gw * 0.9, top + 40],
      [gx + gw * 0.7, top + (bottom - top) * 0.6],
      [gx + gw * 0.3, bottom - 34],
      // ...out again under the numbers, a wide turn in the margin...
      [gx + gw * 0.08, bottom + 4],
      [gx - 46, bottom + 14],
      [gx - 100, (bottom + height + 28) / 2],
      [gx - 46, height + 22],
    ]
    // ...and a wave across the gap before the next section, out through the right edge.
    const from = gx + 50
    const to = width + 90
    const waves = Math.max(1, Math.round((to - from) / 520))
    const steps = waves * 8
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      way.push([from + (to - from) * t, height + 26 + 18 * Math.sin(t * waves * TAU) * smooth(0, 0.1, t)])
    }

    // A smooth curve through those points (Catmull-Rom), kept both as a path and as a list of points
    // every few pixels, to place the two rows of perforations beside it.
    let d = `M${px(way[0][0])} ${px(way[0][1])}`
    const dots: Point[] = [way[0]]
    for (let i = 0; i < way.length - 1; i++) {
      const p0 = way[Math.max(0, i - 1)]
      const p1 = way[i]
      const p2 = way[i + 1]
      const p3 = way[Math.min(way.length - 1, i + 2)]
      const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
      const c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
      d += `C${px(c1[0])} ${px(c1[1])} ${px(c2[0])} ${px(c2[1])} ${px(p2[0])} ${px(p2[1])}`
      const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 5))
      for (let k = 1; k <= n; k++) {
        const t = k / n
        const u = 1 - t
        dots.push([
          u * u * u * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p2[0],
          u * u * u * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p2[1],
        ])
      }
    }

    let length = 0
    let inner = ''
    let outer = ''
    for (let i = 0; i < dots.length; i++) {
      const a = dots[Math.max(0, i - 1)]
      const b = dots[Math.min(dots.length - 1, i + 1)]
      const dx = b[0] - a[0]
      const dy = b[1] - a[1]
      const len = Math.hypot(dx, dy) || 1
      const nx = (-dy / len) * HOLES
      const ny = (dx / len) * HOLES
      const cmd = i === 0 ? 'M' : 'L'
      inner += `${cmd}${px(dots[i][0] + nx)} ${px(dots[i][1] + ny)}`
      outer += `${cmd}${px(dots[i][0] - nx)} ${px(dots[i][1] - ny)}`
      if (i > 0) length += Math.hypot(dots[i][0] - dots[i - 1][0], dots[i][1] - dots[i - 1][1])
    }

    ribbon.querySelector('.film-line')?.setAttribute('d', d)
    const holes = ribbon.querySelectorAll('.film-holes')
    holes[0]?.setAttribute('d', inner)
    holes[1]?.setAttribute('d', outer)
    // A little longer than measured, so the hidden part never shows a sliver at the far end.
    ribbonLength = length + 40
    const reveal = ribbon.querySelector<SVGElement>('.film-reveal')
    if (reveal) reveal.style.strokeDasharray = `${px(ribbonLength)}`
  }

  function draw(now: number) {
    frame = 0
    const scroll = home.scrollTop
    const gone = clamp(scroll / heroHeight, 0, 1)
    const moving = gone > 0 && gone < 1

    if (moving) {
      idle = false
      // The wave swells as soon as the page moves, and travels sideways with the scroll (and a little
      // on its own, so it never freezes).
      const swell = smooth(0, 0.2, gone)
      const k = TAU / wavelength
      const phase = scroll * k * 0.85 + now * 0.0008

      for (const r of riders) {
        const a = k * r.x - phase
        const y = rideSwing * swell * Math.sin(a)
        const turn = Math.atan(rideSwing * swell * k * Math.cos(a)) * r.tilt
        r.el.style.transform = `translate3d(0,${px(y)}px,0) rotate(${turn.toFixed(4)}rad)`
      }

      // The bottom edge of the sheet, cut along the same wave, and the strip of film that runs on it.
      const n = Math.ceil(width / 22)
      const swing = edgeSwing * swell
      const base = edgeBox - edgePad
      let clip = ''
      let line = ''
      for (let i = 0; i <= n; i++) {
        const x = (i / n) * width
        const lift = swing * (1 + Math.sin(k * x - phase))
        clip = `,${px(x)}px ${px(heroHeight - lift)}px` + clip
        // The strip runs a little past both sides of the window.
        const sx = i === 0 ? -30 : i === n ? width + 30 : x
        line += `${i ? 'L' : 'M'}${px(sx)} ${px(base - lift)}`
      }
      clip = `polygon(0 0,${width}px 0${clip}`
      hero!.style.clipPath = `${clip})`
      edgeLine!.setAttribute('d', line)
      edge!.style.opacity = smooth(0, 0.07, gone).toFixed(3)

      // Light on the crests, shade in the hollows: it moves with the wave.
      if (sheen && sheenBands) {
        const shift = ((phase / TAU) % 1) * wavelength
        sheenBands.style.width = `${px(width + wavelength)}px`
        sheenBands.style.backgroundSize = `${px(wavelength)}px 100%`
        sheenBands.style.transform = `translate3d(${px(shift - wavelength)}px,0,0)`
        sheen.style.opacity = swell.toFixed(3)
      }

      // The sections wait behind the sheet and come up slower than the scroll...
      rest!.style.transform = `translate3d(0,${px(-DEPTH * (heroHeight - scroll))}px,0)`
      // ...and "how it works" grows into place.
      const arrive = smooth(0.25, 1, gone)
      how!.style.transform = `scale(${(0.9 + 0.1 * arrive).toFixed(4)})`
      how!.style.opacity = (0.3 + 0.7 * arrive).toFixed(3)
    } else if (!idle) {
      idle = true
      for (const r of riders) r.el.style.transform = ''
      hero!.style.clipPath = ''
      edge!.style.opacity = '0'
      if (sheen) sheen.style.opacity = '0'
      rest!.style.transform = ''
      how!.style.transform = ''
      how!.style.opacity = ''
    }

    // The strip of "how it works" unrolls from the end of the hero's exit until the section is in full view.
    if (ribbon && ribbonLength) {
      drawnTarget = smooth(heroHeight * 0.62, heroHeight + viewHeight * 0.28, scroll)
      drawn = drawn < 0 ? drawnTarget : drawn + (drawnTarget - drawn) * 0.14
      if (Math.abs(drawnTarget - drawn) < 0.0005) drawn = drawnTarget
      const reveal = ribbon.querySelector<SVGElement>('.film-reveal')
      if (reveal) reveal.style.strokeDashoffset = px(ribbonLength * (1 - drawn))
    }

    if (moving || drawn !== drawnTarget) schedule()
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  const resize = new ResizeObserver(measure)
  resize.observe(home)
  resize.observe(hero)
  resize.observe(how)
  home.addEventListener('scroll', schedule, { passive: true })
  // Clash Display arrives late and changes where the words of the headline sit.
  void document.fonts?.ready.then(measure)
  measure()

  return () => {
    resize.disconnect()
    home.removeEventListener('scroll', schedule)
    if (frame) cancelAnimationFrame(frame)
    home.classList.remove('has-flow')
    for (const r of riders) r.el.style.transform = ''
    hero.style.clipPath = ''
    rest.style.transform = ''
    how.style.transform = ''
    how.style.opacity = ''
  }
}
