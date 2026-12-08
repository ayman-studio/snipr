import { useEffect, useRef, useState } from 'react'
import type { Clip } from '../core/edit'
import type { MediaData } from '../core/media'
import { countCut } from '../core/stats'
import { download, type ExportJob, exportName, startExport } from '../media/client'
import { planCopy, type Range } from '../media/plan'
import type { ExportMode } from '../media/protocol'
import { seconds } from './format'

interface Props {
  file: File
  clips: readonly Clip[]
  media: MediaData
  onBusyChange: (busy: boolean) => void
  onMessage: (text: string) => void
}

const MODE_KEY = 'snipr:export-mode'
const canEncode = typeof VideoEncoder !== 'undefined'

/** One click exports with the default settings. The arrow next to it holds the only advanced choice. */
export function ExportControl({ file, clips, media, onBusyChange, onMessage }: Props) {
  const [mode, setMode] = useState<ExportMode>(() => {
    const saved = localStorage.getItem(MODE_KEY)
    return saved === 'exact' && canEncode ? 'exact' : 'copy'
  })
  const [open, setOpen] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const job = useRef<ExportJob | null>(null)
  const menu = useRef<HTMLDivElement>(null)

  const ranges: Range[] = clips.map((c) => [c.start, c.end])
  const plan = planCopy(ranges, media.keyframes)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const run = async () => {
    setOpen(false)
    setProgress(0)
    onBusyChange(true)
    const j = startExport(file, mode === 'copy' ? plan.ranges : ranges, mode, setProgress)
    job.current = j
    try {
      const { blob, extension } = await j.done
      const name = exportName(file.name, extension)
      download(blob, name)
      countCut()
      onMessage(`Downloaded “${name}”.`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onMessage(/cancel/i.test(msg) ? 'Export canceled.' : `Export failed: ${msg}`)
    } finally {
      job.current = null
      setProgress(null)
      onBusyChange(false)
    }
  }

  const choose = (m: ExportMode) => {
    setMode(m)
    localStorage.setItem(MODE_KEY, m)
  }

  if (progress !== null) {
    return (
      <div className="export is-running">
        <div className="export-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="export-progress-fill" style={{ transform: `scaleX(${progress})` }} />
          <span className="export-progress-label">Exporting {Math.round(progress * 100)}%</span>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => job.current?.cancel()}>
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div className="export" ref={menu}>
      <button type="button" className="btn btn-primary export-main" onClick={run} disabled={clips.length === 0}>
        Export
      </button>
      <button
        type="button"
        className="btn btn-primary export-more"
        aria-label="Export settings"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="export-menu" role="dialog" aria-label="Export settings">
          <label className={`export-option ${mode === 'copy' ? 'is-checked' : ''}`}>
            <input type="radio" name="mode" checked={mode === 'copy'} onChange={() => choose('copy')} />
            <span>
              <strong>Fast, original quality</strong>
              <span>
                Copies the video as is, in a few seconds.{' '}
                {plan.maxShift > 0.02
                  ? `Cuts snap to the nearest keyframe: here they move by up to ${seconds(plan.maxShift)}.`
                  : 'Your cuts stay exactly where you put them.'}
              </span>
            </span>
          </label>
          <label className={`export-option ${mode === 'exact' ? 'is-checked' : ''} ${canEncode ? '' : 'is-disabled'}`}>
            <input type="radio" name="mode" checked={mode === 'exact'} disabled={!canEncode} onChange={() => choose('exact')} />
            <span>
              <strong>Frame-exact</strong>
              <span>
                {canEncode
                  ? 'Cuts land on the exact frame. Re-encodes the video, so it takes longer.'
                  : 'This browser can’t re-encode video. Try Chrome, Edge or Safari.'}
              </span>
            </span>
          </label>
          <p className="export-format">
            Same format as your video ({media.info.extension.replace('.', '').toUpperCase()}
            {media.info.video ? `, ${media.info.video.width}×${media.info.video.height}` : ''}).
          </p>
        </div>
      )}
    </div>
  )
}
