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
    /** Bits per second, measured on the file. Absent when unknown. */
    bitrate?: number
    /** How long one encoded packet lasts, in seconds: how far a cut can move when the sound is copied as it is. */
    packet?: number
    /** Nothing is lost when it is written again (WAV, FLAC). */
    lossless?: boolean
    /** Whether this browser can write this codec again, for a cut exact to the sample. */
    canEncode?: boolean
  } | null
}

export type AnalyzeRequest = {
  type: 'analyze'
  file: File
  thumbHeight: number
  allowAudioOnly?: boolean
  /** Whether this browser plays MP3 sound stored in an MP4 file: then an MP3 gets a copy to listen to (see `listen`). */
  mp3InMp4?: boolean
}

export type AnalyzeEvent =
  | {
      type: 'info'
      info: MediaInfo
      /**
       * For an MP3 edited alone: the same sound, repacked as an MP4 file, to play instead of the file. An MP3
       * has no index, so the browser's player guesses where a time is and lands up to half a second off
       * (seconds, for some files): what you hear at the playhead would not be what the export cuts.
       */
      listen?: ArrayBuffer
    }
  | { type: 'keyframes'; times: Float64Array }
  | { type: 'thumb'; time: number; bitmap: ImageBitmap }
  | { type: 'waveform'; peaks: Float32Array; rate: number; done: boolean }
  | { type: 'error'; message: string }

export type ExportMode = 'copy' | 'exact'

/** The file a sound is exported to: like the original, or another format. */
export type AudioFormat = 'source' | 'mp3' | 'wav' | 'm4a'

export interface AudioExportSettings {
  format: AudioFormat
  /** For MP3 and M4A written again in a chosen format. */
  quality: 'low' | 'medium' | 'high'
}

export interface ExportRequest {
  type: 'export'
  file: File
  /** Source ranges to keep, in order. */
  ranges: [number, number][]
  mode: ExportMode
  /** Set to export the sound alone (a file with no picture). */
  audio?: AudioExportSettings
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
