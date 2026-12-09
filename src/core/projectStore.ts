// State of the advanced editor outside React: the project, its files, the selection, in and out marks
// and the undo history. React subscribes through useSyncExternalStore; playback never goes through here.

import { emptyProject, normalize, type Project, projectDuration, type SourceShape } from './project'
import { shapeOf, type Source } from './sources'

export interface ProjectState {
  project: Project
  sources: readonly Source[]
  /** Selected clip ids. */
  selection: ReadonlySet<number>
  /** In and out marks (I and O), in timeline time. */
  marks: { in: number | null; out: number | null }
  canUndo: boolean
  canRedo: boolean
}

const HISTORY_LIMIT = 200
const NONE: ReadonlySet<number> = new Set()

export class ProjectStore {
  private past: Project[] = []
  private future: Project[] = []
  private state: ProjectState
  private listeners = new Set<() => void>()

  constructor(project: Project = emptyProject(), sources: Source[] = []) {
    this.state = { project: normalize(project), sources, selection: NONE, marks: { in: null, out: null }, canUndo: false, canRedo: false }
  }

  getState = (): ProjectState => this.state

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  get project(): Project {
    return this.state.project
  }

  get duration(): number {
    return projectDuration(this.state.project)
  }

  /** What the timeline functions need to know about each source. */
  shapes(): Map<number, SourceShape> {
    return new Map(this.state.sources.filter((s) => !s.loading && !s.error).map((s) => [s.id, shapeOf(s)]))
  }

  source(id: number): Source | undefined {
    return this.state.sources.find((s) => s.id === id)
  }

  /** Applies an edit and records it for undo. */
  commit(project: Project, selection: ReadonlySet<number> = this.state.selection): void {
    if (project === this.state.project) return
    this.past.push(this.state.project)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future = []
    const alive = new Set(project.clips.map((c) => c.id))
    this.set({ project, selection: new Set([...selection].filter((i) => alive.has(i))) })
  }

  /** Changes the project without an undo step (live drags: the step is recorded when the drag ends). */
  preview(project: Project): void {
    this.set({ project })
  }

  /** Records the start of a live drag, so that undo goes back to before it. */
  beginGesture(): Project {
    return this.state.project
  }

  endGesture(before: Project): void {
    if (before === this.state.project) return
    this.past.push(before)
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future = []
    this.set({})
  }

  undo(): boolean {
    const prev = this.past.pop()
    if (!prev) return false
    this.future.push(this.state.project)
    this.set({ project: prev, selection: NONE })
    return true
  }

  redo(): boolean {
    const next = this.future.pop()
    if (!next) return false
    this.past.push(this.state.project)
    this.set({ project: next, selection: NONE })
    return true
  }

  select(selection: ReadonlySet<number>): void {
    if (selection === this.state.selection) return
    if (selection.size === this.state.selection.size && [...selection].every((i) => this.state.selection.has(i))) return
    this.set({ selection })
  }

  setMarks(marks: ProjectState['marks']): void {
    this.set({ marks })
  }

  addSource(source: Source): void {
    this.set({ sources: [...this.state.sources, source] })
  }

  /** Called when a source learned something new (metadata, error). */
  touchSources(): void {
    this.set({ sources: this.state.sources.slice() })
  }

  /** Puts a source in place of the one with the same id (a missing file dropped again). */
  replaceSource(source: Source): void {
    this.set({ sources: this.state.sources.map((s) => (s.id === source.id ? source : s)) })
  }

    removeSource(id: number): void {
    this.set({ sources: this.state.sources.filter((s) => s.id !== id) })
  }

  private set(patch: Partial<ProjectState>): void {
    this.state = { ...this.state, ...patch, canUndo: this.past.length > 0, canRedo: this.future.length > 0 }
    for (const l of this.listeners) l()
  }
}
