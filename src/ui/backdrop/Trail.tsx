import { useEffect, useRef } from 'react'
import { startTrail, type TrailOptions } from './trailEngine'

/** The light that trails behind the cursor (see trailEngine.ts). A canvas the parent places; takes no pointer events. */
export default function Trail({ className, ...props }: TrailOptions & { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // Settings are read once: the home page never changes them while it is shown.
  const options = useRef(props)
  useEffect(() => (canvas.current ? startTrail(canvas.current, options.current) : undefined), [])
  return <canvas ref={canvas} className={className} aria-hidden="true" />
}
