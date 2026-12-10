// Auto-save of the advanced editor's project, so a reload (or a closed tab) loses nothing.
//
// Everything stays in this browser, like the rest of Snipr:
//   - the edit itself (tracks, clips, markers, name, playhead) is a small JSON file;
//   - the files it uses are copied into the browser's private storage (OPFS), streamed from disk to disk,
//     so even a 1 GB video is never held in memory. After a reload they are read back from there.
// There is one saved project, the last one: opening a new video in the advanced editor starts a new one
// once it has been edited. A short summary is kept in localStorage so the home page can offer to resume
// it without touching the disk.

import { clipEnd, type Project } from './project'
import type { Source, SourceKind } from './sources'

const DIR = 'project'
const JSON_NAME = 'project.json'
const SUMMARY_KEY = 'snipr:last-project'
/** Set for the tab while the advanced editor is open: a reload goes straight back into it. */
const OPEN_KEY = 'snipr:project-open'

export interface SavedSource {
  id: number
  name: string
  type: string
  size: number
  lastModified: number
  kind: SourceKind
  duration: number
  /** Name of its copy in the private storage, or null when it couldn't be copied (no room…). */
  stored: string | null
}

interface SavedFile {
  version: 1
  savedAt: number
  name: string
  playhead: number
  project: Project
  sources: SavedSource[]
}

export interface ProjectSummary {
  name: string
  savedAt: number
  files: number
  duration: number
}

/** A project read back from the disk, ready for the editor. */
export interface LoadedProject {
  name: string
  playhead: number
  project: Project
  /** Each saved source with its file, or null when the file is missing (to drop again). */
  sources: { saved: SavedSource; file: File | null }[]
}

export type SaveStatus = { kind: 'idle' } | { kind: 'saving'; progress: number | null } | { kind: 'saved'; at: number } | { kind: 'error'; message: string }

const hasOpfs = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory

async function dir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(DIR, { create: true })
}

/** A name for a file's copy that stays the same for the same file, so it is copied only once. */
function keyOf(f: File): string {
  const base = `${f.name}|${f.size}|${f.lastModified}`
  let h = 2166136261
  for (let i = 0; i < base.length; i++) h = Math.imul(h ^ base.charCodeAt(i), 16777619)
  return `src-${(h >>> 0).toString(36)}-${f.size.toString(36)}`
}

export function readSummary(): ProjectSummary | null {
  try {
    const s = JSON.parse(localStorage.getItem(SUMMARY_KEY) ?? 'null') as ProjectSummary | null
    return s && typeof s.savedAt === 'number' ? s : null
  } catch {
    return null
  }
}

export function markOpen(open: boolean): void {
  try {
    if (open) sessionStorage.setItem(OPEN_KEY, '1')
    else sessionStorage.removeItem(OPEN_KEY)
  } catch {
    // Best effort.
  }
}

/** Whether this tab was in the advanced editor before a reload. */
export function wasOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}

export async function loadProject(): Promise<LoadedProject | null> {
  if (!hasOpfs()) return null
  try {
    const d = await dir()
    const json = await (await d.getFileHandle(JSON_NAME)).getFile()
    const saved = JSON.parse(await json.text()) as SavedFile
    if (saved.version !== 1 || !saved.project) return null
    const sources = await Promise.all(
      saved.sources.map(async (s) => {
        if (!s.stored) return { saved: s, file: null }
        try {
          const copy = await (await d.getFileHandle(s.stored)).getFile()
          if (copy.size !== s.size) return { saved: s, file: null }
          // Back under its own name: a File made from a Blob points to the same bytes, nothing is copied.
          return { saved: s, file: new File([copy], s.name, { type: s.type, lastModified: s.lastModified }) }
        } catch {
          return { saved: s, file: null }
        }
      }),
    )
    // A clip speed, from when speed was part of the edit: the clip plays at 1x now, at the same place and
    // length on the timeline, so nothing after it moves or overlaps.
    const clips = saved.project.clips.map(({ speed, ...c }) => (speed && speed !== 1 ? { ...c, out: c.in + (c.out - c.in) / speed } : c))
    return { name: saved.name, playhead: saved.playhead, project: { ...saved.project, clips }, sources }
  } catch {
    return null
  }
}

/** Forgets the saved project and frees its files. */
export async function forgetProject(): Promise<void> {
  try {
    localStorage.removeItem(SUMMARY_KEY)
  } catch {
    // Best effort.
  }
  markOpen(false)
  if (!hasOpfs()) return
  try {
    const root = await navigator.storage.getDirectory()
    await root.removeEntry(DIR, { recursive: true })
  } catch {
    // Nothing saved.
  }
}

interface Snapshot {
  name: string
  playhead: number
  project: Project
  sources: readonly Source[]
}

/**
 * Saves the project of one editor as it changes. `save()` may be called on every change: the JSON is
 * written at most a few times a second, and each file is copied once, one after the other.
 */
export class ProjectSaver {
  private timer = 0
  private pending: Snapshot | null = null
  private last: Snapshot | null = null
  private stored = new Map<string, string>()
  private failed = new Set<string>()
  private copying: Promise<void> = Promise.resolve()
  private writing = false
  /** Closed once the editor is left: nothing more is written, and a reload no longer comes back to it. */
  private closed = false
  private listeners = new Set<() => void>()
  private _status: SaveStatus = { kind: 'idle' }
  private copyProgress: number | null = null
  private copiesLeft = 0
  /** Nothing is written until the project has something in it: an empty editor never replaces a saved project. */
  private started: boolean
  private onProblem: ((text: string) => void) | null = null

  constructor(alreadyStored: Iterable<[string, string]> = [], started = false) {
    for (const [key, name] of alreadyStored) this.stored.set(key, name)
    this.started = started
  }

  get status(): SaveStatus {
    return this._status
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  getStatus = (): SaveStatus => this._status

  /** The key a restored source already has on disk, so it isn't copied again. */
  static keyOf = keyOf

  /** `worthKeeping`: false while a new project is still untouched (it then never replaces the saved one). */
  save(snap: Snapshot, worthKeeping = true): void {
    if (this.closed || !hasOpfs()) return
    if (!this.started && (!worthKeeping || snap.project.clips.length === 0)) return
    this.started = true
    this.pending = snap
    this.last = snap
    for (const s of snap.sources) if (!s.loading && !s.error && !s.missing) this.copy(s)
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.flush(), 400)
    this.setStatus({ kind: 'saving', progress: this.copyProgress })
  }

  /** Writes what is pending right away (the page is being hidden or left). */
  flushNow(): void {
    clearTimeout(this.timer)
    void this.flush()
  }

  /** Where to say that a file couldn't be kept (no room left…). */
  onProblemSay(say: (text: string) => void): void {
    this.onProblem = say
  }

  open(): void {
    this.closed = false
  }

  /** The editor is left: what is pending is written, then nothing more. */
  close(): void {
    this.flushNow()
    this.closed = true
    markOpen(false)
  }

  private setStatus(s: SaveStatus): void {
    this._status = s
    for (const l of this.listeners) l()
  }

  private copy(s: Source): void {
    const key = keyOf(s.file)
    if (this.stored.has(key) || this.failed.has(key)) return
    this.failed.add(key) // Taken: not queued twice. Removed again once copied.
    this.copiesLeft++
    this.copying = this.copying.then(async () => {
      try {
        const d = await dir()
        const handle = await d.getFileHandle(key, { create: true })
        const out = await handle.createWritable()
        const total = s.file.size
        let done = 0
        const counter = new TransformStream<Uint8Array, Uint8Array>({
          transform: (chunk, ctl) => {
            done += chunk.byteLength
            this.copyProgress = total ? done / total : null
            ctl.enqueue(chunk)
          },
        })
        await s.file.stream().pipeThrough(counter).pipeTo(out)
        this.stored.set(key, key)
        this.failed.delete(key)
      } catch (err) {
        const full = err instanceof DOMException && err.name === 'QuotaExceededError'
        this.onProblem?.(
          full
            ? `Not enough room in this browser to keep “${s.file.name}”. The edit is saved, but you’ll have to drop that file again after a reload.`
            : `“${s.file.name}” couldn’t be kept in this browser. The edit is saved, but you’ll have to drop that file again after a reload.`,
        )
      } finally {
        this.copiesLeft--
        this.copyProgress = null
        // The JSON now knows the copy is there (even when the editor was left in the meantime).
        this.pending ??= this.last
        this.flushNow()
      }
    })
  }

  private async flush(): Promise<void> {
    const snap = this.pending
    if (!snap || this.writing) return
    this.pending = null
    this.writing = true
    try {
      const d = await dir()
      // A file that couldn't be read is left out; one that went missing keeps its place, to drop again.
      const sources: SavedSource[] = snap.sources
        .filter((s) => !s.loading || s.missing)
        .filter((s) => !s.error || s.missing)
        .map((s) => ({
          id: s.id,
          name: s.file.name,
          type: s.missing?.type ?? s.file.type,
          size: s.missing?.size ?? s.file.size,
          lastModified: s.missing?.lastModified ?? s.file.lastModified,
          kind: s.kind,
          duration: s.media.info.duration,
          stored: s.missing ? null : (this.stored.get(keyOf(s.file)) ?? null),
        }))
      const file: SavedFile = { version: 1, savedAt: Date.now(), name: snap.name, playhead: snap.playhead, project: snap.project, sources }
      const out = await (await d.getFileHandle(JSON_NAME, { create: true })).createWritable()
      await out.write(JSON.stringify(file))
      await out.close()
      // A reload of this tab now comes back to this project.
      if (!this.closed) markOpen(true)
      const duration = Math.max(0, ...snap.project.clips.map(clipEnd))
      try {
        localStorage.setItem(SUMMARY_KEY, JSON.stringify({ name: snap.name, savedAt: file.savedAt, files: sources.length, duration } satisfies ProjectSummary))
      } catch {
        // The summary only feeds the home page.
      }
      // Copies of files the project no longer uses are freed.
      const keep = new Set([JSON_NAME, ...sources.map((s) => s.stored).filter(Boolean)])
      if (this.copiesLeft === 0) {
        for await (const name of d.keys()) if (!keep.has(name)) await d.removeEntry(name).catch(() => {})
      }
      this.setStatus(this.copiesLeft > 0 ? { kind: 'saving', progress: this.copyProgress } : { kind: 'saved', at: file.savedAt })
    } catch (err) {
      this.setStatus({ kind: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      this.writing = false
      if (this.pending) void this.flush()
    }
  }
}
