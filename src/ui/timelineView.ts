// The timeline, drawn on one canvas outside React. It redraws only when the edit, the media data, the
// zoom or the size changes. The playhead is a separate DOM element moved with a transform every frame,
// so playback never triggers a canvas redraw or a React render.

import { type Clip, clipLength, locate, MIN_CLIP, makeClip, rateOf, splitAt } from '../core/edit'
import type { MediaData } from '../core/media'
import type { Player } from '../core/player'
import type { EditorStore, Selection } from '../core/store'

const PAD = 14
const RULER_H = 26
export const TRACK_TOP = RULER_H + 6
const CLIP_GAP = 3
const MAX_PX_PER_SEC = 600
/** How close (in pixels) the pointer must be to an edit point or the playhead to snap to it. */
const SNAP_PX = 8
/** How close (in pixels) to a clip's edge the pointer grabs it, to shorten the clip. */
const EDGE_PX = 6
/** How much farther a finger reaches than a mouse pointer, for those distances. */
const TOUCH_REACH = 2.5

/**
 * Heights of the picture row and of the sound row. In the simple editor they are stacked into one clip;
 * in the advanced one, `gap` splits them into a video track and an audio track.
 */
export interface TimelineLayout {
  thumbH: number
  waveH: number
  gap: number
}
export const SIMPLE_LAYOUT: TimelineLayout = { thumbH: 58, waveH: 30, gap: 0 }
export const ADVANCED_LAYOUT: TimelineLayout = { thumbH: 56, waveH: 48, gap: 6 }
export const timelineHeight = (l: TimelineLayout) => TRACK_TOP + l.thumbH + l.gap + l.waveH + 10

export type Tool = 'select' | 'razor'

export interface TimelineOptions {
  layout: TimelineLayout
  /** Written on each clip (advanced editor). */
  label?: string
  /**
   * A sound edited alone: there is no picture row, and the waveform takes all the height of the box the
   * timeline sits in (the canvas must then be laid out of the flow, or it would hold that box open).
   */
  fill?: boolean
}

/** The lowest a timeline that fills its box gets. */
const MIN_FILL_H = 120

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

type Drag =
  | { kind: 'scrub' }
  | { kind: 'pending'; x: number; t: number }
  | { kind: 'range'; anchor: number }
  /**
   * Shortening a clip by one of its edges. While dragging, the part that goes is darkened and the edit
   * doesn't move; it is applied on release, and what follows closes the gap.
   */
  | { kind: 'trim'; id: number; edge: 'start' | 'end'; from: number; to: number; min: number; max: number; t: number }

export class TimelineView {
  private ctx: CanvasRenderingContext2D
  private width = 0
  private zoom = 1
  /** Timeline time shown at the left edge. */
  private scroll = 0
  private drag: Drag | null = null
  /** The fingers on the timeline (pointer id → clientX), for the two-finger zoom of touch screens. */
  private touches = new Map<number, number>()
  /** A two-finger zoom: the spread and zoom it started from, and the time held under the fingers. */
  private pinch: { dist: number; zoom: number; t: number } | null = null
  /** One finger is still down after a pinch. */
  private afterPinch = false
  private drawQueued = false
  private raf = 0
  private lastPlayheadX = NaN
  private unsubs: (() => void)[] = []
  private resizeObserver: ResizeObserver
  private colors = { clip: '', wave: '', waveBg: '', ruler: '', rulerFont: '', accent: '', accentSoft: '', lane: '', text: '' }
  private tool: Tool = 'select'
  private snapping = false
  /** The vertical line that follows the pointer with the razor. */
  private guide: HTMLElement
  private layout: TimelineLayout
  private label: string
  private height: number
  private fill: boolean

  private canvas: HTMLCanvasElement
  private playhead: HTMLElement
  private store: EditorStore
  private player: Player
  private media: MediaData

  constructor(canvas: HTMLCanvasElement, playhead: HTMLElement, store: EditorStore, player: Player, media: MediaData, options: TimelineOptions) {
    this.canvas = canvas
    this.playhead = playhead
    this.store = store
    this.player = player
    this.media = media
    this.layout = options.layout
    this.label = options.label ?? ''
    this.fill = options.fill ?? false
    this.height = timelineHeight(this.layout)
    this.guide = document.createElement('div')
    this.guide.className = 'razor-guide'
    this.guide.hidden = true
    canvas.parentElement!.appendChild(this.guide)
    this.ctx = canvas.getContext('2d')!
    this.readColors()
    this.unsubs.push(store.subscribe(this.requestDraw), media.subscribe(this.requestDraw))
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas.parentElement!)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('pointerleave', this.onPointerLeave)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    this.resize()
    this.tick()
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    for (const u of this.unsubs) u()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerUp)
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.guide.remove()
  }

  setTool(tool: Tool): void {
    this.tool = tool
    this.guide.hidden = true
    this.canvas.style.cursor = ''
  }

  setSnapping(on: boolean): void {
    this.snapping = on
  }

  /** Shows the whole edit again. */
  zoomFit(): void {
    this.zoom = 1
    this.scroll = 0
    this.requestDraw()
  }

  /** Zooms with the playhead in the middle of the view (as far as the ends of the edit allow). */
  zoomBy(factor: number): void {
    this.zoomAround(factor, this.width / 2, Math.min(this.player.time, this.duration))
  }

  /** Zooms keeping time `t` under the x position `aroundX` of the canvas. */
  private zoomAround(factor: number, aroundX: number, t: number): void {
    this.zoom = Math.min(this.maxZoom, Math.max(1, this.zoom * factor))
    this.scroll = t - (aroundX - PAD) / this.pps
    this.clampScroll()
    this.requestDraw()
  }

  // ---- geometry -------------------------------------------------------------------------------

  private get duration() {
    return Math.max(this.store.duration, 0.001)
  }

  /** The closest zoom: MAX_PX_PER_SEC. */
  private get maxZoom() {
    return Math.max(1, (MAX_PX_PER_SEC * this.duration) / Math.max(1, this.width - 2 * PAD))
  }

  /** Pixels per second of timeline. */
  private get pps() {
    return ((this.width - 2 * PAD) / this.duration) * this.zoom
  }

  private xAt(t: number) {
    return PAD + (t - this.scroll) * this.pps
  }

  private timeAt(x: number) {
    return Math.min(this.duration, Math.max(0, this.scroll + (x - PAD) / this.pps))
  }

  private get trackH() {
    return this.layout.thumbH + this.layout.gap + this.layout.waveH
  }

  /**
   * Pulls time `t` onto the nearest edit point, end of the edit or the playhead when it is a few pixels
   * away. `withPlayhead` is off while the playhead itself is being dragged.
   */
  private snap(t: number, withPlayhead = true): number {
    if (!this.snapping) return t
    let best = t
    let bestPx = SNAP_PX
    const consider = (c: number) => {
      const px = Math.abs(c - t) * this.pps
      if (px <= bestPx) {
        bestPx = px
        best = c
      }
    }
    let offset = 0
    consider(0)
    for (const clip of this.store.getState().clips) {
      offset += clipLength(clip)
      consider(offset)
    }
    if (withPlayhead) consider(this.player.time)
    return best
  }

  private clampScroll() {
    const visible = (this.width - 2 * PAD) / this.pps
    this.scroll = Math.min(Math.max(0, this.scroll), Math.max(0, this.duration - visible))
  }

  private resize() {
    const parent = this.canvas.parentElement!
    const dpr = window.devicePixelRatio || 1
    this.width = parent.clientWidth
    if (this.fill) {
      this.height = Math.max(MIN_FILL_H, parent.clientHeight)
      this.layout = { thumbH: 0, gap: 0, waveH: this.height - TRACK_TOP - 10 }
    }
    this.canvas.width = Math.round(this.width * dpr)
    this.canvas.height = Math.round(this.height * dpr)
    this.canvas.style.width = `${this.width}px`
    this.canvas.style.height = `${this.height}px`
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.clampScroll()
    this.draw()
  }

  private readColors() {
    this.colors = {
      clip: css('--tl-clip'),
      // Alone on the page, the waveform is the picture: brighter than under the thumbnails of a video.
      wave: css(this.fill ? '--tl-wave-solo' : '--tl-wave'),
      waveBg: css('--tl-wave-bg'),
      ruler: css('--muted'),
      rulerFont: `11px ${css('--mono')}`,
      accent: css('--accent'),
      accentSoft: css('--accent-soft'),
      lane: css('--tl-lane'),
      text: css('--text'),
    }
  }

  // ---- playhead loop ----------------------------------------------------------------------------

  private tick = () => {
    const t = this.player.time
    // Keep the playhead in view while playing when zoomed in.
    if (this.player.isPlaying && this.zoom > 1) {
      const x = this.xAt(t)
      if (x > this.width - PAD || x < PAD) {
        this.scroll = t - 0.1 * ((this.width - 2 * PAD) / this.pps)
        this.clampScroll()
        this.draw()
      }
    }
    const x = Math.round(this.xAt(t) * 2) / 2
    if (x !== this.lastPlayheadX) {
      this.lastPlayheadX = x
      this.playhead.style.transform = `translateX(${x}px)`
      this.playhead.style.visibility = x < PAD - 1 || x > this.width - PAD + 1 ? 'hidden' : 'visible'
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  // ---- drawing ------------------------------------------------------------------------------------

  requestDraw = () => {
    if (this.drawQueued) return
    this.drawQueued = true
    requestAnimationFrame(() => {
      this.drawQueued = false
      this.clampScroll()
      this.draw()
    })
  }

  private draw() {
    const { ctx, width } = this
    const c = this.colors
    const { thumbH, waveH, gap } = this.layout
    const trackH = this.trackH
    ctx.clearRect(0, 0, width, this.height)

    this.drawRuler()

    if (gap > 0) {
      // Separate tracks: each one is a lane across the whole width.
      ctx.fillStyle = c.lane
      ctx.fillRect(0, TRACK_TOP - 2, width, thumbH + 4)
      ctx.fillRect(0, TRACK_TOP + thumbH + gap - 2, width, waveH + 4)
    }

    const { clips, selection } = this.store.getState()
    let offset = 0
    for (const clip of clips) {
      const len = clipLength(clip)
      const x0 = this.xAt(offset)
      const x1 = this.xAt(offset + len)
      if (x1 >= 0 && x0 <= width) {
        this.drawClip(clip, x0, x1, selection?.kind === 'clip' && selection.id === clip.id)
      }
      offset += len
    }

    if (this.drag?.kind === 'trim') {
      // The part that goes, darkened, and the new edge.
      const d = this.drag
      const a = this.xAt(d.edge === 'start' ? d.from : d.t)
      const b = this.xAt(d.edge === 'start' ? d.t : d.to)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.66)'
      ctx.fillRect(a, TRACK_TOP, b - a, trackH)
      ctx.fillStyle = c.accent
      const ex = this.xAt(d.t)
      ctx.beginPath()
      ctx.roundRect(ex - 2, TRACK_TOP - 4, 4, trackH + 8, 2)
      ctx.fill()
    }

    if (selection?.kind === 'range') {
      const a = this.xAt(Math.min(selection.a, selection.b))
      const b = this.xAt(Math.max(selection.a, selection.b))
      ctx.fillStyle = c.accentSoft
      ctx.fillRect(a, TRACK_TOP - 4, b - a, trackH + 8)
      ctx.fillStyle = c.accent
      ctx.fillRect(a - 1, TRACK_TOP - 4, 2, trackH + 8)
      ctx.fillRect(b - 1, TRACK_TOP - 4, 2, trackH + 8)
    }
  }

  private drawRuler() {
    const { ctx } = this
    const pps = this.pps
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
    const step = steps.find((s) => s * pps >= 70) ?? 3600
    const minor = step / 5
    const t0 = Math.floor(this.scroll / minor) * minor
    const t1 = this.timeAt(this.width)
    ctx.fillStyle = this.colors.ruler
    ctx.font = this.colors.rulerFont
    ctx.textBaseline = 'top'
    for (let i = 0; ; i++) {
      const t = t0 + i * minor
      if (t > t1 + minor) break
      const x = Math.round(this.xAt(t)) + 0.5
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6
      ctx.globalAlpha = major ? 0.9 : 0.35
      ctx.fillRect(x - 0.5, major ? RULER_H - 10 : RULER_H - 5, 1, major ? 10 : 5)
      if (major) ctx.fillText(formatRuler(t, step), x + 4, 4)
    }
    ctx.globalAlpha = 1
  }

  private drawClip(clip: Clip, x0: number, x1: number, selected: boolean) {
    const { ctx, media } = this
    const c = this.colors
    const { thumbH, waveH, gap } = this.layout
    const left = x0 + CLIP_GAP / 2
    const w = Math.max(1, x1 - x0 - CLIP_GAP)
    const r = Math.min(gap > 0 ? 5 : 7, w / 2)
    const waveTop = TRACK_TOP + thumbH + gap
    /** The clip's outline: one block, or its picture part and its sound part on their own tracks. */
    const outline = (inset: number) => {
      ctx.beginPath()
      if (gap > 0) {
        ctx.roundRect(left + inset, TRACK_TOP + inset, w - 2 * inset, thumbH - 2 * inset, r)
        ctx.roundRect(left + inset, waveTop + inset, w - 2 * inset, waveH - 2 * inset, r)
      } else {
        ctx.roundRect(left + inset, TRACK_TOP + inset, w - 2 * inset, thumbH + waveH - 2 * inset, r)
      }
    }

    ctx.save()
    outline(0)
    ctx.clip()
    ctx.fillStyle = c.clip
    ctx.fillRect(left, TRACK_TOP, w, thumbH)
    ctx.fillStyle = c.waveBg
    ctx.fillRect(left, waveTop, w, waveH)

    // Thumbnails, tiled from the clip's own start so they don't swim while scrolling.
    const first = media.thumbs[0]
    if (first) {
      const aspect = first.bitmap.width / first.bitmap.height
      const tileW = Math.max(16, thumbH * aspect)
      const startTile = Math.max(0, Math.floor((0 - left) / tileW))
      for (let x = left + startTile * tileW; x < left + w && x < this.width; x += tileW) {
        const local = ((x + tileW / 2 - left) / w) * (clip.end - clip.start)
        const thumb = media.thumbAt(clip.start + Math.min(local, clip.end - clip.start))
        if (thumb) ctx.drawImage(thumb.bitmap, x, TRACK_TOP, tileW, thumbH)
      }
    }

    // Waveform: one bar per pixel column, peak of the source range under it.
    const peaks = media.peaks
    if (peaks) {
      const rate = media.peakRate
      const mid = waveTop + waveH / 2
      const half = waveH / 2 - 3
      ctx.fillStyle = c.wave
      const from = Math.max(Math.floor(left), 0)
      const to = Math.min(Math.ceil(left + w), this.width)
      const secPerPx = (clip.end - clip.start) / w
      for (let x = from; x < to; x++) {
        const s0 = clip.start + (x - left) * secPerPx
        const b0 = Math.max(0, Math.floor(s0 * rate))
        const b1 = Math.min(peaks.length, Math.max(b0 + 1, Math.ceil((s0 + secPerPx) * rate)))
        let p = 0
        for (let b = b0; b < b1; b++) if (peaks[b] > p) p = peaks[b]
        const h = Math.max(0.5, Math.pow(Math.min(1, p), 0.7) * half)
        ctx.fillRect(x, mid - h, 1, h * 2)
      }
    }

    // The clip's name, on a dark strip so it reads over any picture.
    if (this.label && w > 70) {
      const x = Math.max(left, 0)
      ctx.font = `500 10px ${css('--mono')}`
      ctx.textBaseline = 'middle'
      const text = this.label
      const textW = Math.min(ctx.measureText(text).width + 12, left + w - x)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)'
      ctx.fillRect(x, TRACK_TOP, textW, 16)
      ctx.fillStyle = c.text
      ctx.fillText(text, x + 6, TRACK_TOP + 8.5, Math.max(0, textW - 10))
    }

    // A clip that plays faster or slower says so in its top right corner.
    const speed = rateOf(clip)
    if (speed !== 1 && w > 34) {
      ctx.font = `600 10px ${css('--mono')}`
      ctx.textBaseline = 'middle'
      const text = `${speed}x`
      const tw = ctx.measureText(text).width + 10
      const bx = Math.min(left + w, this.width) - tw - 4
      ctx.fillStyle = c.accent
      ctx.beginPath()
      ctx.roundRect(bx, TRACK_TOP + 4, tw, 15, 4)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.fillText(text, bx + 5, TRACK_TOP + 12)
    }
    ctx.restore()

    if (selected) {
      ctx.strokeStyle = c.accent
      ctx.lineWidth = 2
      outline(1)
      ctx.stroke()
      // Grips on both edges: they can be dragged to shorten the clip.
      if (w >= 3 * EDGE_PX + 8) {
        const h = Math.min(26, (thumbH + gap + waveH) * 0.4)
        const top = TRACK_TOP + (thumbH + gap + waveH - h) / 2
        ctx.fillStyle = c.accent
        for (const gx of [left + 3, left + w - 7]) {
          ctx.beginPath()
          ctx.roundRect(gx, top, 4, h, 2)
          ctx.fill()
        }
      }
    }
  }

  // ---- interaction --------------------------------------------------------------------------------

  /** The clip edge under the pointer, if any: the side of the pointer says which of two touching clips. */
  private edgeAt(x: number, y: number, grab = EDGE_PX): Extract<Drag, { kind: 'trim' }> | null {
    if (this.tool !== 'select' || y < TRACK_TOP || y > TRACK_TOP + this.trackH) return null
    let offset = 0
    let best: Extract<Drag, { kind: 'trim' }> | null = null
    let bestPx = grab + 1
    for (const clip of this.store.getState().clips) {
      const len = clipLength(clip)
      const a = offset
      const b = offset + len
      offset = b
      // Too narrow on screen to grab an edge without meaning the clip itself.
      if ((b - a) * this.pps < 3 * grab) continue
      const min = MIN_CLIP / rateOf(clip)
      const ax = this.xAt(a)
      const bx = this.xAt(b)
      if (x >= ax - 1 && x - ax < bestPx) {
        bestPx = x - ax
        best = { kind: 'trim', id: clip.id, edge: 'start', from: a, to: b, min: a, max: b - min, t: a }
      }
      if (x <= bx + 1 && bx - x < bestPx) {
        bestPx = bx - x
        best = { kind: 'trim', id: clip.id, edge: 'end', from: a, to: b, min: a + min, max: b, t: b }
      }
    }
    return bestPx <= grab ? best : null
  }

  /** Applies a trim: the clip keeps only what is left of it, and what follows moves up. */
  private applyTrim(d: Extract<Drag, { kind: 'trim' }>) {
    const { clips } = this.store.getState()
    const i = clips.findIndex((c) => c.id === d.id)
    if (i < 0) return
    const clip = clips[i]
    const r = rateOf(clip)
    const moved = d.edge === 'start' ? d.t - d.from : d.to - d.t
    if (moved * this.pps < 1) return
    const next =
      d.edge === 'start'
        ? makeClip(Math.min(clip.end - MIN_CLIP, clip.start + (d.t - d.from) * r), clip.end, r)
        : makeClip(clip.start, Math.max(clip.start + MIN_CLIP, clip.start + (d.t - d.from) * r), r)
    this.store.commit([...clips.slice(0, i), next, ...clips.slice(i + 1)], { kind: 'clip', id: next.id })
    // The playhead goes to the new edge: the first frame kept, or the cut after the last one.
    this.player.seek(d.edge === 'start' ? d.from : d.from + clipLength(next))
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    this.canvas.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, e.clientX)
      // A second finger: the timeline zooms and slides with the two fingers, and whatever the first one
      // had started is dropped.
      if (this.touches.size === 2) {
        this.startPinch()
        return
      }
      if (this.pinch || this.touches.size > 2) return
    }
    const { x, y } = this.local(e)
    const t = this.timeAt(x)
    const sel = this.store.getState().selection
    const playheadX = this.xAt(this.player.time)
    // A finger covers far more than a mouse pointer: edges and the playhead are easier to grab with it.
    const reach = e.pointerType === 'touch' ? TOUCH_REACH : 1

    if (this.tool === 'razor' && y >= TRACK_TOP) {
      // The razor cuts where you click, and nothing else.
      const { clips } = this.store.getState()
      this.store.commit(splitAt(clips, this.snap(t)))
      return
    }

    if (sel?.kind === 'range' && y >= TRACK_TOP - 4) {
      // Grab an edge of the current selection to adjust it.
      const ax = this.xAt(sel.a)
      const bx = this.xAt(sel.b)
      if (Math.abs(x - bx) <= 8 * reach) {
        this.drag = { kind: 'range', anchor: sel.a }
        return
      }
      if (Math.abs(x - ax) <= 8 * reach) {
        this.drag = { kind: 'range', anchor: sel.b }
        return
      }
    }
    // A clip's edge, unless the playhead is closer to the pointer.
    const edge = this.edgeAt(x, y, EDGE_PX * reach)
    if (edge && !(Math.abs(x - playheadX) < Math.abs(x - this.xAt(edge.t)))) {
      if (this.player.isPlaying) this.player.pause()
      this.drag = edge
      this.store.select({ kind: 'clip', id: edge.id })
      return
    }
    if (y < TRACK_TOP || Math.abs(x - playheadX) <= 7 * reach) {
      this.drag = { kind: 'scrub' }
      if (this.player.isPlaying) this.player.pause()
      this.player.seek(t)
      return
    }
    this.drag = { kind: 'pending', x, t }
  }

  /** Two fingers are down: from now on they zoom and slide the timeline, until both are lifted. */
  private startPinch() {
    this.drag = null
    const [a, b] = [...this.touches.values()]
    const mid = this.local({ clientX: (a + b) / 2, clientY: 0 }).x
    this.pinch = { dist: Math.max(1, Math.abs(a - b)), zoom: this.zoom, t: this.scroll + (mid - PAD) / this.pps }
    this.requestDraw()
  }

  /** The time under the middle of the two fingers stays under it; their spread sets the zoom. */
  private movePinch() {
    if (!this.pinch || this.touches.size < 2) return
    const [a, b] = [...this.touches.values()]
    const mid = this.local({ clientX: (a + b) / 2, clientY: 0 }).x
    this.zoom = Math.min(this.maxZoom, Math.max(1, (this.pinch.zoom * Math.max(1, Math.abs(a - b))) / this.pinch.dist))
    this.scroll = this.pinch.t - (mid - PAD) / this.pps
    this.clampScroll()
    this.requestDraw()
  }

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, e.clientX)
      if (this.pinch) {
        this.movePinch()
        return
      }
      if (this.afterPinch) return
    }
    const { x, y } = this.local(e)
    if (!this.drag) {
      const playheadX = this.xAt(this.player.time)
      const razor = this.tool === 'razor' && y >= TRACK_TOP
      this.guide.hidden = !razor
      if (razor) {
        this.guide.style.transform = `translateX(${Math.round(this.xAt(this.snap(this.timeAt(x))))}px)`
        this.canvas.style.cursor = 'crosshair'
      } else {
        const edge = this.edgeAt(x, y)
        if (edge && !(Math.abs(x - playheadX) < Math.abs(x - this.xAt(edge.t)))) this.canvas.style.cursor = 'col-resize'
        else this.canvas.style.cursor = y < TRACK_TOP || Math.abs(x - playheadX) <= 7 ? 'ew-resize' : 'pointer'
      }
      return
    }
    if (this.drag.kind === 'trim') {
      const d = this.drag
      d.t = Math.min(d.max, Math.max(d.min, this.snap(this.timeAt(x))))
      // The preview shows the new first frame, or the last one kept.
      this.player.seek(d.edge === 'start' ? d.t : Math.max(d.from, d.t - 0.02))
      this.requestDraw()
      return
    }
    // The playhead only snaps with Shift held, like in editing software; a selection edge always does.
    const t = this.drag.kind === 'scrub' ? (e.shiftKey ? this.snap(this.timeAt(x), false) : this.timeAt(x)) : this.snap(this.timeAt(x), false)
    if (this.drag.kind === 'scrub') {
      this.player.seek(t)
    } else if (this.drag.kind === 'pending') {
      if (Math.abs(x - this.drag.x) > 4) {
        this.drag = { kind: 'range', anchor: this.drag.t }
        if (this.player.isPlaying) this.player.pause()
      }
    }
    if (this.drag.kind === 'range') {
      this.store.select({ kind: 'range', a: Math.min(this.drag.anchor, t), b: Math.max(this.drag.anchor, t) })
      this.player.seek(t)
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId)
      if (this.pinch || this.afterPinch) {
        // The finger left after a pinch does nothing until it is lifted too.
        this.pinch = null
        this.afterPinch = this.touches.size > 0
        this.drag = null
        return
      }
    }
    const drag = this.drag
    this.drag = null
    if (drag?.kind === 'trim') {
      if (e.type === 'pointerup') this.applyTrim(drag)
      this.requestDraw()
      return
    }
    if (!drag || drag.kind !== 'pending') return
    // A click: move the playhead there and select the clip under it.
    const t = this.timeAt(this.local(e).x)
    this.player.seek(t)
    const loc = locate(this.store.getState().clips, t)
    const selection: Selection = loc ? { kind: 'clip', id: loc.clip.id } : null
    this.store.select(selection)
  }

  private onPointerLeave = () => {
    this.guide.hidden = true
  }

  private onWheel = (e: WheelEvent) => {
    if (e.altKey) {
      // Alt + wheel zooms where the pointer is.
      e.preventDefault()
      const x = this.local(e).x
      this.zoomAround(Math.exp(-e.deltaY * 0.0025), x, this.timeAt(x))
      return
    }
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd + wheel (or a pinch) does nothing here: never the page's zoom either.
      e.preventDefault()
      return
    }
    if (this.zoom <= 1) return
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    e.preventDefault()
    this.scroll += delta / this.pps
    this.clampScroll()
    this.requestDraw()
  }

  private local(e: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
}

function formatRuler(t: number, step: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  if (step < 1) return `${m}:${s.toFixed(1).padStart(4, '0')}`
  return `${m}:${String(Math.round(s)).padStart(2, '0')}`
}
