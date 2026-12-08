// Plans where an export really cuts, before any byte is written. Shared by the UI (to tell the user
// how much a fast export moves the cuts) and the exporter.

export type Range = [number, number]

/** Joins ranges that follow each other in the source (a split that was never deleted). */
export function mergeContiguous(ranges: readonly Range[]): Range[] {
  const out: Range[] = []
  for (const [a, b] of ranges) {
    if (b - a <= 1e-3) continue
    const last = out[out.length - 1]
    if (last && Math.abs(last[1] - a) < 1e-6) last[1] = b
    else out.push([a, b])
  }
  return out
}

export interface CopyPlan {
  ranges: Range[]
  /** Largest distance, in seconds, between a cut the user made and where the fast export puts it. */
  maxShift: number
}

/**
 * Without re-encoding, a clip can only start on a keyframe. A start moves back to the keyframe before
 * it only when that brings back nothing the user removed and does not replay the previous clip.
 * Otherwise it moves forward to the next keyframe: losing a fraction of a second is a smaller surprise
 * than seeing a deleted passage reappear.
 */
export function planCopy(input: readonly Range[], keyframes: ArrayLike<number>): CopyPlan {
  const ranges = mergeContiguous(input)
  if (keyframes.length === 0) return { ranges, maxShift: 0 }
  const out: Range[] = []
  let maxShift = 0
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i]
    const prev = i > 0 ? ranges[i - 1] : null
    const idx = lastAtOrBefore(keyframes, start + 1e-4)
    const before = idx >= 0 ? keyframes[idx] : keyframes[0]
    const after = idx + 1 < keyframes.length ? keyframes[idx + 1] : Infinity
    const backBlocked =
      !isCovered(ranges, before, start) || (prev !== null && prev[0] < start - 1e-6 && prev[1] > before + 1e-6)
    let snapped: number
    if (Math.abs(before - start) < 1e-4) snapped = before
    else if (backBlocked && after < end) snapped = after
    else if (!backBlocked && after < end && after - start < start - before) snapped = after
    else snapped = before
    maxShift = Math.max(maxShift, Math.abs(snapped - start))
    if (end - snapped > 1e-3) out.push([snapped, end])
  }
  return { ranges: out, maxShift }
}

/** True when [a, b) lies entirely inside the kept ranges. */
function isCovered(ranges: readonly Range[], a: number, b: number): boolean {
  const sorted = ranges.slice().sort((x, y) => x[0] - y[0])
  let reach = a
  for (const [s, e] of sorted) {
    if (s > reach + 1e-6) break
    reach = Math.max(reach, e)
    if (reach >= b - 1e-6) return true
  }
  return reach >= b - 1e-6
}

function lastAtOrBefore(sorted: ArrayLike<number>, t: number): number {
  let lo = 0
  let hi = sorted.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid] <= t) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}
