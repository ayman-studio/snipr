import { forwardRef, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react'
import { setTrack } from '../../core/project'
import type { ProjectPlayer } from '../../core/projectPlayer'
import type { ProjectStore } from '../../core/projectStore'
import { EyeIcon, LockIcon, SpeakerIcon } from '../icons'
import { type DropTarget, ProjectTimelineView, type PTool } from './projectTimelineView'
import { layoutRows, MAX_TRACK_H, MIN_TRACK_H, type Row } from './trackLayout'

export interface ProjectTimelineHandle {
  zoomBy: (factor: number) => void
  zoomFit: () => void
  setZoomLevel: (level: number) => void
}

interface Props {
  store: ProjectStore
  player: ProjectPlayer
  tool: PTool
  snapping: boolean
  fps: number
  onZoom: (level: number) => void
  onDrop: (target: DropTarget) => void
}

/** The tracks: their headers in React (buttons), the clips on canvases (see projectTimelineView). */
export const ProjectTimeline = forwardRef<ProjectTimelineHandle, Props>(function ProjectTimeline({ store, player, tool, snapping, fps, onZoom, onDrop }, ref) {
  const root = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const view = useRef<ProjectTimelineView | null>(null)
  const project = useSyncExternalStore(store.subscribe, () => store.getState().project)
  const heads = useRef<HTMLDivElement>(null)
  const [heights, setHeights] = useState<ReadonlyMap<number, number>>(() => new Map())
  const rows = layoutRows(project, heights)
  const callbacks = useRef({ onZoom, onDrop })
  useEffect(() => {
    callbacks.current = { onZoom, onDrop }
  })

  useEffect(() => {
    const v = new ProjectTimelineView(root.current!, ruler.current!, body.current!, store, player)
    v.onZoom = (l) => callbacks.current.onZoom(l)
    v.onDrop = (t) => callbacks.current.onDrop(t)
    view.current = v
    return () => v.destroy()
  }, [store, player])

  useEffect(() => {
    view.current?.setOptions({ tool, snapping, fps })
  }, [tool, snapping, fps])

  useEffect(() => {
    view.current?.setHeights(heights)
  }, [heights])

  // The wheel over the track headers scrolls the tracks up and down (and zooms with Ctrl, like over the tracks).
  useEffect(() => {
    const el = heads.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) view.current?.zoomBy(Math.exp(-e.deltaY * 0.0025))
      else view.current?.scrollTracks(e.deltaY || e.deltaX)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  /** Dragging the bottom edge of a track header makes the track taller or shorter. */
  const startResize = (e: React.PointerEvent, row: Row) => {
    e.preventDefault()
    e.stopPropagation()
    const startY = e.clientY
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const h = Math.round(Math.min(MAX_TRACK_H, Math.max(MIN_TRACK_H, row.h + ev.clientY - startY)))
      setHeights((prev) => new Map(prev).set(row.id, h))
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (f) => view.current?.zoomBy(f),
      zoomFit: () => view.current?.zoomFit(),
      setZoomLevel: (l) => view.current?.setZoomLevel(l),
    }),
    [],
  )

  const toggle = (id: number, patch: { off?: boolean; locked?: boolean }) => store.commit(setTrack(store.project, id, patch))

  return (
    <div className="ptl" ref={root}>
      <div className="ptl-corner" />
      <div className="ptl-ruler-host" ref={ruler} />
      <div className="ptl-heads" ref={heads}>
        <div className="ptl-heads-inner">
          {rows.map((r) => (
            <div key={r.id} className={`ptl-track-head is-${r.kind}`} style={{ top: r.y, height: r.h }}>
              <b>{r.name}</b>
              <button
                type="button"
                className={r.off ? 'ptl-toggle is-on' : 'ptl-toggle'}
                onClick={() => toggle(r.id, { off: !r.off })}
                aria-pressed={r.off}
                data-tip={r.kind === 'video' ? (r.off ? 'show this track' : 'hide this track') : r.off ? 'unmute this track' : 'mute this track'}
              >
                {r.kind === 'video' ? <EyeIcon off={r.off} /> : <SpeakerIcon off={r.off} />}
              </button>
              <button
                type="button"
                className={r.locked ? 'ptl-toggle is-on' : 'ptl-toggle'}
                onClick={() => toggle(r.id, { locked: !r.locked })}
                aria-pressed={r.locked}
                data-tip={r.locked ? 'unlock this track' : 'lock this track'}
              >
                <LockIcon open={!r.locked} />
              </button>
              <span
                className="ptl-resize"
                onPointerDown={(e) => startResize(e, r)}
                onDoubleClick={() =>
                  setHeights((prev) => {
                    const next = new Map(prev)
                    next.delete(r.id)
                    return next
                  })
                }
                role="separator"
                aria-orientation="horizontal"
                aria-label={`Resize ${r.name}`}
                data-tip="drag to resize · double-click to reset"
              />
            </div>
          ))}
        </div>
      </div>
      <div className="ptl-body" ref={body} aria-label="Timeline. Drag files here from the assets. Click a clip to select it, drag it to move it, drag its edges to trim it." />
    </div>
  )
})
