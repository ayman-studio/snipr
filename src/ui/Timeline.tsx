import { forwardRef, useEffect, useImperativeHandle, useRef, useSyncExternalStore } from 'react'
import type { MediaData } from '../core/media'
import type { Player } from '../core/player'
import type { EditorStore } from '../core/store'
import { ADVANCED_LAYOUT, SIMPLE_LAYOUT, TRACK_TOP, TimelineView, timelineHeight, type Tool } from './timelineView'

/** Thumbnail height requested from the worker: the track height at 2x pixel density. */
export const THUMB_HEIGHT_PX = 116

export interface TimelineHandle {
  zoomBy: (factor: number) => void
  zoomFit: () => void
}

interface Props {
  store: EditorStore
  player: Player
  media: MediaData
  /** Advanced editor: a video track and an audio track with their headers, instead of one strip. */
  advanced?: boolean
  tool?: Tool
  snapping?: boolean
  /** Name written on the clips (advanced editor). */
  label?: string
}

export const Timeline = forwardRef<TimelineHandle, Props>(function Timeline(
  { store, player, media, advanced = false, tool = 'select', snapping = false, label },
  ref,
) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const view = useRef<TimelineView | null>(null)
  const layout = advanced ? ADVANCED_LAYOUT : SIMPLE_LAYOUT
  const muted = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.muted,
  )

  useEffect(() => {
    const v = new TimelineView(canvas.current!, playhead.current!, store, player, media, { layout, label: advanced ? label : undefined })
    view.current = v
    return () => v.destroy()
  }, [store, player, media, layout, advanced, label])

  useEffect(() => {
    view.current?.setTool(advanced ? tool : 'select')
    view.current?.setSnapping(advanced && snapping)
  }, [tool, snapping, advanced, layout, label])

  useImperativeHandle(ref, () => ({ zoomBy: (f) => view.current?.zoomBy(f), zoomFit: () => view.current?.zoomFit() }), [])

  return (
    <div className={advanced ? 'timeline has-tracks' : 'timeline'} style={{ height: timelineHeight(layout) }}>
      {advanced && (
        <div className="track-heads" style={{ paddingTop: TRACK_TOP, gap: layout.gap }}>
          <div className="track-head" style={{ height: layout.thumbH }}>
            <b>V1</b>
          </div>
          <div className="track-head" style={{ height: layout.waveH }}>
            <b>A1</b>
            <button
              type="button"
              className={muted ? 'track-toggle is-on' : 'track-toggle'}
              onClick={() => player.toggleMute()}
              aria-pressed={muted}
              title="Mute this track"
            >
              M
            </button>
          </div>
        </div>
      )}
      <div className="timeline-body">
        <canvas ref={canvas} aria-label="Timeline. Click to move the playhead, drag to select a passage." />
        <div ref={playhead} className="playhead" aria-hidden="true" />
      </div>
    </div>
  )
})
