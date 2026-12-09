import { useEffect, useRef } from 'react'
import './backdrop.css'
import { startWaves, type WavesOptions } from './wavesEngine'

/** The animated waves behind the hero (see wavesEngine.ts). Fills its parent; takes no pointer events. */
export default function Waves(props: WavesOptions) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // Settings are read once: the hero never changes them while it is shown.
  const options = useRef(props)
  useEffect(() => {
    if (!box.current || !canvas.current) return
    return startWaves(box.current, canvas.current, options.current)
  }, [])
  return (
    <div ref={box} className="backdrop">
      <canvas ref={canvas} className="backdrop-canvas" />
    </div>
  )
}
