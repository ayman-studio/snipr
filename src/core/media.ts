// What the analysis worker learns about the file, filled in progressively.

import type { MediaInfo } from '../media/protocol'

export interface Thumb {
  time: number
  bitmap: ImageBitmap
}

export class MediaData {
  info: MediaInfo
  keyframes: Float64Array = new Float64Array(0)
  /** Sorted by time. */
  thumbs: Thumb[] = []
  peaks: Float32Array | null = null
  peakRate = 100
  /** True once the waveform covers the whole file. */
  peaksDone = false
  private listeners = new Set<() => void>()

  constructor(info: MediaInfo) {
    this.info = info
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  changed(): void {
    for (const l of this.listeners) l()
  }

  addThumb(t: Thumb): void {
    let i = this.thumbs.length
    while (i > 0 && this.thumbs[i - 1].time > t.time) i--
    this.thumbs.splice(i, 0, t)
  }

  /** Closest thumbnail at or before source time `t` (or the first one). */
  thumbAt(t: number): Thumb | null {
    const a = this.thumbs
    if (a.length === 0) return null
    let lo = 0
    let hi = a.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (a[mid].time <= t + 1e-3) lo = mid
      else hi = mid - 1
    }
    return a[lo]
  }

  dispose(): void {
    for (const t of this.thumbs) t.bitmap.close()
    this.thumbs = []
    this.listeners.clear()
  }
}
