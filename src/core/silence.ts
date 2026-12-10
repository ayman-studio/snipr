// "Silences gone, 1 click" (Pro): finds the quiet passages of the source from its waveform and cuts
// them out of the edit. Runs on the device, from the peaks the analysis worker already computed
// (one peak per 1/100 s): nothing is sent anywhere and no AI minute is used.
// Pure functions, no DOM.

import { type Clip, makeClip, MIN_CLIP, rateOf } from './edit'

export interface SilenceOptions {
  /** Shortest pause worth removing, in seconds. Shorter pauses are part of speech rhythm. */
  minSilence?: number
  /** Sound kept on each side of a removed pause, in seconds, so words are not clipped. */
  padding?: number
}

/** A range of the source, in seconds. */
export interface Range {
  start: number
  end: number
}

const toDb = (v: number) => 20 * Math.log10(Math.max(v, 1e-5))

function percentile(sorted: Float32Array, p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]
}

/**
 * The loudness under which a moment counts as silent, from the file itself: between its noise floor
 * and its speech level, so it works for a quiet room and a noisy street alike.
 */
export function silenceThreshold(peaks: Float32Array): number {
  const db = Float32Array.from(peaks, toDb).sort()
  const floor = percentile(db, 0.1)
  const speech = percentile(db, 0.9)
  // Under 6 dB between the two: no real pauses (music, constant noise), nothing counts as silent.
  if (speech - floor < 6) return -Infinity
  return Math.min(floor + (speech - floor) * 0.3, -18)
}

/** Silent ranges of the source, already shrunk by the padding. */
export function findSilences(peaks: Float32Array, rate: number, duration: number, options: SilenceOptions = {}): Range[] {
  const minSilence = options.minSilence ?? 0.5
  const padding = options.padding ?? 0.12
  const threshold = silenceThreshold(peaks)
  if (threshold === -Infinity) return []
  // Smooth over 50 ms so a single quiet bucket inside a word is not taken for a pause.
  const win = Math.max(1, Math.round(rate * 0.05))
  const out: Range[] = []
  let runStart = -1
  const n = Math.min(peaks.length, Math.ceil(duration * rate))
  for (let i = 0; i <= n; i++) {
    let loud = i === n
    if (!loud) {
      let m = 0
      for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) if (peaks[j] > m) m = peaks[j]
      loud = toDb(m) > threshold
    }
    if (!loud && runStart < 0) runStart = i
    if (loud && runStart >= 0) {
      const start = runStart / rate
      const end = Math.min(i / rate, duration)
      if (end - start >= minSilence) {
        // Keep the padding inside the edges of the file too: no need to keep sound before 0 or after the end.
        const a = start <= 0 ? 0 : start + padding
        const b = end >= duration ? duration : end - padding
        if (b - a >= MIN_CLIP) out.push({ start: a, end: b })
      }
      runStart = -1
    }
  }
  return out
}

/** Cuts the given source ranges out of every clip. Returns the same array when nothing changes. */
export function removeSourceRanges(clips: readonly Clip[], ranges: readonly Range[]): readonly Clip[] {
  if (!ranges.length) return clips
  const out: Clip[] = []
  let changed = false
  for (const clip of clips) {
    let pieces: Range[] = [{ start: clip.start, end: clip.end }]
    for (const r of ranges) {
      if (r.end <= clip.start || r.start >= clip.end) continue
      const next: Range[] = []
      for (const p of pieces) {
        if (r.end <= p.start || r.start >= p.end) {
          next.push(p)
          continue
        }
        if (r.start > p.start) next.push({ start: p.start, end: r.start })
        if (r.end < p.end) next.push({ start: r.end, end: p.end })
      }
      pieces = next
    }
    if (pieces.length === 1 && pieces[0].start === clip.start && pieces[0].end === clip.end) {
      out.push(clip)
      continue
    }
    changed = true
    for (const p of pieces) if ((p.end - p.start) / rateOf(clip) >= MIN_CLIP) out.push(makeClip(p.start, p.end, rateOf(clip)))
  }
  return changed ? out : clips
}

/** Seconds of the edit (on the timeline) that removing `ranges` would take away. */
export function removedLength(clips: readonly Clip[], ranges: readonly Range[]): number {
  let total = 0
  for (const clip of clips)
    for (const r of ranges) {
      const a = Math.max(clip.start, r.start)
      const b = Math.min(clip.end, r.end)
      if (b > a) total += (b - a) / rateOf(clip)
    }
  return total
}
