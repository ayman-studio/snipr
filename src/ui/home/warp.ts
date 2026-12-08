/*
  The hero bends as it leaves the screen: the whole picture (background, 3D strip, headline, tags, import
  box) is deformed pixel by pixel into a wave, like the strip of film of the logo, more and more as you
  scroll, and back as you scroll up. After the Flex Carousel of React Bits (images that
  flow through liquid glass); nothing of that component is used here.

  How: an SVG displacement filter on `.hero`. Two fixed maps, a sine and a cosine across the width, each
  push the pixels up or down; mixing the two strengths gives a wave of any height and any phase, so
  nothing but two numbers per colour changes while you scroll. Red, green and blue are bent a little
  differently, which gives the coloured fringe of glass on the bends.

  No React here: styles and attributes are written straight to the DOM, once per frame, and only while
  the hero is on its way out. At rest the filter is off and costs nothing.

  The effect watches its own frame rate. If the full filter is too heavy for the machine it drops the
  coloured fringe (three times fewer passes), and if that is still too heavy it turns itself off: a
  page that scrolls plainly beats a page that stutters.
*/

const SVG_NS = 'http://www.w3.org/2000/svg'
const TAU = Math.PI * 2

/** Waves across the width of the window: a little more than one, like the strip of the logo. */
const WAVES = 1.1
/** How much more (red) or less (blue) than green a colour is bent. */
const FRINGE = 0.02
/** Filter room above and under the hero, as a share of its height: the wave spills out of its box. */
const ROOM = 0.22

/** Above this many milliseconds per frame (about 36 frames a second), the effect steps down. */
const SLOW_FRAME = 28

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Where the effect runs. A full-window SVG filter over three WebGL canvases is only known to be smooth
 * on Chromium with a real GPU: Safari and Firefox run such filters on the processor. Elsewhere, and for
 * people who asked for less motion, the page just scrolls.
 */
export function canWarp(): boolean {
  return (
    'userAgentData' in navigator &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function svg<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value))
  return el
}

/** One displacement map, as an image: green carries a sine (or cosine) across the width, red stays neutral. */
function waveMap(shift: number): string {
  const stops = 128
  let gradient = ''
  for (let i = 0; i <= stops; i++) {
    const level = Math.round(128 + 127 * Math.sin((i / stops) * WAVES * TAU + shift))
    gradient += `<stop offset="${(i / stops).toFixed(5)}" stop-color="rgb(128,${level},128)"/>`
  }
  const image =
    `<svg xmlns="${SVG_NS}" width="2048" height="8" viewBox="0 0 2048 8" preserveAspectRatio="none">` +
    `<linearGradient id="g">${gradient}</linearGradient><rect width="2048" height="8" fill="url(#g)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(image)}`
}

/** Starts the effect on the home page. Returns the function that stops it and puts the hero back. */
export function mountWarp(home: HTMLElement): () => void {
  const found = home.querySelector<HTMLElement>('.hero')
  if (!found) return () => {}
  const hero = found

  // The filters live outside React, next to the page: the full one, and a light one without the fringe.
  const holder = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true' })
  holder.style.position = 'absolute'
  const maps: SVGFEImageElement[] = []
  const bends: { factor: number; sin: SVGFEDisplacementMapElement; cos: SVGFEDisplacementMapElement }[] = []

  function addFilter(id: string, fringe: boolean) {
    const filter = svg('filter', { id, x: 0, y: -ROOM, width: 1, height: 1 + 2 * ROOM, 'color-interpolation-filters': 'sRGB' })
    const own = [
      svg('feImage', { href: waveMap(0), preserveAspectRatio: 'none', result: 'sin' }),
      svg('feImage', { href: waveMap(Math.PI / 2), preserveAspectRatio: 'none', result: 'cos' }),
    ]
    maps.push(...own)
    filter.append(...own)
    // One bend: pushed by the sine map, then by the cosine map.
    const bend = (from: string, to: string, factor: number) => {
      const sin = svg('feDisplacementMap', { in: from, in2: 'sin', scale: 0, xChannelSelector: 'R', yChannelSelector: 'G', result: `${to}1` })
      const cos = svg('feDisplacementMap', { in: `${to}1`, in2: 'cos', scale: 0, xChannelSelector: 'R', yChannelSelector: 'G', result: to })
      filter.append(sin, cos)
      bends.push({ factor, sin, cos })
    }
    if (fringe) {
      // Each colour on its own: kept alone, bent a little more or less than the others...
      const colours: [string, string, number][] = [
        ['r', '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', 1 + FRINGE],
        ['g', '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', 1],
        ['b', '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', 1 - FRINGE],
      ]
      for (const [name, values, factor] of colours) {
        filter.append(svg('feColorMatrix', { in: 'SourceGraphic', type: 'matrix', values, result: `${name}0` }))
        bend(`${name}0`, name, factor)
      }
      // ...and the three added back together.
      filter.append(
        svg('feComposite', { in: 'r', in2: 'g', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' }),
        svg('feComposite', { in: 'rg', in2: 'b', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0 }),
      )
    } else {
      bend('SourceGraphic', 'out', 1)
    }
    holder.append(filter)
  }

  // From the richest to the lightest; past the last one, the effect is off.
  const levels = ['hero-warp', 'hero-warp-lite']
  addFilter(levels[0], true)
  addFilter(levels[1], false)
  document.body.append(holder)

  // Light on one slope of the wave and shade on the other: bands that slide with it, inside the hero.
  const sheen = document.createElement('div')
  sheen.className = 'hero-sheen'
  sheen.setAttribute('aria-hidden', 'true')
  const bands = document.createElement('div')
  sheen.append(bands)
  hero.append(sheen)

  let width = 0
  let viewHeight = 0
  let heroHeight = 1
  let wavelength = 1
  let frame = 0
  let warped = false
  let level = 0
  let last = 0
  let counted = 0
  let spent = 0

  function measure() {
    width = hero.offsetWidth
    heroHeight = hero.offsetHeight
    viewHeight = home.clientHeight
    wavelength = width / WAVES
    // The maps cover the hero and the room around it.
    for (const map of maps) {
      map.setAttribute('x', '0')
      map.setAttribute('y', String(-ROOM * heroHeight))
      map.setAttribute('width', String(width))
      map.setAttribute('height', String((1 + 2 * ROOM) * heroHeight))
    }
    bands.style.width = `${width + wavelength}px`
    bands.style.backgroundSize = `${wavelength}px 100%`
    schedule()
  }

  function draw(now: number) {
    frame = 0
    const scroll = home.scrollTop
    const gone = clamp(scroll / heroHeight, 0, 1)

    if (gone > 0 && gone < 1 && level < levels.length) {
      // Too slow for a while? Step down to a lighter filter, then to none.
      const took = now - last
      last = now
      if (warped && took < 1000) {
        counted++
        // The first frames after a switch pay for setting things up: they do not count.
        if (counted > 6) spent += took
        if (counted >= 22) {
          const slow = spent / 16 > SLOW_FRAME
          counted = 6
          spent = 0
          if (slow) {
            level++
            counted = 0
            warped = false
            if (level >= levels.length) {
              hero.style.filter = ''
              sheen.style.opacity = '0'
              return
            }
          }
        }
      }

      // The wave swells over the first half of the way out, travels sideways with the scroll, and
      // drifts a little on its own so it never looks frozen.
      const height = clamp(viewHeight * 0.105, 50, 120) * smooth(0, 0.55, gone)
      const k = TAU / wavelength
      const phase = scroll * k * 0.55 + now * 0.0005
      // A map moves a pixel by scale x (level - 0.5), and its levels swing by about half: hence the 2.
      const sin = 2 * height * Math.cos(phase)
      const cos = 2 * height * Math.sin(phase)
      for (const bend of bends) {
        bend.sin.setAttribute('scale', (sin * bend.factor).toFixed(2))
        bend.cos.setAttribute('scale', (cos * bend.factor).toFixed(2))
      }
      if (!warped) {
        warped = true
        hero.style.filter = `url(#${levels[level]})`
      }
      const slide = ((((phase + Math.PI) / TAU) % 1) + 1) % 1
      bands.style.transform = `translate3d(${((slide - 1) * wavelength).toFixed(1)}px,0,0)`
      sheen.style.opacity = smooth(0, 0.4, gone).toFixed(3)
      schedule()
    } else if (warped) {
      warped = false
      hero.style.filter = ''
      sheen.style.opacity = '0'
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(draw)
  }

  const resize = new ResizeObserver(measure)
  resize.observe(home)
  resize.observe(hero)
  home.addEventListener('scroll', schedule, { passive: true })
  measure()

  return () => {
    resize.disconnect()
    home.removeEventListener('scroll', schedule)
    if (frame) cancelAnimationFrame(frame)
    hero.style.filter = ''
    sheen.remove()
    holder.remove()
  }
}
