// Runs one export and follows it: its progress, the hand-over of the file (download, or back to the site
// that lent the video), and what to tell the user at the end. Shared by the export of a video and of a sound.

import { useRef, useState } from 'react'
import { countCut } from '../core/stats'
import { type ExportJob, exportName } from '../media/client'
import { deliver } from './deliver'

export function useExportJob(sourceName: string, onBusyChange: (busy: boolean) => void, onMessage: (text: string) => void) {
  const [progress, setProgress] = useState<number | null>(null)
  /** Sending the export back to the site it came from ("Edit in Snipr"). */
  const [saving, setSaving] = useState<number | null>(null)
  const job = useRef<ExportJob | null>(null)

  /** `counted`: whether it adds one to the public count of videos cut. */
  const run = async (start: (onProgress: (value: number) => void) => ExportJob, counted = true) => {
    setProgress(0)
    onBusyChange(true)
    const j = start(setProgress)
    job.current = j
    try {
      const { blob, extension } = await j.done
      const said = await deliver(blob, exportName(sourceName, extension), (p) => setSaving(p))
      if (counted) countCut()
      onMessage(said)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onMessage(/cancel/i.test(msg) ? 'Export canceled.' : `Export failed: ${msg}`)
    } finally {
      job.current = null
      setProgress(null)
      setSaving(null)
      onBusyChange(false)
    }
  }

  return { progress, saving, run, cancel: () => job.current?.cancel() }
}
