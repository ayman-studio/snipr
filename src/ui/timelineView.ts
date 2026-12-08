// The timeline, drawn on one canvas outside React. It redraws only when the edit, the media data, the
// zoom or the size changes. The playhead is a separate DOM element moved with a transform every frame,
// so playback never triggers a canvas redraw or a React render.

import { type Clip, clipLength, locate } from '../core/edit'
import type { MediaData } from '../core/media'
import type { Player } from '../core/player'
import type { EditorStore, Selection } from '../core/store'

const PAD = 14
const RULER_H = 26
const TRACK_TOP = RULER_H + 6
const THUMB_H = 58
const WAVE_H = 30
const TRACK_H = THUMB_H + WAVE_H
export const TIMELINE_HEIGHT = TRACK_TOP + TRACK_H + 10
const CLIP_GAP = 3
const MAX_PX_PER_SEC = 600

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

type Drag =
  | { kind: 'scrub' }
  | { kind: 'pending'; x: number; t: number }
  | { kind: 'range'; anchor: number }

export class TimelineView {
  private ctx: CanvasRenderingContext2D
  private width = 0
  private zoom = 1
  /** Timeline time shown at the left edge. */
  private scroll = 0
  private drag: Drag | null = null
  private drawQueued = false
  private raf = 0
  private lastPlayheadX = NaN
  private unsubs: (() => void)[] = []
  private resizeObserver: ResizeObserver
  private colors = { clip: '', wave: '', waveBg: '', ruler: '', rulerFont: '', accent: '', accentSoft: '' }

  private canvas: HTMLCanvasElement
  private playhead: HTMLElement
  private store: EditorStore
  private player: Player
  private media: MediaData

  constructor(canvas: HTMLCanvasElement, playhead: HTMLElement, store: EditorStore, player: Player, media: MediaData) {
    this.canvas = canvas
    this.playhead = playhead
    this.store = store
    this.player = player
    this.media = media
    this.ctx = canvas.getContext('2d')!
    this.readColors()
    this.unsubs.push(store.subscribe(this.requestDraw), media.subscribe(this.requestDraw))
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas.parentElement!)
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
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
    this.canvas.removeEventListener('wheel', this.onWheel)
  }

  zoomBy(factor: number, aroundX = this.width / 2): void {
    const t = this.timeAt(aroundX)
    const max = Math.max(1, (MAX_PX_PER_SEC * this.duration) / Math.max(1, this.width - 2 * PAD))
    this.zoom = Math.min(max, Math.max(1, this.zoom * factor))
    this.scroll = t - (aroundX - PAD) / this.pps
    this.clampScroll()
    this.requestDraw()
  }

  // ---- geometry -------------------------------------------------------------------------------

  private get duration() {
    return Math.max(this.store.duration, 0.001)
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

  private clampScroll() {
    const visible = (this.width - 2 * PAD) / this.pps
    this.scroll = Math.min(Math.max(0, this.scroll), Math.max(0, this.duration - visible))
  }

  private resize() {
    const parent = this.canvas.parentElement!
    const dpr = window.devicePixelRatio || 1
    this.width = parent.clientWidth
    this.canvas.width = Math.round(this.width * dpr)
    this.canvas.height = Math.round(TIMELINE_HEIGHT * dpr)
    this.canvas.style.width = `${this.width}px`
    this.canvas.style.height = `${TIMELINE_HEIGHT}px`
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.clampScroll()
    this.draw()
  }

  private readColors() {
    this.colors = {
      clip: css('--tl-clip'),
      wave: css('--tl-wave'),
      waveBg: css('--tl-wave-bg'),
      ruler: css('--muted'),
      rulerFont: `11px ${css('--mono')}`,
      accent: css('--accent'),
      accentSoft: css('--accent-soft'),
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
    ctx.clearRect(0, 0, width, TIMELINE_HEIGHT)

    this.drawRuler()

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

    if (selection?.kind === 'range') {
      const a = this.xAt(Math.min(selection.a, selection.b))
      const b = this.xAt(Math.max(selection.a, selection.b))
      ctx.fillStyle = c.accentSoft
      ctx.fillRect(a, TRACK_TOP - 4, b - a, TRACK_H + 8)
      ctx.fillStyle = c.accent
      ctx.fillRect(a - 1, TRACK_TOP - 4, 2, TRACK_H + 8)
      ctx.fillRect(b - 1, TRACK_TOP - 4, 2, TRACK_H + 8)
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
    const left = x0 + CLIP_GAP / 2
    const w = Math.max(1, x1 - x0 - CLIP_GAP)
    const r = Math.min(7, w / 2)

    ctx.save()
    ctx.beginPath()
    ctx.roundRect(left, TRACK_TOP, w, TRACK_H, r)
    ctx.clip()
    ctx.fillStyle = c.clip
    ctx.fillRect(left, TRACK_TOP, w, THUMB_H)
    ctx.fillStyle = c.waveBg
    ctx.fillRect(left, TRACK_TOP + THUMB_H, w, WAVE_H)

    // Thumbnails, tiled from the clip's own start so they don't swim while scrolling.
    const first = media.thumbs[0]
    if (first) {
      const aspect = first.bitmap.width / first.bitmap.height
      const tileW = Math.max(16, THUMB_H * aspect)
      const startTile = Math.max(0, Math.floor((0 - left) / tileW))
      for (let x = left + startTile * tileW; x < left + w && x < this.width; x += tileW) {
        const local = ((x + tileW / 2 - left) / w) * clipLength(clip)
        const thumb = media.thumbAt(clip.start + Math.min(local, clipLength(clip)))
        if (thumb) ctx.drawImage(thumb.bitmap, x, TRACK_TOP, tileW, THUMB_H)
      }
    }

    // Waveform: one bar per pixel column, peak of the source range under it.
    const peaks = media.peaks
    if (peaks) {
      const rate = media.peakRate
      const mid = TRACK_TOP + THUMB_H + WAVE_H / 2
      const half = WAVE_H / 2 - 3
      ctx.fillStyle = c.wave
      const from = Math.max(Math.floor(left), 0)
      const to = Math.min(Math.ceil(left + w), this.width)
      const secPerPx = clipLength(clip) / w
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
    ctx.restore()

    if (selected) {
      ctx.strokeStyle = c.accent
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.roundRect(left + 1, TRACK_TOP + 1, w - 2, TRACK_H - 2, r)
      ctx.stroke()
    }
  }

  // ---- interaction --------------------------------------------------------------------------------

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    this.canvas.setPointerCapture(e.pointerId)
    const { x, y } = this.local(e)
    const t = this.timeAt(x)
    const sel = this.store.getState().selection
    const playheadX = this.xAt(this.player.time)

    if (sel?.kind === 'range' && y >= TRACK_TOP - 4) {
      // Grab an edge of the current selection to adjust it.
      const ax = this.xAt(sel.a)
      const bx = this.xAt(sel.b)
      if (Math.abs(x - bx) <= 8) {
        this.drag = { kind: 'range', anchor: sel.a }
        return
      }
      if (Math.abs(x - ax) <= 8) {
        this.drag = { kind: 'range', anchor: sel.b }
        return
      }
    }
    if (y < TRACK_TOP || Math.abs(x - playheadX) <= 7) {
      this.drag = { kind: 'scrub' }
      if (this.player.isPlaying) this.player.pause()
      this.player.seek(t)
      return
    }
    this.drag = { kind: 'pending', x, t }
  }

  private onPointerMove = (e: PointerEvent) => {
    const { x, y } = this.local(e)
    if (!this.drag) {
      const playheadX = this.xAt(this.player.time)
      this.canvas.style.cursor = y < TRACK_TOP || Math.abs(x - playheadX) <= 7 ? 'ew-resize' : 'pointer'
      return
    }
    const t = this.timeAt(x)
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
    const drag = this.drag
    this.drag = null
    if (!drag || drag.kind !== 'pending') return
    // A click: move the playhead there and select the clip under it.
    const t = this.timeAt(this.local(e).x)
    this.player.seek(t)
    const loc = locate(this.store.getState().clips, t)
    const selection: Selection = loc ? { kind: 'clip', id: loc.clip.id } : null
    this.store.select(selection)
  }

  private onWheel = (e: WheelEvent) => {
    const { x } = this.local(e)
    if (e.ctrlKey || e.metaKey) {
      // Pinch on a trackpad, or Ctrl/Cmd + wheel.
      e.preventDefault()
      this.zoomBy(Math.exp(-e.deltaY * 0.01), x)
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
