// The playback speed, in both editors: watches the whole edit faster or slower, to edit faster. It is not
// part of the edit: the clips keep their length and the export plays at the real speed.

import { useEffect, useRef, useState } from 'react'
import { SPEEDS } from '../core/edit'
import { SpeedIcon } from './icons'

interface Props {
  /** The playback speed chosen in the menu. */
  value: number
  onChange: (speed: number) => void
  disabled?: boolean
  /** The tag. */
  tip?: string
  /** The button's look, from the editor it sits in. */
  className?: string
  /** Doubled for a moment (held preview, X, L): shown on the button while it lasts. */
  boost?: number
}

const speedLabel = (s: number) => `${s}x`

export function SpeedMenu({ value, onChange, disabled, tip = 'playback speed, to watch faster: the export keeps the real speed', className = 'btn', boost = 1 }: Props) {
  const fast = boost > 1
  const playback = value * boost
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
        data-tip={fast ? `playing at ${playback}x, pause to go back to ${value}x` : tip}
      >
        <SpeedIcon /> {speedLabel(playback)}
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
