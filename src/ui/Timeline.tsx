import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import type { MediaData } from '../core/media'
import type { Player } from '../core/player'
import type { EditorStore } from '../core/store'
import { TIMELINE_HEIGHT, TimelineView } from './timelineView'

/** Thumbnail height requested from the worker: the track height at 2x pixel density. */
export const THUMB_HEIGHT_PX = 116

export interface TimelineHandle {
  zoomBy: (factor: number) => void
}

interface Props {
  store: EditorStore
  player: Player
  media: MediaData
}

export const Timeline = forwardRef<TimelineHandle, Props>(function Timeline({ store, player, media }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const view = useRef<TimelineView | null>(null)

  useEffect(() => {
    const v = new TimelineView(canvas.current!, playhead.current!, store, player, media)
    view.current = v
    return () => v.destroy()
  }, [store, player, media])

  useImperativeHandle(ref, () => ({ zoomBy: (f) => view.current?.zoomBy(f) }), [])

  return (
    <div className="timeline" style={{ height: TIMELINE_HEIGHT }}>
      <canvas ref={canvas} aria-label="Timeline. Click to move the playhead, drag to select a passage." />
      <div ref={playhead} className="playhead" aria-hidden="true" />
    </div>
  )
})
