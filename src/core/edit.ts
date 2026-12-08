// The edit model: an ordered list of clips, each one a range of the source video.
// Timeline time = position in the edited result. Source time = position in the original file.
// Pure functions only, no DOM, no React.

export interface Clip {
  id: number
  /** Source start, in seconds. */
  start: number
  /** Source end, in seconds (exclusive). */
  end: number
}

/** Shortest clip we allow, so a split never leaves a zero-length sliver. */
export const MIN_CLIP = 0.05

let nextId = 1
export function makeClip(start: number, end: number): Clip {
  return { id: nextId++, start, end }
}

export const clipLength = (c: Clip) => c.end - c.start

export function totalLength(clips: readonly Clip[]): number {
  let sum = 0
  for (const c of clips) sum += clipLength(c)
  return sum
}

/** Timeline time at which clip `index` starts. */
export function clipOffset(clips: readonly Clip[], index: number): number {
  let t = 0
  for (let i = 0; i < index; i++) t += clipLength(clips[i])
  return t
}

export interface Location {
  index: number
  clip: Clip
  /** Timeline time at which the clip starts. */
  offset: number
  /** Matching time in the source file. */
  sourceTime: number
}

/**
 * Finds the clip under timeline time `t`. A time exactly on a boundary belongs to the clip that starts
 * there, except at the very end, which belongs to the last clip.
 */
export function locate(clips: readonly Clip[], t: number): Location | null {
  if (clips.length === 0) return null
  let offset = 0
  for (let index = 0; index < clips.length; index++) {
    const clip = clips[index]
    const len = clipLength(clip)
    if (t < offset + len || index === clips.length - 1) {
      const local = Math.min(Math.max(t - offset, 0), len)
      return { index, clip, offset, sourceTime: clip.start + local }
    }
    offset += len
  }
  return null
}

/** Splits the clip under timeline time `t` in two. Returns the same array when the cut is too close to an edge. */
export function splitAt(clips: readonly Clip[], t: number): readonly Clip[] {
  const loc = locate(clips, t)
  if (!loc) return clips
  const { clip, index, sourceTime } = loc
  if (sourceTime - clip.start < MIN_CLIP || clip.end - sourceTime < MIN_CLIP) return clips
  const left = makeClip(clip.start, sourceTime)
  const right = makeClip(sourceTime, clip.end)
  return [...clips.slice(0, index), left, right, ...clips.slice(index + 1)]
}

/** Removes the timeline range [a, b) and closes the gap. */
export function removeRange(clips: readonly Clip[], a: number, b: number): readonly Clip[] {
  if (b < a) [a, b] = [b, a]
  if (b - a <= 0) return clips
  const out: Clip[] = []
  let offset = 0
  for (const clip of clips) {
    const len = clipLength(clip)
    const clipA = offset
    const clipB = offset + len
    offset = clipB
    if (b <= clipA || a >= clipB) {
      out.push(clip)
      continue
    }
    // Part before the range.
    if (a > clipA) {
      const end = clip.start + (a - clipA)
      if (end - clip.start >= MIN_CLIP) out.push(makeClip(clip.start, end))
    }
    // Part after the range.
    if (b < clipB) {
      const start = clip.start + (b - clipA)
      if (clip.end - start >= MIN_CLIP) out.push(makeClip(start, clip.end))
    }
  }
  return out
}

export function removeClip(clips: readonly Clip[], id: number): readonly Clip[] {
  return clips.filter((c) => c.id !== id)
}

export function moveClip(clips: readonly Clip[], from: number, to: number): readonly Clip[] {
  if (from === to) return clips
  const out = clips.slice()
  const [c] = out.splice(from, 1)
  out.splice(to, 0, c)
  return out
}

/** True when clip `b` picks up in the source exactly where clip `a` stops (as after a plain split). */
export function isContiguous(a: Clip, b: Clip): boolean {
  return Math.abs(a.end - b.start) < 1e-6
}
