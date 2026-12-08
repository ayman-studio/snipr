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
