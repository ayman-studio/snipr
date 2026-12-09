// Where each track sits in the advanced timeline. Shared by the canvas view and the React track headers.

import { type Project, type TrackKind, trackName } from '../../core/project'

export const RULER_H = 30
export const VIDEO_H = 56
export const AUDIO_H = 42
export const ROW_GAP = 4
/** Space between the video tracks and the audio tracks. */
export const DIVIDER = 12
/** Limits when a track is made taller or shorter by dragging the bottom of its header. */
export const MIN_TRACK_H = 26
export const MAX_TRACK_H = 180
export const TOP_PAD = 8
/** Where time 0 is drawn, from the left edge of the tracks. */
export const PAD_L = 16

export interface Row {
  id: number
  kind: TrackKind
  name: string
  y: number
  h: number
  off: boolean
  locked: boolean
}

/** `heights`: tracks the user made taller or shorter, by track id. */
export function layoutRows(p: Project, heights?: ReadonlyMap<number, number>): Row[] {
  const rows: Row[] = []
  let y = TOP_PAD
  let prev: TrackKind | null = null
  for (const t of p.tracks) {
    if (prev === 'video' && t.kind === 'audio') y += DIVIDER - ROW_GAP
    const h = heights?.get(t.id) ?? (t.kind === 'video' ? VIDEO_H : AUDIO_H)
    rows.push({ id: t.id, kind: t.kind, name: trackName(p, t.id), y, h, off: t.off, locked: t.locked })
    y += h + ROW_GAP
    prev = t.kind
  }
  return rows
}

export function rowsHeight(rows: Row[]): number {
  const last = rows.at(-1)
  return last ? last.y + last.h + TOP_PAD : 0
}
