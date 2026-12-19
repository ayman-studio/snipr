import { exportLabel } from './deliver'

interface Props {
  /** How far the export is, from 0 to 1. */
  progress: number | null
  /** How far the hand-over to the site that lent the video is; null when the file is just downloaded. */
  saving: number | null
  onCancel: () => void
}

/** The export button while an export runs: a progress bar, and Cancel until the file is written. */
export function ExportRunning({ progress, saving, onCancel }: Props) {
  const value = saving ?? progress ?? 0
  return (
    <div className="export is-running">
      <div className="export-progress" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span className="export-progress-fill" style={{ transform: `scaleX(${value})` }} />
        <span className="export-progress-label">
          {saving !== null ? exportLabel().replace('Save', 'Saving') : 'Exporting'} {Math.round(value * 100)}%
        </span>
      </div>
      {saving === null && (
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  )
}
