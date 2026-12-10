// The project of the advanced editor: several source files, video and audio tracks, and clips placed
// freely on them. Gaps are allowed (they play as black and silence); clips on the same track never
// overlap: placing a clip over others overwrites them, like editing software does.
// Pure functions only, no DOM, no React.

import { isIdentity, type Transform } from './frame'

export type TrackKind = 'video' | 'audio'

export interface Track {
  id: number
  kind: TrackKind
  /** Video track: not shown. Audio track: not heard. */
  off: boolean
  locked: boolean
}

export interface PClip {
  id: number
  source: number
  track: number
  /** Timeline time where the clip starts. */
  at: number
  /** Source time of its first frame. */
  in: number
  /** Source time where it stops (exclusive). */
  out: number
  /** The clip it moves and cuts with (the picture and the sound of the same file). */
  link: number | null
  /** Sound level, 0 to 1 (audio clips). */
  volume: number
  /** Where the picture sits in the frame (video clips). None = fits the frame, centred. */
  fit?: Transform
  /** Playback speed (2 = twice as fast, so half as long on the timeline). None = 1. */
  speed?: number
}

export interface Marker {
  id: number
  at: number
}

export interface Project {
  /** Video tracks first, from the top one down to V1, then audio tracks from A1 down. */
  tracks: readonly Track[]
  clips: readonly PClip[]
  markers: readonly Marker[]
}

/** What the timeline needs to know about a source to place it. */
export interface SourceShape {
  id: number
  duration: number
  hasVideo: boolean
  hasAudio: boolean
  /** A still image: any length can be taken from it. */
  still: boolean
}

export const MIN_LEN = 1 / 30
/** Length given to a still image dropped on the timeline. */
export const STILL_LEN = 5
const EPS = 1e-6

let nextId = 1
const id = () => nextId++

/** After a saved project is read back: new tracks, clips and markers get ids above the ones it holds. */
export function reserveIds(p: Project): void {
  for (const x of [...p.tracks, ...p.clips, ...p.markers]) nextId = Math.max(nextId, x.id + 1)
}

export const speedOf = (c: PClip) => c.speed ?? 1
/** Length on the timeline. */
export const clipLen = (c: PClip) => (c.out - c.in) / speedOf(c)
export const clipEnd = (c: PClip) => c.at + clipLen(c)
/** Source time shown at timeline time `t`. */
export const sourceAt = (c: PClip, t: number) => c.in + (t - c.at) * speedOf(c)

export function emptyProject(): Project {
  return normalize({ tracks: [], clips: [], markers: [] })
}

export function projectDuration(p: Project): number {
  let d = 0
  for (const c of p.clips) d = Math.max(d, clipEnd(c))
  return d
}

export function trackOf(p: Project, trackId: number): Track | undefined {
  return p.tracks.find((t) => t.id === trackId)
}

export function videoTracks(p: Project): Track[] {
  return p.tracks.filter((t) => t.kind === 'video')
}

export function audioTracks(p: Project): Track[] {
  return p.tracks.filter((t) => t.kind === 'audio')
}

/** "V1", "V2"… counted from the bottom video track; "A1", "A2"… from the top audio track. */
export function trackName(p: Project, trackId: number): string {
  const t = trackOf(p, trackId)
  if (!t) return ''
  if (t.kind === 'video') {
    const vs = videoTracks(p)
    return `V${vs.length - vs.indexOf(t)}`
  }
  return `A${audioTracks(p).indexOf(t) + 1}`
}

export function clipsOn(p: Project, trackId: number): PClip[] {
  return p.clips.filter((c) => c.track === trackId).sort((a, b) => a.at - b.at)
}

export function clipAt(p: Project, trackId: number, t: number): PClip | undefined {
  return p.clips.find((c) => c.track === trackId && t >= c.at - EPS && t < clipEnd(c) - EPS)
}

/** The clip and its linked partner. */
export function withLinked(p: Project, ids: Iterable<number>): Set<number> {
  const out = new Set(ids)
  for (const c of p.clips) if (out.has(c.id) && c.link !== null) out.add(c.link)
  return out
}

/** Every edit point of the project (starts and ends of clips), plus 0, sorted. */
export function editPoints(p: Project): number[] {
  const set = new Set<number>([0])
  for (const c of p.clips) {
    set.add(round(c.at))
    set.add(round(clipEnd(c)))
  }
  return [...set].sort((a, b) => a - b)
}

const round = (t: number) => Math.round(t * 1e6) / 1e6

/**
 * Keeps one empty video track above the others and one empty audio track below them, so there is
 * always somewhere to drop a clip (like CapCut). V1 and A1 always exist.
 */
export function normalize(p: Project): Project {
  const used = new Set(p.clips.map((c) => c.track))
  let vs = p.tracks.filter((t) => t.kind === 'video')
  let as = p.tracks.filter((t) => t.kind === 'audio')
  // Trim empty tracks at the outer ends, then add exactly one spare.
  while (vs.length > 1 && !used.has(vs[0].id) && !used.has(vs[1].id)) vs = vs.slice(1)
  while (as.length > 1 && !used.has(as[as.length - 1].id) && !used.has(as[as.length - 2].id)) as = as.slice(0, -1)
  if (vs.length === 0) vs = [newTrack('video')]
  if (as.length === 0) as = [newTrack('audio')]
  if (used.has(vs[0].id)) vs = [newTrack('video'), ...vs]
  if (used.has(as[as.length - 1].id)) as = [...as, newTrack('audio')]
  const tracks = [...vs, ...as]
  if (tracks.length === p.tracks.length && tracks.every((t, i) => t === p.tracks[i])) return p
  return { ...p, tracks }
}

function newTrack(kind: TrackKind): Track {
  return { id: id(), kind, off: false, locked: false }
}

/**
 * Right halves of clips that `clearRange` split in two during the current edit, by original clip id:
 * when the picture and the sound of a linked pair are both split, their right halves stay linked.
 */
const splits = new Map<number, number>()

/** Clears [a, b) on one track: clips there are cut back, split or removed. */
function clearRange(clips: PClip[], trackId: number, a: number, b: number, keep: Set<number> = new Set()): PClip[] {
  const out: PClip[] = []
  const fix = new Map<number, number>()
  for (const c of clips) {
    if (c.track !== trackId || keep.has(c.id)) {
      out.push(c)
      continue
    }
    const end = clipEnd(c)
    if (end <= a + EPS || c.at >= b - EPS) {
      out.push(c)
      continue
    }
    const split = c.at < a - EPS && a - c.at >= MIN_LEN
    if (split) out.push({ ...c, out: sourceAt(c, a) })
    if (end > b + EPS && end - b >= MIN_LEN) {
      const cut = sourceAt(c, b)
      let rightId = c.id
      let link = c.link
      if (split) {
        rightId = id()
        splits.set(c.id, rightId)
        link = c.link !== null ? (splits.get(c.link) ?? null) : null
        if (link !== null) fix.set(link, rightId)
      }
      out.push({ ...c, id: rightId, at: b, in: cut, link })
    }
  }
  return relink(fix.size ? out.map((c) => (fix.has(c.id) ? { ...c, link: fix.get(c.id)! } : c)) : out)
}

/** Drops links whose partner no longer exists or no longer lines up with the clip. */
function relink(clips: PClip[]): PClip[] {
  const byId = new Map(clips.map((c) => [c.id, c]))
  return clips.map((c) => {
    if (c.link === null) return c
    const other = byId.get(c.link)
    if (other && other.link === c.id) return c
    return { ...c, link: null }
  })
}

/**
 * Places a source on the timeline at `at`: its picture on `videoTrack` and its sound on `audioTrack`,
 * linked. What was there is overwritten. Returns the project and the new clips.
 */
export function placeSource(
  p: Project,
  src: SourceShape,
  at: number,
  videoTrack: number | null,
  audioTrack: number | null,
  range?: [number, number],
  speed = 1,
): { project: Project; added: number[] } {
  splits.clear()
  const [inT, outT] = range ?? [0, src.still ? STILL_LEN : src.duration]
  const len = (outT - inT) / speed
  const fast = speed !== 1 ? { speed } : {}
  let clips = p.clips.slice()
  const added: PClip[] = []
  const vTrack = src.hasVideo ? (videoTrack ?? videoTracks(p).at(-1)!.id) : null
  const aTrack = src.hasAudio ? (audioTrack ?? audioTracks(p)[0].id) : null
  if (vTrack !== null) {
    clips = clearRange(clips, vTrack, at, at + len)
    added.push({ id: id(), source: src.id, track: vTrack, at, in: inT, out: outT, link: null, volume: 1, ...fast })
  }
  if (aTrack !== null) {
    clips = clearRange(clips, aTrack, at, at + len)
    added.push({ id: id(), source: src.id, track: aTrack, at, in: inT, out: outT, link: null, volume: 1, ...fast })
  }
  if (added.length === 2) {
    added[0].link = added[1].id
    added[1].link = added[0].id
  }
  return { project: normalize({ ...p, clips: [...clips, ...added] }), added: added.map((c) => c.id) }
}

/**
 * Cuts at timeline time `t`: the clips in `ids` (and their linked partners), or when `ids` is empty,
 * every clip under `t` on unlocked tracks. Returns the same project when nothing was cut.
 */
export function splitAt(p: Project, t: number, ids: ReadonlySet<number> = new Set()): Project {
  const targets = ids.size ? withLinked(p, ids) : null
  const locked = new Set(p.tracks.filter((tr) => tr.locked).map((tr) => tr.id))
  const pairs = new Map<number, number>()
  const clips: PClip[] = []
  let changed = false
  for (const c of p.clips) {
    const inside = t - c.at >= MIN_LEN && clipEnd(c) - t >= MIN_LEN
    if (!inside || locked.has(c.track) || (targets && !targets.has(c.id))) {
      clips.push(c)
      continue
    }
    changed = true
    const cut = sourceAt(c, t)
    const rightId = id()
    pairs.set(c.id, rightId)
    clips.push({ ...c, out: cut }, { ...c, id: rightId, at: t, in: cut })
  }
  if (!changed) return p
  // The right halves of two linked clips stay linked together.
  const fixed = clips.map((c) => {
    const left = [...pairs.entries()].find(([, r]) => r === c.id)?.[0]
    if (left !== undefined && c.link !== null) return { ...c, link: pairs.get(c.link) ?? null }
    return c
  })
  return { ...p, clips: relink(fixed) }
}

/** Removes clips, leaving gaps. */
export function removeClips(p: Project, ids: ReadonlySet<number>): Project {
  if (ids.size === 0) return p
  return normalize({ ...p, clips: relink(p.clips.filter((c) => !ids.has(c.id))) })
}

/**
 * Removes clips and closes the hole they leave, on every track, where nothing else is in the way
 * (a ripple delete).
 */
export function rippleRemove(p: Project, ids: ReadonlySet<number>): Project {
  const gone = p.clips.filter((c) => ids.has(c.id))
  if (gone.length === 0) return p
  let next = removeClips(p, ids)
  // Close each span that is now empty on every track, from the last one back.
  const spans = gone.map((c) => [c.at, clipEnd(c)] as [number, number]).sort((x, y) => y[0] - x[0])
  for (const [a, b] of spans) {
    const blocked = next.clips.some((c) => c.at < b - EPS && clipEnd(c) > a + EPS)
    if (!blocked) next = shiftAfter(next, a, -(b - a))
  }
  return next
}

/** Moves every clip that starts at or after `from` by `delta` seconds (on unlocked tracks). */
function shiftAfter(p: Project, from: number, delta: number): Project {
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  return { ...p, clips: p.clips.map((c) => (c.at >= from - EPS && !locked.has(c.track) ? { ...c, at: Math.max(0, c.at + delta) } : c)) }
}

/** Removes [a, b) from every unlocked track and pulls what follows back (Premiere's "extract"). */
export function extractRange(p: Project, a: number, b: number): Project {
  splits.clear()
  if (b < a) [a, b] = [b, a]
  if (b - a < MIN_LEN) return p
  let clips = p.clips.slice()
  for (const t of p.tracks) if (!t.locked) clips = clearRange(clips, t.id, a, b)
  return normalize(shiftAfter({ ...p, clips }, b - EPS, -(b - a)))
}

/** Trims the clips under `t` (or the given ones) so they start (side "start") or stop ("end") at `t`, then closes the gap. */
export function rippleTrimTo(p: Project, t: number, side: 'start' | 'end', ids: ReadonlySet<number> = new Set()): Project {
  const targets = ids.size ? withLinked(p, ids) : null
  const locked = new Set(p.tracks.filter((tr) => tr.locked).map((tr) => tr.id))
  const under = p.clips.filter((c) => !locked.has(c.track) && t > c.at + EPS && t < clipEnd(c) - EPS && (!targets || targets.has(c.id)))
  if (under.length === 0) return p
  if (side === 'start') {
    const a = Math.min(...under.map((c) => c.at))
    return extractRange(p, a, t)
  }
  const b = Math.max(...under.map(clipEnd))
  return extractRange(p, t, b)
}

/**
 * Moves clips (with their linked partners) by `dt` seconds and `dTrack` tracks of the same kind,
 * overwriting what they land on. `dTrack` counts in display order (positive = down).
 */
export function moveClips(p: Project, ids: ReadonlySet<number>, dt: number, dTrack: number): Project {
  splits.clear()
  const moving = withLinked(p, ids)
  const tracksByKind = { video: videoTracks(p), audio: audioTracks(p) }
  const sel = p.clips.filter((c) => moving.has(c.id))
  if (sel.length === 0) return p
  // Never before 0.
  const minAt = Math.min(...sel.map((c) => c.at))
  dt = Math.max(dt, -minAt)
  const targetTrack = (c: PClip): number => {
    const kind = trackOf(p, c.track)!.kind
    // The track change only applies to the kind of track that was grabbed (handled by the caller):
    // linked clips of the other kind keep their track.
    const list = tracksByKind[kind]
    const i = list.findIndex((t) => t.id === c.track)
    const j = Math.min(list.length - 1, Math.max(0, i + (kindShift[kind] ?? 0)))
    return list[j].id
  }
  const kindShift: Partial<Record<TrackKind, number>> = {}
  const grabbed = p.clips.find((c) => ids.has(c.id))
  if (grabbed) kindShift[trackOf(p, grabbed.track)!.kind] = dTrack
  if (Math.abs(dt) < EPS && !dTrack) return p
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  const moved = sel.filter((c) => !locked.has(c.track)).map((c) => ({ ...c, at: c.at + dt, track: targetTrack(c) }))
  if (moved.some((c) => locked.has(c.track))) return p
  const movedIds = new Set(moved.map((c) => c.id))
  let clips = p.clips.filter((c) => !movedIds.has(c.id))
  for (const c of moved) clips = clearRange(clips, c.track, c.at, clipEnd(c))
  return normalize({ ...p, clips: relink([...clips, ...moved]) })
}

/**
 * Drags one edge of a clip (and of its linked partner) to timeline time `t`, within what the source
 * holds. Overwrites neighbours it runs into.
 */
export function trimEdge(p: Project, clipId: number, edge: 'start' | 'end', t: number, sources: Map<number, SourceShape>): Project {
  splits.clear()
  const c = p.clips.find((x) => x.id === clipId)
  if (!c) return p
  const src = sources.get(c.source)
  const maxOut = src?.still ? Infinity : (src?.duration ?? c.out)
  const ids = withLinked(p, [clipId])
  const changed = new Map<number, PClip>()
  for (const x of p.clips) {
    if (!ids.has(x.id)) continue
    if (edge === 'start') {
      // New start: not before the source start, not past the end, not before 0.
      let at = Math.min(t, clipEnd(x) - MIN_LEN)
      at = Math.max(at, x.at - x.in / speedOf(x), 0)
      changed.set(x.id, { ...x, at, in: sourceAt(x, at) })
    } else {
      let end = Math.max(t, x.at + MIN_LEN)
      end = Math.min(end, x.at + (maxOut - x.in) / speedOf(x))
      changed.set(x.id, { ...x, out: sourceAt(x, end) })
    }
  }
  let clips = p.clips.map((x) => changed.get(x.id) ?? x)
  for (const x of changed.values()) clips = clearRange(clips, x.track, x.at, clipEnd(x), new Set(changed.keys()))
  return normalize({ ...p, clips: relink(clips) })
}

/** Copies the clips (with partners) right after the last of them, on the same tracks. */
export function duplicateClips(p: Project, ids: ReadonlySet<number>): { project: Project; added: number[] } {
  splits.clear()
  const sel = p.clips.filter((c) => withLinked(p, ids).has(c.id))
  if (sel.length === 0) return { project: p, added: [] }
  const start = Math.min(...sel.map((c) => c.at))
  const end = Math.max(...sel.map(clipEnd))
  const map = new Map(sel.map((c) => [c.id, id()]))
  const copies = sel.map((c) => ({ ...c, id: map.get(c.id)!, at: c.at - start + end, link: c.link !== null ? (map.get(c.link) ?? null) : null }))
  let clips = p.clips.slice()
  for (const c of copies) clips = clearRange(clips, c.track, c.at, clipEnd(c))
  return { project: normalize({ ...p, clips: relink([...clips, ...copies]) }), added: copies.map((c) => c.id) }
}

/**
 * Plays clips (with their partners) at `speed`. Each keeps its start: what follows it on its own track
 * moves by the length it gains or loses, so nothing is overwritten and picture and sound stay together.
 */
export function setSpeed(p: Project, ids: ReadonlySet<number>, speed: number): Project {
  const targets = withLinked(p, ids)
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  const changed = new Map<number, PClip>()
  for (const t of p.tracks) {
    if (locked.has(t.id)) continue
    let shift = 0
    for (const c of clipsOn(p, t.id)) {
      let next = shift ? { ...c, at: Math.max(0, c.at + shift) } : c
      if (targets.has(c.id) && speedOf(c) !== speed) {
        const { speed: _old, ...rest } = next
        next = speed === 1 ? rest : { ...rest, speed }
        shift += clipLen(next) - clipLen(c)
      }
      if (next !== c) changed.set(c.id, next)
    }
  }
  if (changed.size === 0) return p
  return normalize({ ...p, clips: p.clips.map((c) => changed.get(c.id) ?? c) })
}

export function setVolume(p: Project, ids: ReadonlySet<number>, volume: number): Project {
  return { ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, volume } : c)) }
}

export function setTransform(p: Project, ids: ReadonlySet<number>, fit: Transform): Project {
  const value = isIdentity(fit) ? undefined : fit
  return { ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, fit: value } : c)) }
}

export function setTrack(p: Project, trackId: number, patch: Partial<Pick<Track, 'off' | 'locked'>>): Project {
  return { ...p, tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) }
}

export function unlink(p: Project, ids: ReadonlySet<number>): Project {
  const all = withLinked(p, ids)
  return { ...p, clips: p.clips.map((c) => (all.has(c.id) ? { ...c, link: null } : c)) }
}

export function addMarker(p: Project, at: number): Project {
  if (p.markers.some((m) => Math.abs(m.at - at) < 1e-3)) return { ...p, markers: p.markers.filter((m) => Math.abs(m.at - at) >= 1e-3) }
  return { ...p, markers: [...p.markers, { id: id(), at }].sort((a, b) => a.at - b.at) }
}

/** The topmost visible video clip at `t`, the one the viewer sees. */
export function topVideoAt(p: Project, t: number): PClip | undefined {
  for (const tr of videoTracks(p)) {
    if (tr.off) continue
    const c = clipAt(p, tr.id, t)
    if (c) return c
  }
  return undefined
}

/**
 * The video clips seen at `t`, from the top one down, stopping at the first one that hides the whole
 * frame (`covers`): what lies under it is not drawn.
 */
export function videoLayersAt(p: Project, t: number, covers: (c: PClip) => boolean): PClip[] {
  const out: PClip[] = []
  for (const tr of videoTracks(p)) {
    if (tr.off) continue
    const c = clipAt(p, tr.id, t)
    if (!c) continue
    out.push(c)
    if (covers(c)) break
  }
  return out
}

/** The audio clips heard at `t`. */
export function audioAt(p: Project, t: number): PClip[] {
  const out: PClip[] = []
  for (const tr of audioTracks(p)) {
    if (tr.off) continue
    const c = clipAt(p, tr.id, t)
    if (c) out.push(c)
  }
  return out
}

/**
 * When the edit is only cuts of one file (its picture on V1 and its sound on A1, linked, back to back
 * from 0, nothing else), it can be exported without re-encoding. Returns the source ranges, or null.
 */
export function asSimpleCuts(p: Project): { source: number; ranges: [number, number][]; speeds: number[] } | null {
  if (p.clips.length === 0) return null
  const v1 = videoTracks(p).at(-1)!
  const a1 = audioTracks(p)[0]
  const vs = clipsOn(p, v1.id)
  const as = clipsOn(p, a1.id)
  if (vs.length === 0 || vs.length + as.length !== p.clips.length) return null
  if (v1.off || (as.length > 0 && a1.off)) return null
  const source = vs[0].source
  let t = 0
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i]
    if (v.source !== source || Math.abs(v.at - t) > 1e-3 || !isIdentity(v.fit)) return null
    if (as.length) {
      const a = as[i]
      if (!a || a.link !== v.id || Math.abs(a.at - v.at) > 1e-3 || Math.abs(a.in - v.in) > 1e-3 || Math.abs(a.out - v.out) > 1e-3 || a.volume !== 1 || speedOf(a) !== speedOf(v)) return null
    }
    t = clipEnd(v)
  }
  return { source, ranges: vs.map((v) => [v.in, v.out]), speeds: vs.map(speedOf) }
}
