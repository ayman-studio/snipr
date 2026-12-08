// Runs the export off the main thread and streams the result to a file in the browser's private
// storage (OPFS), so even a multi-gigabyte export never has to fit in memory. The main thread then
// hands that file to the browser's download.

import { BufferTarget, StreamTarget, type StreamTargetChunk, type Target } from 'mediabunny'
import { exportEdit } from './exporter'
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
    const result = await exportEdit({
      source: req.file,
      ranges: req.ranges,
      mode: req.mode,
      target,
      signal,
      onProgress: (value) => {
        const now = performance.now()
        if (now - last > 100 || value === 1) {
          last = now
          post({ type: 'progress', value })
        }
      },
    })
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

async function openOpfsTarget() {
  try {
    const root = await navigator.storage.getDirectory()
    await removeOldExports(root)
    const name = `export-${Date.now()}`
    const fileHandle = await root.getFileHandle(name, { create: true })
    // Sync access handles only exist in workers, so the DOM typings don't know them.
    const handle = await (fileHandle as unknown as SyncFileHandle).createSyncAccessHandle()
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      handle.flush()
      handle.close()
    }
    const writable = new WritableStream<StreamTargetChunk>({
      write(chunk) {
        handle.write(chunk.data, { at: chunk.position })
      },
      close,
    })
    return {
      name,
      target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 1024 * 1024 }),
      close,
      remove: () => root.removeEntry(name).catch(() => {}),
    }
  } catch {
    // No OPFS (or no sync access handles): fall back to memory. Fine for short clips.
    return null
  }
}

/** Only the latest export is kept around; older ones were already downloaded. */
async function removeOldExports(root: FileSystemDirectoryHandle) {
  const names: string[] = []
  for await (const name of root.keys()) {
    if (name.startsWith('export-')) names.push(name)
  }
  await Promise.all(names.map((n) => root.removeEntry(n).catch(() => {})))
}

interface SyncFileHandle {
  createSyncAccessHandle(): Promise<{
    write(data: Uint8Array, options: { at: number }): number
    flush(): void
    close(): void
  }>
}
