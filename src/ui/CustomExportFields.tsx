import { type CustomExport, FRAME_RATES, QUALITIES, SHORT_SIDES, shortName } from './exportSettings'

interface Props {
  value: CustomExport
  onChange: (next: CustomExport) => void
  /** The original (or the sequence). Bigger sizes are offered too: they are upscaled. */
  width: number
  height: number
  fps: number
}

/** Three rows of small buttons: resolution, frame rate, quality. */
export function CustomExportFields({ value, onChange, width, height, fps }: Props) {
  const short = Math.min(width, height)
  const rate = Math.round(fps || 30)
  // Every choice from the largest down, the original at its place (null = same as the original).
  const sizes = [null, ...SHORT_SIDES.filter((s) => Math.abs(s - short) > 8)].sort((a, b) => (b ?? short) - (a ?? short))
  const rates = [null, ...FRAME_RATES.filter((r) => r !== rate)].sort((a, b) => (b ?? rate) - (a ?? rate))
  return (
    <div className="export-custom">
      <Row label="resolution">
        {sizes.map((s) => (
          <Pick key={s ?? 'original'} on={value.short === s} onClick={() => onChange({ ...value, short: s })} tip={s === null ? 'same as the original' : s > short ? `${s}p · bigger than the original: upscaled, no extra detail` : `${s}p`}>
            {s === null ? originalName(short) : shortName(s)}
          </Pick>
        ))}
      </Row>
      <Row label="fps">
        {rates.map((r) => (
          <Pick key={r ?? 'original'} on={value.fps === r} onClick={() => onChange({ ...value, fps: r })} tip={r === null ? 'same as the original' : r > rate ? 'more than the original: frames are repeated, not smoother' : undefined}>
            {r ?? rate}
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

const originalName = (short: number) => (short >= 2100 ? '4K' : short >= 1400 && short <= 1480 ? '2K' : `${short}p`)

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="export-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div>{children}</div>
    </div>
  )
}

function Pick({ on, onClick, tip, children }: { on: boolean; onClick: () => void; tip?: string; children: React.ReactNode }) {
  return (
    <button type="button" className={on ? 'export-pick is-on' : 'export-pick'} aria-pressed={on} onClick={onClick} data-tip={tip}>
      {children}
    </button>
  )
}
