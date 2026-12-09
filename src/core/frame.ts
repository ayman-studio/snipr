// Where a picture sits in the frame of the edit (the "sequence"). Pure geometry, shared by the preview,
// the resize box and the render worker.
//
// A clip's transform is relative to the frame: `scale` 1 = the picture fits the frame (letterboxed if
// its shape differs, like "contain"), `x` and `y` move its centre by a fraction of the frame's width and
// height (0 = centred).

export interface Transform {
  x: number
  y: number
  scale: number
}

export const IDENTITY: Transform = { x: 0, y: 0, scale: 1 }
export const MIN_SCALE = 0.05
export const MAX_SCALE = 8

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** The picture's rectangle in the frame, in frame pixels. */
export function placeRect(t: Transform | undefined, srcW: number, srcH: number, W: number, H: number): Rect {
  const tr = t ?? IDENTITY
  const fit = Math.min(W / Math.max(1, srcW), H / Math.max(1, srcH)) * tr.scale
  const w = srcW * fit
  const h = srcH * fit
  return { x: W / 2 + tr.x * W - w / 2, y: H / 2 + tr.y * H - h / 2, w, h }
}

/** Whether the rectangle hides the whole frame (what lies under it needn't be decoded). */
export function covers(r: Rect, W: number, H: number): boolean {
  const e = 0.5
  return r.x <= e && r.y <= e && r.x + r.w >= W - e && r.y + r.h >= H - e
}

export function isIdentity(t: Transform | undefined): boolean {
  return !t || (Math.abs(t.x) < 1e-4 && Math.abs(t.y) < 1e-4 && Math.abs(t.scale - 1) < 1e-4)
}
