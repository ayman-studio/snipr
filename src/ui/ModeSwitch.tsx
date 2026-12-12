// Simple or advanced editor: two buttons side by side, in the middle of the top bar. Hovering one (or
// reaching it with the keyboard) shows a small drawing of that editor's layout under the switch.

import { useRef, useState } from 'react'
import { proComingSoon } from '../core/account'

type Mode = 'simple' | 'advanced'

const CAPTION: Record<Mode, string> = {
  simple: 'one video: drop, cut, export',
  advanced: 'several files, tracks and the editing keyboard',
}

export function ModeSwitch({ mode, onChange, disabled = false }: { mode: Mode; onChange: (mode: Mode) => void; disabled?: boolean }) {
  const [peek, setPeek] = useState<{ mode: Mode; x: number } | null>(null)
  const timer = useRef(0)

  const show = (m: Mode, el: HTMLElement, wait: number) => {
    clearTimeout(timer.current)
    const x = el.offsetLeft + el.offsetWidth / 2
    timer.current = window.setTimeout(() => setPeek({ mode: m, x }), wait)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setPeek(null)
  }

  return (
    <div className="mode-switch" role="group" aria-label="Editor" onPointerLeave={hide}>
      {(['simple', 'advanced'] as const).map((m) => (
        <button
          key={m}
          type="button"
          className={mode === m ? 'is-on' : ''}
          aria-pressed={mode === m}
          aria-description={CAPTION[m]}
          disabled={disabled}
          // The advanced editor is Pro, not open yet: greyed out, it only shows its preview.
          aria-disabled={m === 'advanced' && proComingSoon ? true : undefined}
          onClick={(e) => {
            hide()
            // Locked: a tap shows its preview and the "coming soon", as hovering does with a mouse.
            if (m === 'advanced' && proComingSoon) {
              const el = e.currentTarget
              setPeek({ mode: m, x: el.offsetLeft + el.offsetWidth / 2 })
              timer.current = window.setTimeout(() => setPeek(null), 2500)
              return
            }
            if (mode !== m) onChange(m)
          }}
          onPointerEnter={(e) => e.pointerType === 'mouse' && show(m, e.currentTarget, peek ? 0 : 160)}
          onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(m, e.currentTarget, 0)}
          onBlur={hide}
        >
          {m}
        </button>
      ))}
      {peek && (
        <div className="mode-peek" style={{ left: peek.x }} aria-hidden="true" key={peek.mode}>
          {peek.mode === 'simple' ? <SimpleLayout /> : <AdvancedLayout />}
          <p>
            <b>{peek.mode}</b> {CAPTION[peek.mode]}
            {peek.mode === 'advanced' && proComingSoon && <em className="mode-soon">pro, coming soon</em>}
          </p>
        </div>
      )}
    </div>
  )
}

// Line drawings of the two editors, in the colours of the app: panels in dark grey, the selected clip
// outlined in white, the playhead in blue.

const PANEL = '#111'
const LINE = '#262626'
const CLIP = '#2a2a2a'
const SOFT = '#3d3d3d'
const BLUE = '#3291ff'

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 240 150" width="240" height="150">
      <rect x="0.5" y="0.5" width="239" height="149" rx="7" fill="#000" stroke={LINE} />
      {children}
    </svg>
  )
}

function SimpleLayout() {
  return (
    <Frame>
      {/* top bar */}
      <rect x="10" y="9" width="26" height="5" rx="2.5" fill={SOFT} />
      <rect x="200" y="7" width="30" height="9" rx="3" fill="#ededed" />
      {/* preview */}
      <rect x="40" y="24" width="160" height="78" rx="4" fill={PANEL} stroke={LINE} />
      <path d="M115 55v16l13-8z" fill="#ededed" />
      {/* one track: clips with two cuts */}
      <rect x="10" y="112" width="220" height="28" rx="4" fill={PANEL} stroke={LINE} />
      <rect x="15" y="117" width="78" height="18" rx="3" fill={CLIP} />
      <rect x="97" y="117" width="56" height="18" rx="3" fill={CLIP} stroke="#ededed" />
      <rect x="157" y="117" width="68" height="18" rx="3" fill={CLIP} />
      <path d="M126 109v34" stroke={BLUE} strokeWidth="1.5" />
      <circle cx="126" cy="109" r="2.5" fill={BLUE} />
    </Frame>
  )
}

function AdvancedLayout() {
  return (
    <Frame>
      {/* top bar */}
      <rect x="10" y="8" width="22" height="5" rx="2.5" fill={SOFT} />
      <rect x="98" y="6" width="44" height="9" rx="3" fill={PANEL} stroke={LINE} />
      <rect x="204" y="6" width="26" height="9" rx="3" fill="#ededed" />
      {/* rail */}
      <rect x="6" y="21" width="12" height="64" rx="3" fill={PANEL} stroke={LINE} />
      {[28, 38, 48, 58].map((y) => (
        <rect key={y} x="9.5" y={y} width="5" height="5" rx="1.5" fill={y === 28 ? '#ededed' : SOFT} />
      ))}
      {/* assets */}
      <rect x="21" y="21" width="46" height="64" rx="3" fill={PANEL} stroke={LINE} />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={25 + (i % 2) * 20} y={30 + Math.floor(i / 2) * 18} width="17" height="13" rx="2" fill={CLIP} />
      ))}
      {/* preview */}
      <rect x="70" y="21" width="118" height="64" rx="3" fill={PANEL} stroke={LINE} />
      <rect x="84" y="26" width="90" height="50" fill="#1a1a1a" />
      <rect x="140" y="31" width="26" height="18" fill={SOFT} stroke={BLUE} strokeWidth="0.8" />
      {/* properties */}
      <rect x="191" y="21" width="43" height="64" rx="3" fill={PANEL} stroke={LINE} />
      {[30, 38, 46, 54].map((y) => (
        <rect key={y} x="196" y={y} width={y === 46 ? 22 : 32} height="3" rx="1.5" fill={SOFT} />
      ))}
      {/* timeline: tools, video and audio tracks */}
      <rect x="6" y="89" width="228" height="55" rx="3" fill={PANEL} stroke={LINE} />
      {[11, 19, 27, 35].map((x) => (
        <rect key={x} x={x} y="93" width="5" height="4" rx="1" fill={SOFT} />
      ))}
      <rect x="10" y="103" width="10" height="8" rx="2" fill="#1a1a1a" />
      <rect x="10" y="113" width="10" height="8" rx="2" fill="#1a1a1a" />
      <rect x="10" y="125" width="10" height="7" rx="2" fill="#1a1a1a" />
      <rect x="10" y="134" width="10" height="7" rx="2" fill="#1a1a1a" />
      <rect x="70" y="103" width="44" height="8" rx="2" fill={CLIP} stroke="#ededed" strokeWidth="0.8" />
      <rect x="24" y="113" width="96" height="8" rx="2" fill={CLIP} />
      <rect x="123" y="113" width="80" height="8" rx="2" fill={CLIP} />
      <rect x="24" y="125" width="96" height="7" rx="2" fill="#1d1d1d" />
      <rect x="123" y="125" width="80" height="7" rx="2" fill="#1d1d1d" />
      <path d="M26 128.5h92M125 128.5h76" stroke={SOFT} strokeWidth="1.5" strokeDasharray="1.5 1.5" />
      <rect x="24" y="134" width="150" height="7" rx="2" fill="#1d1d1d" />
      <path d="M92 99v45" stroke={BLUE} strokeWidth="1.2" />
      <circle cx="92" cy="99" r="2" fill={BLUE} />
    </Frame>
  )
}
