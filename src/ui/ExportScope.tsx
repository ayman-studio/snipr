// "Everything | selection" at the top of the export menu, in both editors: export the whole edit, or
// only the selected part (a clip or a passage in the simple editor, in to out in the advanced one).

import { timecode } from './format'

interface Props {
  value: 'all' | 'part'
  onChange: (scope: 'all' | 'part') => void
  /** Length of the whole edit and of the part, in seconds. */
  all: number
  part: number
  /** What the part is called: "selection", "in to out". */
  partName: string
}

export function ExportScope({ value, onChange, all, part, partName }: Props) {
  return (
    <div className="export-scope" role="radiogroup" aria-label="What to export">
      <button type="button" role="radio" aria-checked={value === 'all'} className={value === 'all' ? 'is-on' : ''} onClick={() => onChange('all')}>
        everything <span>{timecode(all)}</span>
      </button>
      <button type="button" role="radio" aria-checked={value === 'part'} className={value === 'part' ? 'is-on' : ''} onClick={() => onChange('part')}>
        {partName} <span>{timecode(part)}</span>
      </button>
    </div>
  )
}
