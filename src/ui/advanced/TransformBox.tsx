// Over the viewer: click a picture to select its clip, drag it to move it in the frame, drag a corner of
// its box to resize it (from its centre, keeping its shape). It snaps to the centre and the edges of
// the frame, and to its fitted size. The box follows the playhead every frame, straight in the DOM.

import { useEffect, useRef } from 'react'
import { IDENTITY, MAX_SCALE, MIN_SCALE, type Rect, type Transform } from '../../core/frame'
import { type PClip, setTransform, trackOf, withLinked } from '../../core/project'
import type { ProjectPlayer } from '../../core/projectPlayer'
import type { ProjectStore } from '../../core/projectStore'
import { clipRect } from '../../core/sources'

interface Props {
  store: ProjectStore
  player: ProjectPlayer
  size: { width: number; height: number }
}

/** How close (in screen pixels) an edge or the centre must come to snap. */
const SNAP_PX = 7
const CORNERS = ['nw', 'ne', 'sw', 'se'] as const

export function TransformBox({ store, player, size }: Props) {
  const layer = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const guideV = useRef<HTMLDivElement>(null)
  const guideH = useRef<HTMLDivElement>(null)
  const W = size.width
  const H = size.height

  /** The selected video clip, when it is seen at the playhead. */
  const target = (): PClip | null => {
    const { project, selection } = store.getState()
    const picked = project.clips.filter((c) => selection.has(c.id) && trackOf(project, c.track)?.kind === 'video')
    if (picked.length !== 1) return null
    return player.layersAt(player.time).find((c) => c.id === picked[0].id) ?? null
  }

  const rectOf = (c: PClip): Rect => clipRect(c, store.source(c.source), W, H)

  // The box follows the clip every frame (playback, undo, the properties panel…).
  useEffect(() => {
    let raf = 0
    let last = ''
    const tick = () => {
      const c = target()
      const el = box.current
      if (el) {
        const r = c ? rectOf(c) : null
        const key = r ? `${r.x},${r.y},${r.w},${r.h}` : ''
        if (key !== last) {
          last = key
          if (!r) el.hidden = true
          else {
            el.hidden = false
            el.style.left = `${(r.x / W) * 100}%`
            el.style.top = `${(r.y / H) * 100}%`
            el.style.width = `${(r.w / W) * 100}%`
            el.style.height = `${(r.h / H) * 100}%`
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the store and the player live.
  }, [store, player, W, H])

  const showGuides = (v: number | null, h: number | null) => {
    if (guideV.current) {
      guideV.current.hidden = v === null
      if (v !== null) guideV.current.style.left = `${v * 100}%`
    }
    if (guideH.current) {
      guideH.current.hidden = h === null
      if (h !== null) guideH.current.style.top = `${h * 100}%`
    }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !layer.current) return
    e.preventDefault()
    const bounds = layer.current.getBoundingClientRect()
    const fx = ((e.clientX - bounds.left) / bounds.width) * W
    const fy = ((e.clientY - bounds.top) / bounds.height) * H
    const corner = (e.target as HTMLElement).dataset.corner
    const inside = (r: Rect) => fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h

    let clip = target()
    if (!corner && !(clip && inside(rectOf(clip)))) {
      // Pick the picture in front under the pointer.
      clip = player.layersAt(player.time).find((c) => inside(rectOf(c))) ?? null
      store.select(clip ? withLinked(store.project, [clip.id]) : new Set())
    }
    if (!clip) return

    const id = clip.id
    const ids = new Set([id])
    const base = store.beginGesture()
    const start: Transform = clip.fit ?? IDENTITY
    const r0 = rectOf(clip)
    const pxX = W / bounds.width
    const pxY = H / bounds.height
    // Centre of the picture on screen (resizing goes from there).
    const cx = bounds.left + ((r0.x + r0.w / 2) / W) * bounds.width
    const cy = bounds.top + ((r0.y + r0.h / 2) / H) * bounds.height
    const d0 = Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy))
    let moved = false

    const move = (ev: PointerEvent) => {
      const dxPx = ev.clientX - e.clientX
      const dyPx = ev.clientY - e.clientY
      if (!moved && Math.hypot(dxPx, dyPx) < 3) return
      moved = true
      let next: Transform
      if (corner) {
        let scale = (start.scale * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / d0
        // Snaps to the fitted size.
        if (Math.abs(scale - 1) * Math.min(bounds.width, bounds.height) < SNAP_PX) scale = 1
        next = { ...start, scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) }
        showGuides(null, null)
      } else {
        const sx = snap(r0.x + dxPx * pxX, r0.w, W, SNAP_PX * pxX)
        const sy = snap(r0.y + dyPx * pxY, r0.h, H, SNAP_PX * pxY)
        next = { ...start, x: start.x + (sx.pos - r0.x) / W, y: start.y + (sy.pos - r0.y) / H }
        showGuides(sx.line, sy.line)
      }
      store.preview(setTransform(base, ids, next))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      showGuides(null, null)
      store.endGesture(base)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return (
    <div className="adv-hit" ref={layer} onPointerDown={onPointerDown}>
      <div className="adv-guide is-v" ref={guideV} hidden />
      <div className="adv-guide is-h" ref={guideH} hidden />
      <div className="adv-box" ref={box} hidden>
        {CORNERS.map((c) => (
          <span key={c} className={`adv-handle is-${c}`} data-corner={c} />
        ))}
      </div>
    </div>
  )
}

/**
 * Snaps a span [pos, pos + len) of a frame of length `total` so that its start, middle or end lands on
 * the frame's start, middle or end, when one is within `within`. Returns the position and the guide
 * line to show (a fraction of the frame), if any.
 */
function snap(pos: number, len: number, total: number, within: number): { pos: number; line: number | null } {
  let best = within
  let out = { pos, line: null as number | null }
  for (const target of [0, total / 2, total]) {
    for (const k of [0, 0.5, 1]) {
      const d = target - (pos + len * k)
      if (Math.abs(d) < best) {
        best = Math.abs(d)
        out = { pos: pos + d, line: target / total }
      }
    }
  }
  return out
}
