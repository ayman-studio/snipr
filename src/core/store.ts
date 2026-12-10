// Editor state outside React: clips, selection, undo history, local autosave.
// React subscribes through useSyncExternalStore and only re-renders when the edit changes,
// never during playback (the playhead is drawn straight to the DOM).

import { type Clip, makeClip, totalLength } from './edit'

export type Selection =
  | { kind: 'clip'; id: number }
  | { kind: 'range'; a: number; b: number }
  | null

export interface EditorState {
  clips: readonly Clip[]
  selection: Selection
  canUndo: boolean
  canRedo: boolean
}

type Listener = () => void

const HISTORY_LIMIT = 200

export class EditorStore {
  private past: (readonly Clip[])[] = []
  private future: (readonly Clip[])[] = []
  private state: EditorState
  private listeners = new Set<Listener>()
  readonly sourceDuration: number
  private readonly saveKey: string

  constructor(sourceDuration: number, fileKey: string) {
    this.sourceDuration = sourceDuration
    this.saveKey = `snipr:edit:${fileKey}`
    this.state = { clips: [makeClip(0, sourceDuration)], selection: null, canUndo: false, canRedo: false }
  }

  /** Restores the cuts saved for this same file, if any. Returns true when something was restored. */
  restore(): boolean {
    try {
      const raw = localStorage.getItem(this.saveKey)
      if (!raw) return false
      const saved = JSON.parse(raw) as { clips: [number, number, number?][] }
      const clips = saved.clips
        .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && s >= 0 && e <= this.sourceDuration + 0.01 && e > s)
        // A third number was a clip speed, from when speed was part of the edit: it plays at 1x now.
        .map(([s, e]) => makeClip(s, Math.min(e, this.sourceDuration)))
      if (clips.length === 0) return false
      const untouched = clips.length === 1 && clips[0].start === 0 && Math.abs(clips[0].end - this.sourceDuration) < 0.01
      if (untouched) return false
      this.set({ clips, selection: null })
      return true
    } catch {
      return false
    }
  }

  forget(): void {
    try {
      localStorage.removeItem(this.saveKey)
    } catch {
      // Storage can be unavailable (private mode): autosave is best effort.
    }
  }

  getState = (): EditorState => this.state

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Applies an edit and records it for undo. */
  commit(clips: readonly Clip[], selection: Selection = null): void {
    if (clips === this.state.clips) return
    this.past.push(this.state.clips)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future = []
    this.set({ clips, selection })
    this.save()
  }

  undo(): boolean {
    const prev = this.past.pop()
    if (!prev) return false
    this.future.push(this.state.clips)
    this.set({ clips: prev, selection: null })
    this.save()
    return true
  }

  redo(): boolean {
    const next = this.future.pop()
    if (!next) return false
    this.past.push(this.state.clips)
    this.set({ clips: next, selection: null })
    this.save()
    return true
  }

  select(selection: Selection): void {
    if (selection === this.state.selection) return
    this.set({ selection })
  }

  get duration(): number {
    return totalLength(this.state.clips)
  }

  private set(patch: Partial<EditorState>): void {
    this.state = {
      ...this.state,
      ...patch,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    }
    for (const l of this.listeners) l()
  }

  private save(): void {
    try {
      // The speed only when there is one: older saves read the same.
      const clips = this.state.clips.map((c) => (c.speed ? [c.start, c.end, c.speed] : [c.start, c.end]))
      localStorage.setItem(this.saveKey, JSON.stringify({ clips, savedAt: Date.now() }))
    } catch {
      // Best effort, see forget().
    }
  }
}

export function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`
}
