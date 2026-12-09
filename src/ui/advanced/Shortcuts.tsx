import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ACTIONS, type ActionId, comboOf, keyCaps, keymap } from './keymap'

const GROUPS = ['playback', 'editing', 'timeline'] as const

/** The keyboard of the advanced editor. Click a key to give the action another one. */
export function Shortcuts({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const bindings = useSyncExternalStore(keymap.subscribe, keymap.snapshot)
  const [listening, setListening] = useState<ActionId | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  // While waiting for a new key, the next key pressed is taken (Esc cancels).
  useEffect(() => {
    if (!listening) {
      // The browser's own Esc can be swallowed after keys were taken: close it ourselves.
      const esc = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        dialog.current?.close()
      }
      window.addEventListener('keydown', esc, true)
      return () => window.removeEventListener('keydown', esc, true)
    }
    const take = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setListening(null)
        return
      }
      const combo = comboOf(e)
      if (!combo) return
      const previous = keymap.rebind(listening, combo)
      const label = (id: ActionId) => ACTIONS.find((a) => a.id === id)!.label
      setNote(previous ? `${keyCaps(combo).join('+')} was on “${label(previous)}”: that one has no key now.` : null)
      setListening(null)
    }
    window.addEventListener('keydown', take, true)
    return () => window.removeEventListener('keydown', take, true)
  }, [listening])

  return (
    <dialog
      ref={dialog}
      className="shortcuts"
      // Unmounted once its fade-out is over.
      onClose={() => setTimeout(onClose, 240)}
      onCancel={(e) => {
        // Esc while choosing a key cancels the choice, not the window.
        if (listening) e.preventDefault()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current?.close()
      }}
    >
      <div className="shortcuts-body">
        <header className="shortcuts-head">
          <h2>keyboard</h2>
          <p>Click a key to change it.</p>
        </header>
        <div className="shortcuts-groups">
          {GROUPS.map((group) => (
            <section key={group}>
              <h3>{group}</h3>
              <dl>
                {ACTIONS.filter((a) => a.group === group).map((a) => (
                  <div key={a.id}>
                    <dt>
                      <button
                        type="button"
                        className={listening === a.id ? 'shortcut-key is-listening' : keymap.isDefault(a.id) ? 'shortcut-key' : 'shortcut-key is-custom'}
                        onClick={() => {
                          setNote(null)
                          setListening(listening === a.id ? null : a.id)
                        }}
                        aria-label={`Change the key for ${a.label}`}
                      >
                        {listening === a.id ? (
                          <span className="shortcut-wait">press a key</span>
                        ) : bindings[a.id].length ? (
                          keyCaps(bindings[a.id][0]).map((k, i) => <kbd key={i}>{k}</kbd>)
                        ) : (
                          <span className="shortcut-wait">none</span>
                        )}
                      </button>
                    </dt>
                    <dd>{a.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <footer className="shortcuts-foot">
          <span className="shortcuts-note" role="status">
            {note}
          </span>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              keymap.reset()
              setNote(null)
            }}
          >
            Reset all
          </button>
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </footer>
      </div>
    </dialog>
  )
}
