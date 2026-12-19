// The files of a project in the advanced editor: videos, sounds and still images. Each one is read by
// the analysis worker (metadata, thumbnails, waveform) and played straight from disk through its URL.

import { analyze } from '../media/client'
import type { MediaInfo } from '../media/protocol'
import { MediaData } from './media'
import { covers, placeRect, type Rect } from './frame'
import type { PClip, SourceShape } from './project'

export type SourceKind = 'video' | 'audio' | 'image'

export interface Source {
  id: number
  kind: SourceKind
  file: File
  url: string
  media: MediaData
  /** Set while the file is being read. */
  loading: boolean
  error: string | null
  /** A file of a saved project that is no longer in the browser: what it was, to recognise it when dropped again. */
  missing?: { size: number; lastModified: number; type: string }
}

let nextId = 1

export function shapeOf(s: Source): SourceShape {
  const { info } = s.media
  return {
    id: s.id,
    duration: info.duration,
    hasVideo: s.kind !== 'audio' && info.video !== null,
    hasAudio: s.kind !== 'image' && info.audio !== null,
    still: s.kind === 'image',
  }
}

/** The size of the picture as it is shown (rotation applied), or null for a sound. */
export function pictureSize(s: Source): { width: number; height: number } | null {
  const v = s.kind === 'audio' ? null : s.media.info.video
  return v && v.width > 0 && v.height > 0 ? { width: v.width, height: v.height } : null
}

/** Where a video clip's picture sits in a frame of W×H pixels (the whole frame when its size isn't known yet). */
export function clipRect(c: PClip, src: Source | undefined, W: number, H: number): Rect {
  const size = src ? pictureSize(src) : null
  return placeRect(c.fit, size?.width ?? W, size?.height ?? H, W, H)
}

/** Whether a video clip hides the whole frame. Images never do: they may be see-through. */
export function clipCovers(c: PClip, src: Source | undefined, W: number, H: number): boolean {
  if (src?.kind === 'image') return false
  return covers(clipRect(c, src, W, H), W, H)
}

export function kindOfFile(f: File): SourceKind | null {
  if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(f.name)) return 'image'
  if (f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(f.name)) return 'audio'
  if (f.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name)) return 'video'
  return null
}

const placeholder = (file: File): MediaInfo => ({
  duration: 0,
  mimeType: file.type,
  container: '',
  extension: '',
  video: null,
  audio: null,
})

/**
 * Starts reading a file. `onChange` is called whenever something new is known (metadata first, then
 * thumbnails and waveform as they come). Returns the source at once, still loading, and a stop function.
 */
export function openSource(file: File, thumbHeight: number, onChange: () => void, id?: number): { source: Source; stop: () => void } {
  const kind = kindOfFile(file) ?? 'video'
  // A source read back from a saved project keeps its id, which its clips point to.
  if (id !== undefined) nextId = Math.max(nextId, id + 1)
  const source: Source = { id: id ?? nextId++, kind, file, url: URL.createObjectURL(file), media: new MediaData(placeholder(file)), loading: true, error: null }

  if (kind === 'image') {
    let stopped = false
    createImageBitmap(file)
      .then((bitmap) => {
        if (stopped) return bitmap.close()
        // A still has no length of its own: it can be stretched as far as you like.
        source.media.info = {
          ...placeholder(file),
          duration: 3600,
          video: { codec: null, width: bitmap.width, height: bitmap.height, rotation: 0, frameRate: 30, hdr: false, canDecode: true },
        }
        source.media.addThumb({ time: 0, bitmap })
        source.loading = false
        source.media.changed()
        onChange()
      })
      .catch(() => {
        source.loading = false
        source.error = 'Snipr can’t read this image.'
        onChange()
      })
    return { source, stop: () => (stopped = true) }
  }

  const stop = analyze(
    file,
    thumbHeight,
    (e) => {
      const m = source.media
      switch (e.type) {
        case 'info':
          m.info = e.info
          source.loading = false
          if (kind === 'video' && !e.info.video) source.kind = 'audio'
          onChange()
          break
        case 'keyframes':
          m.keyframes = e.times
          break
        case 'thumb':
          m.addThumb({ time: e.time, bitmap: e.bitmap })
          break
        case 'waveform':
          m.peaks = e.peaks
          m.peakRate = e.rate
          m.peaksDone = e.done
          break
        case 'error':
          if (source.loading) {
            source.loading = false
            source.error = 'Snipr can’t read this file.'
            onChange()
          }
          return
      }
      m.changed()
    },
    true,
  )
  return { source, stop }
}

/** Adopts a file the simple editor already read, without reading it again. */
export function adoptSource(file: File, url: string, media: MediaData): Source {
  return { id: nextId++, kind: media.info.video ? 'video' : 'audio', file, url, media, loading: false, error: null }
}

/** A saved source whose file is gone: it keeps its place, and the same file dropped again fills it. */
export function missingSource(id: number, name: string, kind: SourceKind, duration: number, was: { size: number; lastModified: number; type: string }): Source {
  nextId = Math.max(nextId, id + 1)
  const file = new File([], name, { type: was.type, lastModified: was.lastModified })
  const media = new MediaData({ ...placeholder(file), duration })
  return { id, kind, file, url: '', media, loading: false, error: 'missing: drop this file again', missing: was }
}

export function disposeSource(s: Source): void {
  URL.revokeObjectURL(s.url)
  s.media.dispose()
}
