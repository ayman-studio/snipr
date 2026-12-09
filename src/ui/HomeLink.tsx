// The logo in the editors' top bar: a click goes back to the home page, after a small confirmation,
// since leaving closes the editor.

import { useRef } from 'react'
import { Wordmark } from './Wordmark'

interface Props {
  /** What leaving loses, in one sentence. */
  warning: string
  onLeave: () => void
  disabled?: boolean
}

export function HomeLink({ warning, onLeave, disabled = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()
  return (
    <>
      <button type="button" className="home-link" onClick={() => dialog.current?.showModal()} disabled={disabled} data-tip="back to the home page" aria-label="Snipr, back to the home page">
        <Wordmark />
      </button>
      <dialog
        ref={dialog}
        className="whats-new leave-dialog"
        aria-labelledby="leave-title"
        onClick={(e) => {
          // A click on the backdrop lands on the dialog element itself.
          if (e.target === e.currentTarget) close()
        }}
      >
        <div className="whats-new-body">
          <h2 id="leave-title">leave the editor?</h2>
          <p>{warning}</p>
          <div className="leave-actions">
            <button type="button" className="btn" onClick={close} autoFocus>
              Stay
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              onClick={() => {
                close()
                onLeave()
              }}
            >
              Back to home
            </button>
          </div>
        </div>
      </dialog>
    </>
  )
}
