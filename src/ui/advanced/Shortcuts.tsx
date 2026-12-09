import { useEffect, useRef } from 'react'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl'

/** The keyboard of the advanced editor: the keys of professional editing software, so nothing to relearn. */
const GROUPS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'playback',
    keys: [
      [['Space'], 'play / pause'],
      [['J'], 'play backwards, again to go faster'],
      [['K'], 'stop'],
      [['L'], 'play, again to go faster'],
      [['←', '→'], 'one frame'],
      [['⇧', '←', '→'], 'five frames'],
      [['↑', '↓'], 'previous / next cut'],
      [['Home', 'End'], 'start / end'],
    ],
  },
  {
    title: 'editing',
    keys: [
      [['V'], 'selection tool'],
      [['C'], 'razor tool'],
      [[mod, 'K'], 'cut at the playhead'],
      [['I', 'O'], 'mark in / out'],
      [['Q'], 'trim the start of the clip to the playhead'],
      [['W'], 'trim the end of the clip to the playhead'],
      [['Del'], 'delete the selection, or between in and out'],
      [['⇧', 'Del'], 'delete, the other way round for the gap'],
      [[mod, 'D'], 'duplicate'],
      [[mod, 'A'], 'select everything'],
      [['Esc'], 'clear the selection, then the marks'],
      [[mod, 'Z'], 'undo'],
      [[mod, '⇧', 'Z'], 'redo'],
    ],
  },
  {
    title: 'timeline',
    keys: [
      [['M'], 'marker'],
      [['S'], 'snapping on / off'],
      [['+', '−'], 'zoom in / out'],
      [['\\'], 'show everything'],
      [['?'], 'this list'],
    ],
  },
]

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="shortcuts"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop closes it.
        if (e.target === dialog.current) dialog.current?.close()
      }}
    >
      <div className="shortcuts-body">
        <h2>keyboard</h2>
        <div className="shortcuts-groups">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.keys.map(([keys, what]) => (
                  <div key={what}>
                    <dt>
                      {keys.map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                    </dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <button type="button" className="btn" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  )
}
