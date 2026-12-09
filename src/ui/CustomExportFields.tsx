import { type CustomExport, FRAME_RATES, QUALITIES, SHORT_SIDES, shortName } from './exportSettings'

interface Props {
  value: CustomExport
  onChange: (next: CustomExport) => void
  /** The original (or the sequence): only smaller sizes are offered. */
  width: number
  height: number
  fps: number
}

/** Three rows of small buttons: resolution, frame rate, quality. */
export function CustomExportFields({ value, onChange, width, height, fps }: Props) {
  const short = Math.min(width, height)
  const sizes = SHORT_SIDES.filter((s) => s < short - 8)
  const rate = Math.round(fps || 30)
  const rates = FRAME_RATES.filter((r) => r !== rate)
  return (
    <div className="export-custom">
      <Row label="resolution">
        <Pick on={value.short === null} onClick={() => onChange({ ...value, short: null })}>
          {short >= 2100 ? '4K' : `${short}p`}
        </Pick>
        {sizes.map((s) => (
          <Pick key={s} on={value.short === s} onClick={() => onChange({ ...value, short: s })}>
            {shortName(s)}
          </Pick>
        ))}
      </Row>
      <Row label="fps">
        <Pick on={value.fps === null} onClick={() => onChange({ ...value, fps: null })}>
          {rate}
        </Pick>
        {rates.map((r) => (
          <Pick key={r} on={value.fps === r} onClick={() => onChange({ ...value, fps: r })}>
            {r}
          </Pick>
        ))}
      </Row>
      <Row label="quality">
        {QUALITIES.map((q) => (
          <Pick key={q} on={value.quality === q} onClick={() => onChange({ ...value, quality: q })}>
            {q}
          </Pick>
        ))}
      </Row>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="export-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div>{children}</div>
    </div>
  )
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={on ? 'export-pick is-on' : 'export-pick'} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  )
}
