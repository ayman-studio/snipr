/** 75.4 -> "1:15.4". Tenths are enough to find a cut; frames would be noise for most people. */
export function timecode(t: number): string {
  const safe = Math.max(0, t)
  const m = Math.floor(safe / 60)
  const s = safe - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

export function seconds(t: number): string {
  return t < 10 ? `${t.toFixed(1)} s` : `${Math.round(t)} s`
}

/** 75.4 s at 30 fps -> "00:01:15:12", the timecode of editing software (hours, minutes, seconds, frames). */
export function timecodeFrames(t: number, frameRate: number): string {
  const fps = Math.max(1, Math.round(frameRate || 30))
  const frames = Math.floor(Math.max(0, t) * fps + 1e-6)
  const two = (n: number) => String(n).padStart(2, '0')
  const seconds = Math.floor(frames / fps)
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}:${two(frames % fps)}`
}

/** 1288490188 -> "1.2 GB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

/** 3840 x 2160 -> "4K". Phone videos are often upright, so the long side decides. */
export function resolutionName(width: number, height: number): string {
  const long = Math.max(width, height)
  const short = Math.min(width, height)
  if (long >= 3800) return '4K'
  if (short >= 1440) return '1440p'
  if (short >= 1080) return '1080p'
  if (short >= 720) return '720p'
  return `${width}×${height}`
}
