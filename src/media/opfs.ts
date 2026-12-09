// Export output written to a file in the browser's private storage (OPFS), straight from the worker,
// so even a multi-gigabyte export never has to fit in memory.

import { StreamTarget, type StreamTargetChunk } from 'mediabunny'

export type OpfsTarget = NonNullable<Awaited<ReturnType<typeof openOpfsTarget>>>

export async function openOpfsTarget() {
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
