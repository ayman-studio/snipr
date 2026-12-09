/** Simple or advanced editor: two buttons side by side, in the middle of the top bar. */
export function ModeSwitch({ mode, onChange, disabled = false }: { mode: 'simple' | 'advanced'; onChange: (mode: 'simple' | 'advanced') => void; disabled?: boolean }) {
  return (
    <div className="mode-switch" role="group" aria-label="Editor">
      {(['simple', 'advanced'] as const).map((m) => (
        <button
          key={m}
          type="button"
          className={mode === m ? 'is-on' : ''}
          aria-pressed={mode === m}
          disabled={disabled}
          onClick={() => mode !== m && onChange(m)}
          data-tip={m === 'simple' ? 'one video: drop, cut, export' : 'several files, tracks and the editing keyboard'}
        >
          {m}
        </button>
      ))}
    </div>
  )
}
