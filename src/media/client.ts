// Main-thread side of the media workers.

import type { AnalyzeEvent, AnalyzeRequest, AudioExportSettings, ExportEvent, ExportMode, ExportRequest, RenderRequest } from './protocol'
import type { SpeechEvent, SpeechRequest } from './speech.worker'

export function analyze(file: File, thumbHeight: number, onEvent: (e: AnalyzeEvent) => void, allowAudioOnly = false): () => void {
  const worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (ev: MessageEvent<AnalyzeEvent>) => onEvent(ev.data)
  worker.onerror = (ev) => onEvent({ type: 'error', message: ev.message || 'Worker failed' })
  worker.postMessage({ type: 'analyze', file, thumbHeight, allowAudioOnly, mp3InMp4: plays('audio/mp4; codecs="mp3"') } satisfies AnalyzeRequest)
  return () => worker.terminate()
}

/** Whether the browser's player says it can play this kind of sound. */
function plays(type: string): boolean {
  try {
    return document.createElement('audio').canPlayType(type) !== ''
  } catch {
    return false
  }
}

export interface ExportJob {
  done: Promise<{ blob: Blob; extension: string }>
  cancel: () => void
}

export function startExport(
  file: File,
  ranges: [number, number][],
  mode: ExportMode,
  onProgress: (value: number) => void,
  /** For a file with no picture: how its sound is written. */
  audio?: AudioExportSettings,
): ExportJob {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
  return run(worker, { type: 'export', file, ranges, mode, ...(audio ? { audio } : {}) } satisfies ExportRequest, onProgress)
}

/** Renders a multi-file edit of the advanced editor into a new MP4 (everything re-encoded). */
export function startRender(request: Omit<RenderRequest, 'type'>, onProgress: (value: number) => void): ExportJob {
  const worker = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })
  return run(worker, { type: 'render', ...request } satisfies RenderRequest, onProgress)
}

function run(worker: Worker, request: ExportRequest | RenderRequest, onProgress: (value: number) => void): ExportJob {
  const done = new Promise<{ blob: Blob; extension: string }>((resolve, reject) => {
    worker.onmessage = async (ev: MessageEvent<ExportEvent>) => {
      const e = ev.data
      if (e.type === 'progress') onProgress(e.value)
      else if (e.type === 'error') {
        worker.terminate()
        reject(new Error(e.message))
      } else if (e.type === 'done') {
        worker.terminate()
        try {
          let blob: Blob
          if (e.opfsName) {
            const root = await navigator.storage.getDirectory()
            const handle = await root.getFileHandle(e.opfsName)
            blob = await handle.getFile()
          } else {
            blob = new Blob([e.buffer!], { type: e.mimeType })
          }
          resolve({ blob, extension: e.extension })
        } catch (err) {
          reject(err)
        }
      }
    }
    worker.onerror = (ev) => {
      worker.terminate()
      reject(new Error(ev.message || 'Export failed'))
    }
  })
  worker.postMessage(request)
  return { done, cancel: () => worker.postMessage({ type: 'cancel' }) }
}

/** Hands a finished export to the browser's normal download. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // The download keeps its own reference; give it time to start before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function exportName(sourceName: string, extension: string): string {
  const base = sourceName.replace(/\.[^.]+$/, '') || 'video'
  return `${base} (snipr)${extension.startsWith('.') ? extension : `.${extension}`}`
}

/** Finds the words said in the kept parts of a video (auto subtitles), on the device or on the Pro server. */
export function startSpeech(
  request: Omit<SpeechRequest, 'type'>,
  onProgress: (stage: 'model' | 'listen', value: number) => void,
): { done: Promise<Extract<SpeechEvent, { type: 'done' }>>; cancel: () => void } {
  const worker = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' })
  let reject: (e: Error) => void = () => {}
  const done = new Promise<Extract<SpeechEvent, { type: 'done' }>>((resolve, rej) => {
    reject = rej
    worker.onmessage = (ev: MessageEvent<SpeechEvent>) => {
      const e = ev.data
      if (e.type === 'progress') onProgress(e.stage, e.value)
      else {
        worker.terminate()
        if (e.type === 'done') resolve(e)
        else rej(new SpeechFailure(e.code, e.message))
      }
    }
    worker.onerror = (ev) => {
      worker.terminate()
      rej(new SpeechFailure(request.engine === 'device' ? 'device' : 'server', ev.message || 'The speech worker failed.'))
    }
  })
  worker.postMessage({ type: 'transcribe', ...request } satisfies SpeechRequest)
  return {
    done,
    cancel: () => {
      worker.terminate()
      reject(new DOMException('Canceled', 'AbortError'))
    },
  }
}

export class SpeechFailure extends Error {
  code: Extract<SpeechEvent, { type: 'error' }>['code']
  constructor(code: SpeechFailure['code'], message: string) {
    super(message)
    this.code = code
  }
}
