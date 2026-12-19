import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import type { MediaData } from '../core/media'
import type { Player } from '../core/player'
import type { EditorStore } from '../core/store'
import { SIMPLE_LAYOUT, TimelineView, timelineHeight } from './timelineView'

export { THUMB_HEIGHT_PX } from './thumbSize'

export interface TimelineHandle {
  zoomBy: (factor: number) => void
  zoomFit: () => void
}

interface Props {
  store: EditorStore
  player: Player
  media: MediaData
  /** A sound edited alone: the waveform fills the box the timeline is put in. */
  fill?: boolean
}

export const Timeline = forwardRef<TimelineHandle, Props>(function Timeline({ store, player, media, fill = false }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const view = useRef<TimelineView | null>(null)

  useEffect(() => {
    const v = new TimelineView(canvas.current!, playhead.current!, store, player, media, { layout: SIMPLE_LAYOUT, fill })
    view.current = v
    return () => v.destroy()
  }, [store, player, media, fill])

  useImperativeHandle(ref, () => ({ zoomBy: (f) => view.current?.zoomBy(f), zoomFit: () => view.current?.zoomFit() }), [])

  return (
    <div className={fill ? 'timeline is-fill' : 'timeline'} style={fill ? undefined : { height: timelineHeight(SIMPLE_LAYOUT) }}>
      <div className="timeline-body">
        <canvas ref={canvas} aria-label="Timeline. Click to move the playhead, drag to select a passage." />
        <div ref={playhead} className="playhead" aria-hidden="true" />
      </div>
    </div>
  )
})
