import { useEffect, useRef, useState } from 'react'
import { CHANGELOG } from '../changelog'
import { readTotals, statsEnabled, type Totals } from '../core/stats'
import { WHATS_NEW_EVENT } from './events'

const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
const number = new Intl.NumberFormat('en')

/**
 * The small bar under the import box: version, last update, what's new, and the two usage counters
 * when a counting service is set up (see core/stats.ts).
 */
export function InfoBar() {
  const [totals, setTotals] = useState<Totals | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  // The footer's "what's new" link opens the same window.
  useEffect(() => {
    const open = () => dialog.current?.showModal()
    window.addEventListener(WHATS_NEW_EVENT, open)
    return () => window.removeEventListener(WHATS_NEW_EVENT, open)
  }, [])

  useEffect(() => {
    if (!statsEnabled) return
    let alive = true
    void readTotals().then((t) => {
      if (alive) setTotals(t)
    })
    return () => {
      alive = false
    }
  }, [])

  return (
    <>
      <div className="info-bar">
        <span className="info-item info-strong">
          <Icon path="M2.5 8.6V3.5a1 1 0 0 1 1-1h5.1a1 1 0 0 1 .7.3l4.2 4.2a1 1 0 0 1 0 1.4l-5.1 5.1a1 1 0 0 1-1.4 0L2.8 9.3a1 1 0 0 1-.3-.7ZM5.6 5.6h.01" />v{__APP_VERSION__}
        </span>
        <span className="info-item">
          <Icon path="M2.5 6.5h11M5 1.8v2.4M11 1.8v2.4M3.5 3h9a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
          updated {new Date(__APP_UPDATED__).toLocaleDateString('en', DATE)}
        </span>
        <button type="button" className="info-item info-link" onClick={() => dialog.current?.showModal()}>
          <Icon path="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
          what’s new
        </button>
        {totals && (
          <>
            <span className="info-item" title="Anonymous counter: a +1 per exported video, nothing about the video itself.">
              <strong>{number.format(totals.cuts)}</strong> videos cut
            </span>
            <span className="info-item" title="Anonymous counter: a +1 per visit, no cookie and no identifier.">
              <strong>{number.format(totals.visits)}</strong> visits
            </span>
          </>
        )}
      </div>

      <dialog
        ref={dialog}
        className="whats-new"
        aria-labelledby="whats-new-title"
        onClick={(e) => {
          // A click on the backdrop lands on the dialog element itself.
          if (e.target === e.currentTarget) dialog.current?.close()
        }}
      >
        <div className="whats-new-body">
          <h2 id="whats-new-title">what’s new</h2>
          {CHANGELOG.map((entry) => (
            <section key={entry.version}>
              <h3>
                v{entry.version} · {new Date(`${entry.date}T12:00:00`).toLocaleDateString('en', DATE)}
              </h3>
              <ul>
                {entry.changes.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            </section>
          ))}
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
    </>
  )
}

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}
