// The multi-track timeline of the advanced editor, drawn on canvases outside React (like the simple
// timeline): nothing re-renders in React while playing, scrubbing or dragging.
//
// A transparent native scroller lies over the tracks canvas: it gives real scrollbars, trackpad and
// wheel scrolling, and receives the pointer; the canvas below only draws what is in view.

import type { Thumb } from '../../core/media'
import {
  clipEnd,
  clipLen,
  editPoints,
  moveClips,
  type PClip,
  type Project,
  sourceAt,
  speedOf,
  splitAt,
  trackOf,
  trimEdge,
  withLinked,
} from '../../core/project'
import type { ProjectPlayer } from '../../core/projectPlayer'
import type { ProjectStore } from '../../core/projectStore'
import type { MediaData } from '../../core/media'
import type { Source } from '../../core/sources'
import { layoutRows, PAD_L, type Row, rowsHeight } from './trackLayout'

export type PTool = 'select' | 'razor'

export interface ViewOptions {
  tool: PTool
  snapping: boolean
  fps: number
}

/** Pixels per second, at the two ends of the zoom slider. */
const MIN_PPS = 1
const MAX_PPS = 1200
const EDGE = 7
const SNAP_PX = 9
const NONE: ReadonlySet<number> = new Set()

/** The source being dragged from the assets panel (dataTransfer can't be read while dragging over). */
let draggedSource: number | null = null
export const SOURCE_MIME = 'application/x-snipr-source'
export function setDraggedSource(id: number | null): void {
  draggedSource = id
}

type Gesture =
  | { kind: 'scrub' }
  | { kind: 'pending'; clip: PClip; x: number; y: number; shift: boolean }
  | { kind: 'move'; clip: PClip; x: number; y: number; before: Project; ids: ReadonlySet<number> }
  | { kind: 'trim'; clip: PClip; edge: 'start' | 'end'; before: Project }

export interface DropTarget {
  source: number
  at: number
  /** The track under the pointer, if any. */
  row: Row | null
}

export class ProjectTimelineView {
  private ruler: HTMLCanvasElement
  private canvas: HTMLCanvasElement
  private scroller: HTMLDivElement
  private spacer: HTMLDivElement
  private head: HTMLDivElement
  private line: HTMLDivElement
  private root: HTMLElement
  private store: ProjectStore
  private player: ProjectPlayer
  private opts: ViewOptions = { tool: 'select', snapping: true, fps: 30 }
  private pps = 40
  private rows: Row[] = []
  private heights: ReadonlyMap<number, number> = new Map()
  private dirty = true
  private raf = 0
  private hover: { x: number; y: number } | null = null
  private gesture: Gesture | null = null
  private snapAt: number | null = null
  private ghost: { at: number; len: number; rows: number[] } | null = null
  private unsubs: (() => void)[] = []
  private watched = new Map<MediaData, () => void>()
  private ro: ResizeObserver
  private lastScroll = ''
  private fitted = false
  onZoom: ((level: number) => void) | null = null
  onDrop: ((target: DropTarget) => void) | null = null

  constructor(root: HTMLElement, rulerHost: HTMLElement, bodyHost: HTMLElement, store: ProjectStore, player: ProjectPlayer) {
    this.root = root
    this.store = store
    this.player = player

    this.ruler = document.createElement('canvas')
    this.ruler.className = 'ptl-ruler'
    this.head = document.createElement('div')
    this.head.className = 'ptl-head'
    rulerHost.append(this.ruler, this.head)

    this.canvas = document.createElement('canvas')
    this.canvas.className = 'ptl-canvas'
    this.scroller = document.createElement('div')
    this.scroller.className = 'ptl-scroller'
    this.spacer = document.createElement('div')
    this.spacer.className = 'ptl-spacer'
    this.scroller.appendChild(this.spacer)
    this.line = document.createElement('div')
    this.line.className = 'ptl-line'
    bodyHost.append(this.canvas, this.scroller, this.line)

    this.unsubs.push(store.subscribe(() => this.sync()))
    this.sync()

    this.scroller.addEventListener('scroll', this.onScroll)
    this.scroller.addEventListener('pointerdown', this.onDown)
    this.scroller.addEventListener('pointermove', this.onMove)
    this.scroller.addEventListener('pointerup', this.onUp)
    this.scroller.addEventListener('pointercancel', this.onUp)
    this.scroller.addEventListener('pointerleave', this.onLeave)
    this.scroller.addEventListener('wheel', this.onWheel, { passive: false })
    this.scroller.addEventListener('dragover', this.onDragOver)
    this.scroller.addEventListener('dragleave', this.onDragLeave)
    this.scroller.addEventListener('drop', this.onDropEvent)
    this.ruler.addEventListener('pointerdown', this.onRulerDown)
    this.ruler.addEventListener('pointermove', this.onRulerMove)
    this.ruler.addEventListener('pointerup', this.onUp)
    this.ruler.addEventListener('wheel', this.onWheel, { passive: false })

    this.ro = new ResizeObserver(() => {
      this.dirty = true
      if (!this.fitted && this.store.duration > 0) this.zoomFit()
    })
    this.ro.observe(bodyHost)
    this.ro.observe(rulerHost)
    this.raf = requestAnimationFrame(this.frame)
  }

  setOptions(opts: ViewOptions): void {
    this.opts = opts
    this.dirty = true
    this.updateCursor()
  }

  /** Track heights changed by the user. */
  setHeights(heights: ReadonlyMap<number, number>): void {
    this.heights = heights
    this.sync()
  }

  get zoomLevel(): number {
    return Math.log(this.pps / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS)
  }

  /** Zoom slider: 0 to 1, on a log scale. Zooms around the playhead. */
  setZoomLevel(level: number): void {
    this.zoomAroundPlayhead(MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, Math.min(1, Math.max(0, level))))
  }

  zoomBy(factor: number): void {
    this.zoomAroundPlayhead(this.pps * factor)
  }

  /** Zooms with the playhead in the middle of the view (as far as the start of the edit allows). */
  private zoomAroundPlayhead(pps: number): void {
    this.zoomTo(pps, this.scroller.clientWidth / 2, this.player.time)
  }

  zoomFit(): void {
    const w = this.scroller.clientWidth
    if (w <= 0) return
    this.fitted = true
    const d = Math.max(this.store.duration, 5)
    this.zoomTo((w - PAD_L - 40) / d, 0)
    this.scroller.scrollLeft = 0
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    for (const u of this.unsubs) u()
    for (const u of this.watched.values()) u()
    this.ruler.remove()
    this.head.remove()
    this.canvas.remove()
    this.scroller.remove()
    this.line.remove()
  }

  // ---- state --------------------------------------------------------------------------------------

  private sync(): void {
    const { project, sources } = this.store.getState()
    this.rows = layoutRows(project, this.heights)
    // Redraw when a file learns something new (thumbnails, waveform).
    // By file data, not by id: a missing file dropped again keeps its id but brings new data.
    const live = new Set(sources.map((s) => s.media))
    for (const [m, u] of this.watched) {
      if (!live.has(m)) {
        u()
        this.watched.delete(m)
      }
    }
    for (const s of sources) {
      if (!this.watched.has(s.media)) this.watched.set(s.media, s.media.subscribe(() => (this.dirty = true)))
    }
    if (!this.fitted && this.store.duration > 0 && this.scroller.clientWidth > 0) this.zoomFit()
    this.dirty = true
  }

  /** Zooms so that time `t` (by default the one under `anchorX`) stays at `anchorX` on screen. */
  private zoomTo(pps: number, anchorX: number, at?: number): void {
    const t = at ?? this.xToTime(this.scroller.scrollLeft + anchorX)
    this.pps = Math.min(MAX_PPS, Math.max(MIN_PPS, pps))
    this.updateSpacer()
    this.scroller.scrollLeft = Math.max(0, this.timeToX(t) - anchorX)
    this.dirty = true
    this.onZoom?.(this.zoomLevel)
  }

  private updateSpacer(): void {
    const w = this.scroller.clientWidth
    const width = Math.max(w, this.timeToX(this.store.duration) + w * 0.6)
    const height = rowsHeight(this.rows)
    const size = `${Math.ceil(width)}x${Math.ceil(height)}`
    if (this.spacer.dataset.size === size) return
    this.spacer.dataset.size = size
    this.spacer.style.width = `${Math.ceil(width)}px`
    this.spacer.style.height = `${Math.ceil(height)}px`
  }

  private timeToX(t: number): number {
    return PAD_L + t * this.pps
  }

  private xToTime(x: number): number {
    return (x - PAD_L) / this.pps
  }

  // ---- drawing ------------------------------------------------------------------------------------

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame)
    this.updateSpacer()
    const sl = this.scroller.scrollLeft
    const st = this.scroller.scrollTop
    // Keep the playhead in view while playing.
    if (this.player.isPlaying && !this.gesture) {
      const x = this.timeToX(this.player.time) - sl
      const w = this.scroller.clientWidth
      if (x > w - 24 || x < 0) this.scroller.scrollLeft = Math.max(0, this.timeToX(this.player.time) - w * 0.15)
    }
    const scroll = `${sl}:${st}`
    if (scroll !== this.lastScroll) {
      this.lastScroll = scroll
      this.root.style.setProperty('--ptl-y', `${-st}px`)
      this.dirty = true
    }
    const px = this.timeToX(this.player.time) - this.scroller.scrollLeft
    const visible = px >= 0 && px <= this.scroller.clientWidth
    const transform = `translateX(${Math.round(px)}px)`
    if (this.line.style.transform !== transform) {
      this.line.style.transform = transform
      this.head.style.transform = transform
    }
    this.line.hidden = !visible
    this.head.hidden = !visible
    if (this.dirty) {
      this.dirty = false
      this.draw()
    }
  }

  private fit(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const host = canvas.parentElement
    if (!host) return null
    const w = host.clientWidth
    const h = host.clientHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
    }
    const ctx = canvas.getContext('2d')
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
    return ctx
  }

  private draw(): void {
    this.drawRuler()
    this.drawTracks()
  }

  private drawRuler(): void {
    const ctx = this.fit(this.ruler)
    if (!ctx) return
    const w = this.ruler.clientWidth
    const h = this.ruler.clientHeight
    const sl = this.scroller.scrollLeft
    ctx.clearRect(0, 0, w, h)
    const { fps } = this.opts
    const steps = [1, 2, 5, 10, 15].map((f) => f / fps).concat([1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600])
    const step = steps.find((s) => s * this.pps >= 64) ?? 3600
    const minor = step / (step * fps === 15 || step === 15 ? 3 : step >= 1 && step % 5 === 0 ? 5 : 2)
    const t0 = Math.max(0, this.xToTime(sl))
    const t1 = this.xToTime(sl + w)

    // In and out marks.
    const { marks } = this.store.getState()
    if (marks.in !== null || marks.out !== null) {
      const a = this.timeToX(marks.in ?? 0) - sl
      const b = this.timeToX(marks.out ?? this.store.duration) - sl
      ctx.fillStyle = 'rgba(255, 255, 255, 0.09)'
      ctx.fillRect(a, 0, b - a, h)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'
      if (marks.in !== null) ctx.fillRect(a, 0, 2, h)
      if (marks.out !== null) ctx.fillRect(b - 2, 0, 2, h)
    }

    ctx.fillStyle = '#333'
    for (let i = Math.floor(t0 / minor); i * minor <= t1; i++) {
      const x = Math.round(this.timeToX(i * minor) - sl) + 0.5
      ctx.fillRect(x - 0.5, h - 6, 1, 6)
    }
    ctx.font = `500 10px ${getComputedStyle(document.documentElement).getPropertyValue('--mono')}`
    ctx.textBaseline = 'middle'
    for (let i = Math.floor(t0 / step); i * step <= t1 + step; i++) {
      const t = i * step
      const x = Math.round(this.timeToX(t) - sl)
      ctx.fillStyle = '#4a4a4a'
      ctx.fillRect(x, h - 11, 1, 11)
      ctx.fillStyle = '#7a7a7a'
      ctx.fillText(rulerLabel(t, fps), x + 5, h / 2 - 2)
    }

    // Markers.
    for (const m of this.store.project.markers) {
      const x = this.timeToX(m.at) - sl
      if (x < -8 || x > w + 8) continue
      ctx.fillStyle = '#ededed'
      ctx.beginPath()
      ctx.moveTo(x - 5, 2)
      ctx.lineTo(x + 5, 2)
      ctx.lineTo(x + 5, 9)
      ctx.lineTo(x, 13)
      ctx.lineTo(x - 5, 9)
      ctx.closePath()
      ctx.fill()
    }
  }

  private drawTracks(): void {
    const ctx = this.fit(this.canvas)
    if (!ctx) return
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    const sl = this.scroller.scrollLeft
    const st = this.scroller.scrollTop
    const { project, sources, selection } = this.store.getState()
    const byId = new Map(sources.map((s) => [s.id, s]))
    ctx.clearRect(0, 0, w, h)
    const end = this.timeToX(this.store.duration) - sl

    for (const row of this.rows) {
      const y = row.y - st
      if (y > h || y + row.h < 0) continue
      ctx.fillStyle = '#0b0b0b'
      roundRect(ctx, 0, y, w, row.h, 6)
      ctx.fill()
      ctx.globalAlpha = row.off ? 0.35 : row.locked ? 0.6 : 1
      for (const c of project.clips) {
        if (c.track !== row.id) continue
        const x0 = this.timeToX(c.at) - sl
        const x1 = this.timeToX(clipEnd(c)) - sl
        if (x1 < 0 || x0 > w) continue
        this.drawClip(ctx, c, row, byId.get(c.source), x0, x1, y, selection.has(c.id))
      }
      ctx.globalAlpha = 1
    }

    // End of the edit.
    if (end > 0 && end < w) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.fillRect(Math.round(end), 0, 1, h)
    }

    // Markers, faint across the tracks.
    ctx.fillStyle = 'rgba(237, 237, 237, 0.18)'
    for (const m of project.markers) ctx.fillRect(Math.round(this.timeToX(m.at) - sl), 0, 1, h)

    // Where a dragged file would land.
    if (this.ghost) {
      const x0 = this.timeToX(this.ghost.at) - sl
      const x1 = this.timeToX(this.ghost.at + this.ghost.len) - sl
      for (const id of this.ghost.rows) {
        const row = this.rows.find((r) => r.id === id)
        if (!row) continue
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
        roundRect(ctx, x0, row.y - st + 1, x1 - x0, row.h - 2, 5)
        ctx.fill()
        ctx.setLineDash([4, 3])
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
        ctx.lineWidth = 1
        roundRect(ctx, x0 + 0.5, row.y - st + 1.5, x1 - x0 - 1, row.h - 3, 5)
        ctx.stroke()
        ctx.setLineDash([])
      }
    }

    if (this.snapAt !== null) {
      ctx.fillStyle = '#ededed'
      ctx.fillRect(Math.round(this.timeToX(this.snapAt) - sl), 0, 1, h)
    }

    // The razor's cut line.
    if (this.opts.tool === 'razor' && this.hover && !this.gesture) {
      const t = this.snap(this.xToTime(this.hover.x + sl), NONE).t
      const x = Math.round(this.timeToX(t) - sl) + 0.5
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, h)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  private drawClip(ctx: CanvasRenderingContext2D, c: PClip, row: Row, src: Source | undefined, x0: number, x1: number, y: number, selected: boolean): void {
    const top = y + 1
    const hh = row.h - 2
    const left = Math.max(x0, -4)
    const right = Math.min(x1, this.canvas.clientWidth + 4)
    ctx.save()
    roundRect(ctx, x0, top, x1 - x0, hh, 5)
    ctx.clip()
    ctx.fillStyle = row.kind === 'video' ? '#171717' : '#121212'
    ctx.fillRect(left, top, right - left, hh)

    if (src && !src.loading && !src.error) {
      if (row.kind === 'video') this.drawThumbs(ctx, c, src, x0, left, right, top, hh)
      else this.drawWave(ctx, c, src, x0, left, right, top, hh)
    } else {
      // Still being read: hatched.
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)'
      ctx.lineWidth = 6
      for (let x = left - hh; x < right; x += 16) {
        ctx.beginPath()
        ctx.moveTo(x, top + hh)
        ctx.lineTo(x + hh, top)
        ctx.stroke()
      }
    }

    // Name.
    const name = src?.file.name ?? ''
    if (name && x1 - x0 > 36) {
      ctx.font = `500 10.5px ${getComputedStyle(document.documentElement).getPropertyValue('--sans')}`
      ctx.textBaseline = 'middle'
      const tx = Math.max(x0, 0) + 6
      const label = c.link === null && row.kind === 'audio' && src?.kind === 'video' ? `${name}  ·  detached` : name
      const tw = Math.min(ctx.measureText(label).width, x1 - tx - 8)
      if (tw > 10) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.62)'
        roundRect(ctx, tx - 3, top + 3, tw + 6, 15, 3)
        ctx.fill()
        ctx.fillStyle = '#ededed'
        ctx.save()
        ctx.beginPath()
        ctx.rect(tx, top, tw, 20)
        ctx.clip()
        ctx.fillText(label, tx, top + 11)
        ctx.restore()
      }
    }
    if (row.kind === 'audio' && c.volume !== 1) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
      ctx.fillRect(left, top + hh * (1 - c.volume) * 0.85, right - left, 1)
    }
    // Faster or slower: the speed in the top right corner.
    const speed = speedOf(c)
    if (speed !== 1 && x1 - x0 > 40) {
      ctx.font = `600 10px ${getComputedStyle(document.documentElement).getPropertyValue('--mono')}`
      ctx.textBaseline = 'middle'
      const text = `${speed}x`
      const tw = ctx.measureText(text).width + 8
      const bx = Math.min(x1, this.canvas.clientWidth) - tw - 4
      ctx.fillStyle = '#3291ff'
      roundRect(ctx, bx, top + 3, tw, 15, 3)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.fillText(text, bx + 4, top + 11)
    }
    ctx.restore()

    ctx.lineWidth = selected ? 2 : 1
    ctx.strokeStyle = selected ? '#3291ff' : 'rgba(255, 255, 255, 0.1)'
    const inset = selected ? 1 : 0.5
    roundRect(ctx, x0 + inset, top + inset, x1 - x0 - inset * 2, hh - inset * 2, 5)
    ctx.stroke()
  }

  private drawThumbs(ctx: CanvasRenderingContext2D, c: PClip, src: Source, x0: number, left: number, right: number, top: number, hh: number): void {
    const info = src.media.info.video
    const aspect = info && info.height ? info.width / info.height : 16 / 9
    const tileW = Math.max(16, hh * aspect)
    const first = Math.floor((left - x0) / tileW)
    for (let i = Math.max(0, first); x0 + i * tileW < right; i++) {
      const x = x0 + i * tileW
      const t = src.kind === 'image' ? 0 : sourceAt(c, c.at + Math.min(clipLen(c), ((i + 0.5) * tileW) / this.pps))
      const thumb: Thumb | null = src.media.thumbAt(t)
      if (!thumb) continue
      const b = thumb.bitmap
      const s = Math.max(tileW / b.width, hh / b.height)
      const sw = tileW / s
      const sh = hh / s
      ctx.globalAlpha *= 0.92
      ctx.drawImage(b, (b.width - sw) / 2, (b.height - sh) / 2, sw, sh, x, top, tileW, hh)
      ctx.globalAlpha /= 0.92
    }
  }

  private drawWave(ctx: CanvasRenderingContext2D, c: PClip, src: Source, x0: number, left: number, right: number, top: number, hh: number): void {
    const peaks = src.media.peaks
    if (!peaks) return
    const rate = src.media.peakRate
    const mid = top + hh * 0.58
    const amp = hh * 0.38 * Math.min(1.5, c.volume)
    ctx.fillStyle = '#5f5f5f'
    const secPerPx = speedOf(c) / this.pps
    for (let x = Math.floor(left); x < right; x++) {
      const s0 = c.in + (x - x0) * secPerPx
      if (s0 < c.in || s0 >= c.out) continue
      const b0 = Math.floor(s0 * rate)
      const b1 = Math.min(peaks.length, Math.max(b0 + 1, Math.ceil((s0 + secPerPx) * rate)))
      let p = 0
      for (let b = b0; b < b1; b++) if (peaks[b] > p) p = peaks[b]
      const bar = Math.max(0.5, p * amp)
      ctx.fillRect(x, mid - bar, 1, bar * 2)
    }
  }

  // ---- hit testing --------------------------------------------------------------------------------

  private local(e: { clientX: number; clientY: number }) {
    const r = this.scroller.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private rowAt(contentY: number): Row | null {
    return this.rows.find((r) => contentY >= r.y - 2 && contentY < r.y + r.h + 2) ?? null
  }

  private hit(x: number, y: number): { row: Row | null; clip: PClip | null; edge: 'start' | 'end' | null; t: number } {
    const cx = x + this.scroller.scrollLeft
    const cy = y + this.scroller.scrollTop
    const t = this.xToTime(cx)
    const row = this.rowAt(cy)
    if (!row) return { row, clip: null, edge: null, t }
    const p = this.store.project
    for (const c of p.clips) {
      if (c.track !== row.id) continue
      const x0 = this.timeToX(c.at)
      const x1 = this.timeToX(clipEnd(c))
      if (cx < x0 - EDGE || cx > x1 + EDGE) continue
      const near0 = Math.abs(cx - x0) <= EDGE && x1 - x0 > EDGE * 3
      const near1 = Math.abs(cx - x1) <= EDGE && x1 - x0 > EDGE * 3
      if (cx >= x0 && cx <= x1) return { row, clip: c, edge: near0 ? 'start' : near1 ? 'end' : null, t }
      if (near0) return { row, clip: c, edge: 'start', t }
      if (near1) return { row, clip: c, edge: 'end', t }
    }
    return { row, clip: null, edge: null, t }
  }

  /** Sticks `t` to the nearest edit point, the playhead or a marker, within a few pixels. */
  private snap(t: number, ignore: ReadonlySet<number>): { t: number; line: number | null } {
    if (!this.opts.snapping) return { t, line: null }
    const best = this.nearestSnap([t], ignore)
    return best ? { t: t + best.delta, line: best.at } : { t, line: null }
  }

  private nearestSnap(times: number[], ignore: ReadonlySet<number>): { delta: number; at: number } | null {
    const p = this.store.project
    const pts = new Set<number>([0, this.player.time])
    const others: Project = ignore.size ? { ...p, clips: p.clips.filter((c) => !ignore.has(c.id)) } : p
    for (const e of editPoints(others)) pts.add(e)
    for (const m of p.markers) pts.add(m.at)
    const { marks } = this.store.getState()
    if (marks.in !== null) pts.add(marks.in)
    if (marks.out !== null) pts.add(marks.out)
    const limit = SNAP_PX / this.pps
    let best: { delta: number; at: number } | null = null
    for (const t of times) {
      for (const s of pts) {
        const d = s - t
        if (Math.abs(d) <= limit && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, at: s }
      }
    }
    return best
  }

  private updateCursor(edge: boolean = false): void {
    this.scroller.style.cursor = this.opts.tool === 'razor' ? 'crosshair' : edge ? 'ew-resize' : ''
  }

  // ---- pointer ------------------------------------------------------------------------------------

  private onScroll = () => {
    this.dirty = true
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    // The scrollbars belong to the scroller itself.
    if (e.offsetX > this.scroller.clientWidth || e.offsetY > this.scroller.clientHeight) return
    const { x, y } = this.local(e)
    const h = this.hit(x, y)
    const p = this.store.project
    const locked = h.row?.locked ?? false

    if (this.opts.tool === 'razor') {
      if (!h.clip || locked) return
      const t = this.snap(h.t, NONE).t
      const next = splitAt(p, t, e.shiftKey ? NONE : new Set([h.clip.id]))
      this.store.commit(next)
      return
    }

    this.scroller.setPointerCapture(e.pointerId)
    if (h.clip && h.edge && !locked) {
      this.store.select(withLinked(p, [h.clip.id]))
      this.gesture = { kind: 'trim', clip: h.clip, edge: h.edge, before: this.store.beginGesture() }
      return
    }
    if (h.clip) {
      const sel = this.store.getState().selection
      if (e.shiftKey) {
        const group = withLinked(p, [h.clip.id])
        const next = new Set(sel)
        const on = sel.has(h.clip.id)
        for (const id of group) {
          if (on) next.delete(id)
          else next.add(id)
        }
        this.store.select(next)
      } else if (!sel.has(h.clip.id)) {
        this.store.select(withLinked(p, [h.clip.id]))
      }
      this.gesture = { kind: 'pending', clip: h.clip, x, y, shift: e.shiftKey }
      return
    }
    // Empty space: deselect and move the playhead there.
    this.store.select(NONE)
    this.gesture = { kind: 'scrub' }
    this.seekTo(h.t)
  }

  private onMove = (e: PointerEvent): void => {
    const { x, y } = this.local(e)
    this.hover = { x, y }
    const g = this.gesture
    if (!g) {
      const h = this.hit(x, y)
      this.updateCursor(this.opts.tool === 'select' && !!h.edge && !h.row?.locked)
      if (this.opts.tool === 'razor') this.dirty = true
      return
    }
    const p = this.store.project
    if (g.kind === 'scrub') {
      this.seekTo(this.xToTime(x + this.scroller.scrollLeft))
      return
    }
    if (g.kind === 'pending') {
      if (Math.hypot(x - g.x, y - g.y) < 4) return
      if (trackOf(p, g.clip.track)?.locked) return
      this.gesture = { kind: 'move', clip: g.clip, x: g.x, y: g.y, before: this.store.beginGesture(), ids: this.store.getState().selection }
      this.onMove(e)
      return
    }
    if (g.kind === 'move') {
      const base = g.before
      let dt = (x - g.x) / this.pps
      const moving = withLinked(base, g.ids)
      const sel = base.clips.filter((c) => moving.has(c.id))
      const best = this.opts.snapping ? this.nearestSnap(sel.flatMap((c) => [c.at + dt, clipEnd(c) + dt]), moving) : null
      if (best) dt += best.delta
      this.snapAt = best ? best.at : null
      const rows = layoutRows(base, this.heights)
      const from = rows.find((r) => r.id === g.clip.track)!
      const sameKind = rows.filter((r) => r.kind === from.kind)
      const cy = y + this.scroller.scrollTop
      let to = sameKind.findIndex((r) => cy >= r.y - 2 && cy < r.y + r.h + 2)
      if (to < 0) to = cy < sameKind[0].y ? 0 : cy > sameKind.at(-1)!.y + sameKind.at(-1)!.h ? sameKind.length - 1 : sameKind.indexOf(from)
      const dTrack = to - sameKind.indexOf(from)
      this.store.preview(moveClips(base, g.ids, dt, dTrack))
      return
    }
    if (g.kind === 'trim') {
      const t = this.snap(this.xToTime(x + this.scroller.scrollLeft), withLinked(g.before, [g.clip.id]))
      this.snapAt = t.line
      this.store.preview(trimEdge(g.before, g.clip.id, g.edge, t.t, this.store.shapes()))
    }
  }

  private onUp = (e: PointerEvent) => {
    const g = this.gesture
    this.gesture = null
    this.snapAt = null
    this.dirty = true
    if (this.scroller.hasPointerCapture(e.pointerId)) this.scroller.releasePointerCapture(e.pointerId)
    if (!g) return
    if (g.kind === 'pending' && !g.shift) this.store.select(withLinked(this.store.project, [g.clip.id]))
    if (g.kind === 'move' || g.kind === 'trim') this.store.endGesture(g.before)
  }

  private onLeave = () => {
    this.hover = null
    this.dirty = true
  }

  private onRulerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    this.ruler.setPointerCapture(e.pointerId)
    this.gesture = { kind: 'scrub' }
    this.seekTo(this.xToTime(e.offsetX + this.scroller.scrollLeft))
  }

  private onRulerMove = (e: PointerEvent) => {
    if (this.gesture?.kind === 'scrub') this.seekTo(this.xToTime(e.offsetX + this.scroller.scrollLeft))
  }

  private seekTo(t: number): void {
    if (this.player.isPlaying) this.player.pause()
    this.player.seek(Math.max(0, Math.min(t, this.store.duration)))
  }

  private onWheel = (e: WheelEvent) => {
    if (e.altKey) {
      // Alt + wheel zooms where the pointer is.
      e.preventDefault()
      const x = e.clientX - this.scroller.getBoundingClientRect().left
      this.zoomTo(this.pps * Math.exp(-e.deltaY * 0.0025), x, this.xToTime(x + this.scroller.scrollLeft))
      return
    }
    if (e.ctrlKey || e.metaKey) {
      // Ctrl/Cmd + wheel (or a pinch) does nothing here: never the page's zoom either.
      e.preventDefault()
      return
    }
    // A plain wheel scrolls through time (like CapCut); Shift or a trackpad's sideways swipe too.
    if (!e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY) && e.currentTarget === this.ruler) {
      e.preventDefault()
      this.scroller.scrollLeft += e.deltaY
    }
  }

  // ---- drag and drop from the assets panel -----------------------------------------------------------

  private dropTarget(e: DragEvent): { target: DropTarget; len: number; rows: number[] } | null {
    if (draggedSource === null || !e.dataTransfer?.types.includes(SOURCE_MIME)) return null
    const shape = this.store.shapes().get(draggedSource)
    if (!shape) return null
    const { x, y } = this.local(e)
    const row = this.rowAt(y + this.scroller.scrollTop)
    const len = shape.still ? 5 : shape.duration
    let at = Math.max(0, this.xToTime(x + this.scroller.scrollLeft))
    if (this.opts.snapping) {
      const best = this.nearestSnap([at, at + len], NONE)
      if (best) at = Math.max(0, at + best.delta)
    }
    const target = { source: draggedSource, at, row }
    return { target, len, rows: landingRows(this.store.project, this.rows, shape.hasVideo, shape.hasAudio, row, at, len) }
  }

  private onDragOver = (e: DragEvent) => {
    const d = this.dropTarget(e)
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer!.dropEffect = 'copy'
    this.ghost = { at: d.target.at, len: d.len, rows: d.rows }
    this.dirty = true
  }

  private onDragLeave = () => {
    this.ghost = null
    this.dirty = true
  }

  private onDropEvent = (e: DragEvent) => {
    const d = this.dropTarget(e)
    this.ghost = null
    this.dirty = true
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    this.onDrop?.(d.target)
  }
}

/**
 * The tracks a source dropped at `row` lands on: the picture on the video track under the pointer (or
 * V1), the sound on the audio track under the pointer, or else the first audio track free there.
 */
export function landingRows(p: Project, rows: Row[], hasVideo: boolean, hasAudio: boolean, row: Row | null, at: number, len: number): number[] {
  const out: number[] = []
  const vids = rows.filter((r) => r.kind === 'video')
  const auds = rows.filter((r) => r.kind === 'audio')
  if (hasVideo) {
    if (row?.kind === 'video' && !row.locked) out.push(row.id)
    else {
      // The lowest video track with room for it: an overlay added at the playhead goes above what is there.
      const free = [...vids].reverse().find((r) => !r.locked && !p.clips.some((c) => c.track === r.id && c.at < at + len - 1e-6 && clipEnd(c) > at + 1e-6))
      out.push((free ?? vids.at(-1)!).id)
    }
  }
  if (hasAudio) {
    if (row?.kind === 'audio' && !row.locked) out.push(row.id)
    else {
      const free = auds.find((r) => !r.locked && !p.clips.some((c) => c.track === r.id && c.at < at + len - 1e-6 && clipEnd(c) > at + 1e-6))
      out.push((free ?? auds.at(-1)!).id)
    }
  }
  return out
}

function rulerLabel(t: number, fps: number): string {
  const whole = Math.round(t * fps) % fps === 0
  if (!whole) return `${Math.round((t % 1) * fps)}f`
  const s = Math.round(t)
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.min(r, w / 2, h / 2))
}
