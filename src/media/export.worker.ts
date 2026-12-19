// Runs the export off the main thread and streams the result to a file in the browser's private
// storage (OPFS), so even a multi-gigabyte export never has to fit in memory. The main thread then
// hands that file to the browser's download.

import { BufferTarget, type Target } from 'mediabunny'
import { exportAudio } from './audioExporter'
import { exportEdit } from './exporter'
import { openOpfsTarget } from './opfs'
import type { ExportEvent, ExportRequest } from './protocol'

const post = (e: ExportEvent, transfer: Transferable[] = []) => self.postMessage(e, { transfer })
const signal = { canceled: false }

self.onmessage = async (ev: MessageEvent<ExportRequest | { type: 'cancel' }>) => {
  if (ev.data.type === 'cancel') {
    signal.canceled = true
    return
  }
  const req = ev.data
  let opfs: Awaited<ReturnType<typeof openOpfsTarget>> = null
  try {
    opfs = await openOpfsTarget()
    const buffer = opfs ? null : new BufferTarget()
    const target: Target = opfs?.target ?? buffer!
    let last = 0
    const onProgress = (value: number) => {
      const now = performance.now()
      if (now - last > 100 || value === 1) {
        last = now
        post({ type: 'progress', value })
      }
    }
    const job = { source: req.file, ranges: req.ranges, mode: req.mode, target, signal, onProgress }
    // A file with no picture is written as a sound file.
    const result = req.audio ? await exportAudio({ ...job, settings: req.audio }) : await exportEdit(job)
    opfs?.close()
    const out = buffer?.buffer ?? null
    post(
      { type: 'done', opfsName: opfs?.name ?? null, buffer: out, extension: result.extension, mimeType: result.mimeType },
      out ? [out] : [],
    )
  } catch (err) {
    opfs?.close()
    if (opfs) await opfs.remove()
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
