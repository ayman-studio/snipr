// The speed menu, in both editors: plays the selected clips (or the whole video) faster or slower.
// The sound keeps its pitch, in the preview and in the export.

import { useEffect, useRef, useState } from 'react'
import { SPEEDS } from '../core/edit'
import { SpeedIcon } from './icons'

interface Props {
  /** The speed of what it applies to; null when it mixes several speeds. */
  value: number | null
  onChange: (speed: number) => void
  disabled?: boolean
  /** What the speed applies to, for the tag. */
  tip: string
  /** The button's look, from the editor it sits in. */
  className?: string
  /** Playback sped up for viewing only (held preview or the X key): shown on the button while it lasts. */
  playback?: number
}

const speedLabel = (s: number) => `${s}x`

export function SpeedMenu({ value, onChange, disabled, tip, className = 'btn', playback = 1 }: Props) {
  const fast = playback > 1
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div className="speed" ref={root}>
      <button
        type="button"
        className={`${className} ${open ? 'is-on' : ''} ${fast ? 'is-fast' : ''}`}
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        data-tip={fast ? `playing at ${playback}x, pause to go back to 1x` : tip}
      >
        <SpeedIcon /> {fast ? speedLabel(playback) : value === null ? 'Mixed' : speedLabel(value)}
      </button>
      {open && (
        <div className="view-zoom-menu speed-menu" role="menu">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={value === s}
              className={value === s ? 'is-on' : ''}
              onClick={() => {
                onChange(s)
                setOpen(false)
              }}
            >
              {speedLabel(s)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
