// The "custom" export: resolution, frame rate and quality chosen by hand. Shared by both editors and
// remembered in this browser. A custom export is always rendered again (re-encoded) into an MP4.

export type Quality = 'low' | 'medium' | 'high'

export interface CustomExport {
  /** Height of the output (the short side for upright video); null = same as the original. */
  short: number | null
  /** Frames per second; null = same as the original. */
  fps: number | null
  quality: Quality
}

const KEY = 'snipr:export-custom'
export const SHORT_SIDES = [2160, 1440, 1080, 720, 480]
export const FRAME_RATES = [240, 120, 60, 50, 30, 25, 24]
/** The highest frame rate of an export. */
export const MAX_FPS = 240
export const QUALITIES: Quality[] = ['low', 'medium', 'high']

export function loadCustom(): CustomExport {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<CustomExport> | null
    return {
      short: typeof s?.short === 'number' ? s.short : null,
      fps: typeof s?.fps === 'number' ? s.fps : null,
      quality: s?.quality && QUALITIES.includes(s.quality) ? s.quality : 'high',
    }
  } catch {
    return { short: null, fps: null, quality: 'high' }
  }
}

export function saveCustom(c: CustomExport): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c))
  } catch {
    // Best effort.
  }
}

/** The output size: the original scaled so its short side is `short` (up or down), even numbers. */
export function customSize(c: CustomExport, width: number, height: number): { width: number; height: number } {
  const short = Math.min(width, height)
  const scale = c.short ? c.short / short : 1
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2)
  return { width: even(width), height: even(height) }
}

export function customFps(c: CustomExport, fps: number): number {
  return c.fps ?? Math.min(MAX_FPS, Math.max(1, Math.round(fps || 30)))
}

/** "1080p" for a 1920×1080 or a 1080×1920 video. */
export const shortName = (short: number) => (short === 2160 ? '4K' : short === 1440 ? '2K' : `${short}p`)
