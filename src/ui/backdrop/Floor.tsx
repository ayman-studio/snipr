import { useEffect, useRef } from 'react'
import './backdrop.css'
import { startFloor, type Floor as FloorEngine, type FloorOptions } from './floorEngine'

/** The floor grid behind the sections (see floorEngine.ts). Fills its parent; takes no pointer events. */
export default function Floor({ paused = false, ...props }: FloorOptions & { paused?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<FloorEngine | null>(null)
  // Settings are read once; only `paused` changes while it is shown.
  const options = useRef(props)
  useEffect(() => {
    if (!canvas.current) return
    const floor = startFloor(canvas.current, options.current, true) // the next effect sets the real state
    engine.current = floor
    return () => {
      floor.stop()
      engine.current = null
    }
  }, [])
  useEffect(() => {
    engine.current?.setPaused(paused)
  }, [paused])
  return (
    <div className="backdrop">
      <canvas ref={canvas} className="backdrop-canvas" />
    </div>
  )
}
