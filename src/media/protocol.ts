// Messages exchanged with the media workers.

export interface MediaInfo {
  duration: number
  mimeType: string
  /** Container, as Mediabunny names it (e.g. "MP4", "QuickTime File Format"). */
  container: string
  /** File extension to use for an export in the same container. */
  extension: string
  video: {
    codec: string | null
    width: number
    height: number
    rotation: number
    frameRate: number
    hdr: boolean
    canDecode: boolean
  } | null
  audio: {
    codec: string | null
    sampleRate: number
    channels: number
    canDecode: boolean
  } | null
}

export type AnalyzeRequest = { type: 'analyze'; file: File; thumbHeight: number }

export type AnalyzeEvent =
  | { type: 'info'; info: MediaInfo }
  | { type: 'keyframes'; times: Float64Array }
  | { type: 'thumb'; time: number; bitmap: ImageBitmap }
  | { type: 'waveform'; peaks: Float32Array; rate: number; done: boolean }
  | { type: 'error'; message: string }

export type ExportMode = 'copy' | 'exact'

export interface ExportRequest {
  type: 'export'
  file: File
  /** Source ranges to keep, in order. */
  ranges: [number, number][]
  mode: ExportMode
}

export type ExportEvent =
  | { type: 'progress'; value: number }
  | { type: 'done'; opfsName: string | null; buffer: ArrayBuffer | null; extension: string; mimeType: string }
  | { type: 'error'; message: string }
