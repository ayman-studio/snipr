import { useEffect, useRef, useState } from 'react'
import { FilmMark } from '../FilmMark'
import { startFilm3D } from './engine'

/** The 3D film strip above the hero title. Falls back to the flat mark when WebGL is not available. */
export default function Film3D() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!canvas.current) return
    return startFilm3D(
      canvas.current,
      () => setReady(true),
      () => setFailed(true),
    )
  }, [])

  if (failed) return <FilmMark className="film3d-fallback" size={96} />
  return <canvas ref={canvas} className={`film3d ${ready ? 'is-ready' : ''}`} />
}
