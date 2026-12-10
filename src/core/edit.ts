// The edit model: an ordered list of clips, each one a range of the source video.
// Timeline time = position in the edited result. Source time = position in the original file.
// Pure functions only, no DOM, no React.

export interface Clip {
  id: number
  /** Source start, in seconds. */
  start: number
  /** Source end, in seconds (exclusive). */
  end: number
  /** Playback speed (2 = twice as fast, 0.5 = slow motion). None = 1. */
  speed?: number
}

/** The speeds offered in the editors, slowest first. */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const

/** A clip's playback speed (1 when it has none). */
export const rateOf = (c: Clip) => c.speed ?? 1

/** Shortest clip we allow, so a split never leaves a zero-length sliver. */
export const MIN_CLIP = 0.05

let nextId = 1
export function makeClip(start: number, end: number, speed = 1): Clip {
  return speed === 1 ? { id: nextId++, start, end } : { id: nextId++, start, end, speed }
}

/** How long the clip lasts in the edit (its source range played at its speed). */
export const clipLength = (c: Clip) => (c.end - c.start) / rateOf(c)

/** Whether any clip plays at another speed than 1. */
export const hasSpeed = (clips: readonly Clip[]) => clips.some((c) => rateOf(c) !== 1)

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
      return { index, clip, offset, sourceTime: Math.min(clip.end, clip.start + local * rateOf(clip)) }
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
  const left = makeClip(clip.start, sourceTime, rateOf(clip))
  const right = makeClip(sourceTime, clip.end, rateOf(clip))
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
    const r = rateOf(clip)
    // Part before the range.
    if (a > clipA) {
      const end = clip.start + (a - clipA) * r
      if (end - clip.start >= MIN_CLIP) out.push(makeClip(clip.start, end, r))
    }
    // Part after the range.
    if (b < clipB) {
      const start = clip.start + (b - clipA) * r
      if (clip.end - start >= MIN_CLIP) out.push(makeClip(start, clip.end, r))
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
  return Math.abs(a.end - b.start) < 1e-6 && rateOf(a) === rateOf(b)
}

/**
 * Plays the timeline range [a, b) at `speed`: the clips across it are split at its edges and the parts
 * inside get the new speed. Returns the clips and the ids of the changed ones.
 */
export function setSpeed(clips: readonly Clip[], a: number, b: number, speed: number): { clips: readonly Clip[]; changed: number[] } {
  if (b < a) [a, b] = [b, a]
  const out: Clip[] = []
  const changed: number[] = []
  let offset = 0
  for (const clip of clips) {
    const len = clipLength(clip)
    const clipA = offset
    const clipB = offset + len
    offset = clipB
    const r = rateOf(clip)
    // Edges closer than a frame or so to the clip's own edges are taken as the edges.
    const from = a - clipA < 0.02 ? clip.start : clip.start + (a - clipA) * r
    const to = clipB - b < 0.02 ? clip.end : clip.start + (b - clipA) * r
    if (b <= clipA + 1e-6 || a >= clipB - 1e-6 || to - from < MIN_CLIP || r === speed) {
      out.push(clip)
      continue
    }
    // A sliver too short to stay a clip of its own goes with the part that changes.
    const left = from - clip.start >= MIN_CLIP
    const right = clip.end - to >= MIN_CLIP
    if (left) out.push(makeClip(clip.start, from, r))
    const mid = makeClip(left ? from : clip.start, right ? to : clip.end, speed)
    out.push(mid)
    changed.push(mid.id)
    if (right) out.push(makeClip(to, clip.end, r))
  }
  return changed.length ? { clips: out, changed } : { clips, changed }
}

/** Keeps only the timeline range [a, b): what "export the selection" exports. */
export function keepRange(clips: readonly Clip[], a: number, b: number): readonly Clip[] {
  if (b < a) [a, b] = [b, a]
  const out: Clip[] = []
  let offset = 0
  for (const clip of clips) {
    const len = clipLength(clip)
    const clipA = offset
    const clipB = offset + len
    offset = clipB
    if (b <= clipA || a >= clipB) continue
    const r = rateOf(clip)
    const start = a > clipA ? clip.start + (a - clipA) * r : clip.start
    const end = b < clipB ? clip.start + (b - clipA) * r : clip.end
    if (end - start < MIN_CLIP / 2) continue
    out.push(start === clip.start && end === clip.end ? clip : makeClip(start, end, r))
  }
  return out
}
