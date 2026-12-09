import { forwardRef, useEffect, useImperativeHandle, useRef, useSyncExternalStore } from 'react'
import { setTrack } from '../../core/project'
import type { ProjectPlayer } from '../../core/projectPlayer'
import type { ProjectStore } from '../../core/projectStore'
import { EyeIcon, LockIcon, SpeakerIcon } from '../icons'
import { type DropTarget, ProjectTimelineView, type PTool } from './projectTimelineView'
import { layoutRows } from './trackLayout'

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
  const rows = layoutRows(project)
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
      <div className="ptl-heads">
        <div className="ptl-heads-inner">
          {rows.map((r) => (
            <div key={r.id} className={`ptl-track-head is-${r.kind}`} style={{ top: r.y, height: r.h }}>
              <b>{r.name}</b>
              <button
                type="button"
                className={r.off ? 'ptl-toggle is-on' : 'ptl-toggle'}
                onClick={() => toggle(r.id, { off: !r.off })}
                aria-pressed={r.off}
                title={r.kind === 'video' ? (r.off ? 'Show this track' : 'Hide this track') : r.off ? 'Unmute this track' : 'Mute this track'}
              >
                {r.kind === 'video' ? <EyeIcon off={r.off} /> : <SpeakerIcon off={r.off} />}
              </button>
              <button
                type="button"
                className={r.locked ? 'ptl-toggle is-on' : 'ptl-toggle'}
                onClick={() => toggle(r.id, { locked: !r.locked })}
                aria-pressed={r.locked}
                title={r.locked ? 'Unlock this track' : 'Lock this track'}
              >
                <LockIcon open={!r.locked} />
              </button>
            </div>
          ))}
        </div>
      </div>
      <div className="ptl-body" ref={body} aria-label="Timeline. Drag files here from the assets. Click a clip to select it, drag it to move it, drag its edges to trim it." />
    </div>
  )
})
