// Messages exchanged with the media workers.

import type { CaptionStyle, Placed } from '../core/captions'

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

export type AnalyzeRequest = { type: 'analyze'; file: File; thumbHeight: number; allowAudioOnly?: boolean }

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

/** A multi-file edit sent to the render worker (the advanced editor). */
export interface RenderRequest {
  type: 'render'
  sources: { id: number; file: File; kind: 'video' | 'audio' | 'image' }[]
  /** Clips already filtered to what is seen and heard: visible video tracks and audible audio tracks. */
  video: {
    source: number
    at: number
    in: number
    out: number
    /** 0 = the top track. */
    layer: number
    /** Where the picture goes, in fractions of the frame. None = fits the frame, centred. */
    rect?: { x: number; y: number; w: number; h: number }
    /** Whether it hides the whole frame (layers under it aren't drawn). Default: yes. */
    covers?: boolean
    /** Playback speed: the clip lasts (out - in) / speed on the timeline. Default 1. */
    speed?: number
  }[]
  /** `speed` as for video: the sound keeps its pitch. */
  audio: { source: number; at: number; in: number; out: number; volume: number; speed?: number }[]
  duration: number
  width: number
  height: number
  fps: number
  quality: 'low' | 'medium' | 'high'
  /** Subtitles burned into the picture, already placed on the output's time. */
  captions?: { placed: Placed[]; style: CaptionStyle; fonts: string[] }
}
