// The preview's zoom menu (under the viewer, on the right): "Fit" sizes the frame to the panel, the
// percentages show it at that share of its real size (100% = one pixel of the edit per screen pixel),
// and the viewer scrolls when it is larger than the panel.

import { useEffect, useRef, useState } from 'react'

export type ViewZoom = 'fit' | number

const VIEW_ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2]

interface Props {
  value: ViewZoom
  /** The zoom "Fit" gives right now, shown on the button. */
  fitScale: number
  onChange: (z: ViewZoom) => void
}

export function ViewZoomMenu({ value, fitScale, onChange }: Props) {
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

  const pick = (z: ViewZoom) => {
    onChange(z)
    setOpen(false)
  }
  const shown = Math.round((value === 'fit' ? fitScale : value) * 100)

  return (
    <div className="view-zoom" ref={root}>
      <button type="button" className={open ? 'view-zoom-btn is-open' : 'view-zoom-btn'} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" data-tip="preview zoom">
        {shown}%
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="view-zoom-menu" role="menu">
          <button type="button" role="menuitemradio" aria-checked={value === 'fit'} className={value === 'fit' ? 'is-on' : ''} onClick={() => pick('fit')}>
            Fit
          </button>
          <span className="view-zoom-sep" />
          {VIEW_ZOOMS.map((z) => (
            <button key={z} type="button" role="menuitemradio" aria-checked={value === z} className={value === z ? 'is-on' : ''} onClick={() => pick(z)}>
              {z * 100}%
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
