// The advanced editor: several files, video and audio tracks, the tools and the keyboard of editing
// software, laid out like CapCut or Premiere (assets on the left, the viewer in the middle, the
// properties on the right, a large timeline below).
// It has its own project model (core/project.ts) and its own player; the simple editor is untouched.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { type Clip, clipLength, keepRange, makeClip, rateOf, totalLength } from '../../core/edit'
import type { MediaData } from '../../core/media'
import {
  addMarker,
  asSimpleCuts,
  audioTracks,
  duplicateClips,
  editPoints,
  emptyProject,
  extractRange,
  placeSource,
  projectDuration,
  removeClips,
  rippleRemove,
  reserveIds,
  rippleTrimTo,
  setTransform,
  setVolume,
  splitAt,
  STILL_LEN,
  unlink,
  clipsOn,
  clipAt,
  clipEnd,
} from '../../core/project'
import type { Transform } from '../../core/frame'
import { ProjectPlayer } from '../../core/projectPlayer'
import { ProjectStore } from '../../core/projectStore'
import { adoptSource, disposeSource, kindOfFile, missingSource, openSource, shapeOf, type Source } from '../../core/sources'
import { type LoadedProject, ProjectSaver, type SaveStatus } from '../../core/projectSave'
import { ExportControl } from '../ExportControl'
import { useHoldToDouble } from '../holdToDouble'
import { SpeedMenu } from '../SpeedMenu'
import { timecodeFrames } from '../format'
import {
  DuplicateIcon,
  FitIcon,
  FullscreenIcon,
  KeyboardIcon,
  MagnetIcon,
  MarkerIcon,
  MediaIcon,
  MusicIcon,
  PauseIcon,
  PlayIcon,
  PointerIcon,
  RazorIcon,
  RippleIcon,
  ScissorsIcon,
  SparkIcon,
  StepIcon,
  TextIcon,
  TransitionIcon,
  TrashIcon,
  TrimIcon,
  UndoIcon,
} from '../icons'
import { ModeSwitch } from '../ModeSwitch'
import { THUMB_HEIGHT_PX } from '../Timeline'
import { HomeLink } from '../HomeLink'
import { AssetsPanel } from './AssetsPanel'
import './advanced.css'
import { ProjectTimeline, type ProjectTimelineHandle } from './ProjectTimeline'
import { type DropTarget, landingRows, type PTool } from './projectTimelineView'
import { PropertiesPanel } from './PropertiesPanel'
import { RenderExport } from './RenderExport'
import { type ActionId, comboOf, keymap, withKey } from './keymap'
import { Shortcuts } from './Shortcuts'
import { TransformBox } from './TransformBox'
import { type ViewZoom, ViewZoomMenu } from './ViewZoom'
import { layoutRows, type Row } from './trackLayout'

export interface SimpleHandoff {
  file: File
  url: string
  media: MediaData
  clips: readonly Clip[]
}

interface Props {
  /** The video that was open in the simple editor, with its cuts. */
  initial?: SimpleHandoff
  /** A saved project, read back from the browser (after a reload, or "resume" on the home page). */
  restore?: LoadedProject
  /** Whether the project is saved in the browser as it changes (not for a video lent by another site). */
  autosave?: boolean
  /** More files dropped at the same time, to add to the project. */
  extra?: File[]
  /** Back to the simple editor, with one video and its cuts. */
  onSimple: (handoff: SimpleHandoff) => void
  /** Back to the home page. */
  onHome: () => void
}

interface Toast {
  text: string
}

type Tab = 'media' | 'audio' | 'text' | 'effects' | 'transitions'


function createStore(initial: SimpleHandoff | undefined, restore: LoadedProject | undefined): { store: ProjectStore; stops: Map<number, () => void> } {
  const stops = new Map<number, () => void>()
  if (restore) {
    // The files are read again from the browser's storage; their ids stay those the clips point to.
    const holder: { store?: ProjectStore } = {}
    const sources = restore.sources.map(({ saved, file }) => {
      if (!file) return missingSource(saved.id, saved.name, saved.kind, saved.duration, saved)
      const { source, stop } = openSource(file, THUMB_HEIGHT_PX, () => holder.store?.touchSources(), saved.id)
      stops.set(source.id, stop)
      return source
    })
    reserveIds(restore.project)
    holder.store = new ProjectStore(restore.project, sources)
    return { store: holder.store, stops }
  }
  if (!initial) return { store: new ProjectStore(), stops }
  const src = adoptSource(initial.file, initial.url, initial.media)
  let p = emptyProject()
  let at = 0
  for (const c of initial.clips) {
    p = placeSource(p, shapeOf(src), at, null, null, [c.start, c.end], rateOf(c)).project
    at += clipLength(c)
  }
  return { store: new ProjectStore(p, [src]), stops }
}

/** Size and frame rate of the edit: those of its first video (like Premiere's "new sequence from clip"). */
function sequenceOf(sources: readonly Source[]): { width: number; height: number; fps: number } {
  const first = sources.find((s) => !s.loading && !s.error && s.kind === 'video' && s.media.info.video)
  const v = first?.media.info.video ?? sources.find((s) => s.kind === 'image' && s.media.info.video)?.media.info.video
  if (!v) return { width: 1920, height: 1080, fps: 30 }
  return { width: v.width, height: v.height, fps: first ? Math.min(240, Math.max(1, Math.round(v.frameRate || 30))) : 30 }
}

export function AdvancedEditor({ initial, restore, autosave = true, extra, onSimple, onHome }: Props) {
  const [created] = useState(() => createStore(initial, restore))
  const { store } = created
  const initialUrl = initial?.url
  const [saver] = useState(() =>
    new ProjectSaver(
      (restore?.sources ?? []).flatMap(({ saved }) => (saved.stored ? [[saved.stored, saved.stored] as [string, string]] : [])),
      !!restore,
    ),
  )
  const saveStatus = useSyncExternalStore(saver.subscribe, saver.getStatus)
  // Fixed at mount: whether this is a saved project, and how many files a new one starts with.
  const [origin] = useState(() => ({ restored: !!restore, files: initial ? 1 : 0, playhead: restore?.playhead ?? 0 }))
  const [player] = useState(() => new ProjectPlayer(store.project, store.getState().sources))
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const playing = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.isPlaying,
  )
  const shuttle = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.shuttleRate,
  )
  const speed = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.speed,
  )
  // Re-renders the key hints when a shortcut is changed.
  useSyncExternalStore(keymap.subscribe, keymap.snapshot)
  const [tool, setTool] = useState<PTool>('select')
  const [snapping, setSnapping] = useState(true)
  const [ripple, setRipple] = useState(true)
  const [tab, setTab] = useState<Tab>('media')
  const [zoom, setZoom] = useState(0.5)
  const [showKeys, setShowKeys] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [exporting, setExporting] = useState(false)
  const [name, setName] = useState(() => restore?.name ?? (initial?.file.name.replace(/\.[^.]+$/, '') || 'untitled'))
  const [timelineH, setTimelineH] = useState(() => Math.round(Math.max(260, Math.min(420, window.innerHeight * 0.4))))
  const [view, setView] = useState<ViewZoom>('fit')
  const [fitScale, setFitScale] = useState(1)
  const previewHost = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const zoomAnchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)
  const frameEl = useRef<HTMLDivElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const timeEl = useRef<HTMLSpanElement>(null)
  const timeline = useRef<ProjectTimelineHandle>(null)
  const stops = useRef(created.stops)
  const queue = useRef<Source[]>([])
  const handedBack = useRef<number | null>(null)
  const volumeBefore = useRef<ReturnType<ProjectStore['beginGesture']> | null>(null)
  const fitBefore = useRef<ReturnType<ProjectStore['beginGesture']> | null>(null)

  const seq = sequenceOf(state.sources)
  const { fps } = seq
  const frame = 1 / fps

  const say = useCallback((text: string) => setToast({ text }), [])

  // ---- files --------------------------------------------------------------------------------------

  /** Places the files dropped on an empty timeline one after the other, in the order they came. */
  const flushQueue = useCallback(() => {
    while (queue.current.length && !queue.current[0].loading) {
      const s = queue.current.shift()!
      if (s.error) continue
      const p = store.project
      const r = placeSource(p, shapeOf(s), projectDuration(p), null, firstFreeAudio(p, projectDuration(p), s))
      store.commit(r.project)
    }
  }, [store])

  const importFiles = useCallback(
    (files: File[]) => {
      const ok = files.filter((f) => kindOfFile(f))
      const refused = files.length - ok.length
      if (refused) say(refused === 1 ? `Snipr can’t open “${files.find((f) => !kindOfFile(f))!.name}”.` : `${refused} files were skipped: not a video, a sound or an image.`)
      const place = store.project.clips.length === 0
      for (const f of ok) {
        // The same file as one a saved project lost: it takes its place, and its clips come back.
        const lost = store.getState().sources.find((s) => s.missing && s.file.name === f.name && s.missing.size === f.size)
        if (lost) {
          const { source, stop } = openSource(f, THUMB_HEIGHT_PX, () => store.touchSources(), lost.id)
          stops.current.set(source.id, stop)
          store.replaceSource(source)
          continue
        }
        const { source, stop } = openSource(f, THUMB_HEIGHT_PX, () => {
          store.touchSources()
          flushQueue()
        })
        stops.current.set(source.id, stop)
        store.addSource(source)
        if (place) queue.current.push(source)
      }
    },
    [store, flushQueue, say],
  )

  const placeAt = useCallback(
    (s: Source, at: number, row: Row | null) => {
      const shape = shapeOf(s)
      const p = store.project
      const len = shape.still ? STILL_LEN : shape.duration
      const landing = landingRows(p, layoutRows(p), shape.hasVideo, shape.hasAudio, row, at, len)
      const r = placeSource(p, shape, at, shape.hasVideo ? landing[0] : null, shape.hasAudio ? landing[shape.hasVideo ? 1 : 0] : null)
      store.commit(r.project, new Set(r.added))
    },
    [store],
  )

  const onDrop = useCallback(
    (t: DropTarget) => {
      const s = store.source(t.source)
      if (s) placeAt(s, t.at, t.row)
    },
    [store, placeAt],
  )

  const removeSource = useCallback(
    (s: Source) => {
      stops.current.get(s.id)?.()
      stops.current.delete(s.id)
      store.removeSource(s.id)
      if (s.url !== initialUrl) setTimeout(() => disposeSource(s), 1000)
    },
    [store, initialUrl],
  )

  // ---- player -------------------------------------------------------------------------------------

  useEffect(() => {
    previewHost.current!.appendChild(player.element)
    player.onError = (file) => say(`This browser can’t play “${file}”, so it stays black in the preview. It can still be exported.`)
    let last = store.getState()
    player.setProject(last.project, last.sources)
    const unsub = store.subscribe(() => {
      const s = store.getState()
      if (s.project !== last.project || s.sources !== last.sources) player.setProject(s.project, s.sources)
      last = s
    })
    const blur = () => {
      const el = document.activeElement
      if (el instanceof HTMLButtonElement) el.blur()
    }
    window.addEventListener('pointerup', blur)
    return () => {
      unsub()
      window.removeEventListener('pointerup', blur)
      player.destroy()
    }
  }, [store, player, say])

  useEffect(() => player.setFrame(seq.width, seq.height), [player, seq.width, seq.height])

  // ---- saving -------------------------------------------------------------------------------------

  // The project is saved in the browser as it changes: a reload, or a closed tab, loses nothing.
  // A new project replaces the saved one only once it has been edited (or has more files).
  const nameRef = useRef(name)
  useEffect(() => {
    if (!autosave) return
    const snap = () => {
      const s = store.getState()
      saver.save({ name: nameRef.current, playhead: player.time, project: s.project, sources: s.sources }, origin.restored || s.canUndo || s.sources.length > origin.files)
    }
    saver.open()
    let last = store.getState()
    const unsub = store.subscribe(() => {
      const s = store.getState()
      if (s.project !== last.project || s.sources !== last.sources) snap()
      last = s
    })
    // The playhead and anything pending are written when the page is hidden or left.
    const hide = () => {
      if (document.visibilityState === 'hidden') {
        snap()
        saver.flushNow()
      }
    }
    const pause = player.subscribe(() => {
      if (!player.isPlaying) snap()
    })
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', hide)
    saver.onProblemSay(say)
    return () => {
      unsub()
      pause()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', hide)
      snap()
      // Left on purpose (home page, simple editor): a reload no longer comes back here.
      saver.close()
    }
  }, [autosave, store, player, saver, say, origin])

  useEffect(() => {
    nameRef.current = name
    if (!autosave) return
    const s = store.getState()
    saver.save({ name, playhead: player.time, project: s.project, sources: s.sources }, origin.restored || s.canUndo)
  }, [name, autosave, store, saver, player, origin])

  // Back where it was.
  useEffect(() => {
    if (origin.playhead) player.seek(origin.playhead)
  }, [origin, player])

  // The zoom "Fit" gives, shown on the zoom menu: the frame's width on screen against the edit's.
  useEffect(() => {
    if (view !== 'fit') return
    const el = frameEl.current
    if (!el) return
    const ro = new ResizeObserver(() => setFitScale(el.getBoundingClientRect().width / seq.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [view, seq.width])

  // A zoom from the menu shows the middle of the picture; Alt + wheel keeps the point under the pointer.
  useLayoutEffect(() => {
    const el = stage.current
    const fr = frameEl.current
    if (!el || !fr || view === 'fit') return
    const a = zoomAnchor.current
    zoomAnchor.current = null
    if (!a) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
      return
    }
    const r = fr.getBoundingClientRect()
    el.scrollLeft += r.left + a.fx * r.width - a.x
    el.scrollTop += r.top + a.fy * r.height - a.y
  }, [view])

  // Alt + wheel over the preview zooms it around the pointer, from "Fit" up to 800%.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.altKey) return
      e.preventDefault()
      const fr = frameEl.current
      if (!fr) return
      const r = fr.getBoundingClientRect()
      const now = r.width / seq.width
      const fit = view === 'fit' ? now : fitScale
      const next = now * Math.exp(-e.deltaY * 0.004)
      zoomAnchor.current = { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, x: e.clientX, y: e.clientY }
      if (next <= fit * 1.01) setView('fit')
      else setView(Math.min(8, next))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [view, fitScale, seq.width])

  // Files dropped together with the first one; and cleanup of the files this editor opened.
  useEffect(() => {
    if (extra?.length) importFiles(extra)
    const opened = stops.current
    return () => {
      for (const stop of opened.values()) stop()
      for (const s of store.getState().sources) {
        if (s.url !== initialUrl && s.id !== handedBack.current) disposeSource(s)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount.
  }, [])

  // Time display, straight to the DOM every frame.
  useEffect(() => {
    let raf = 0
    let last = ''
    const tick = () => {
      const text = `${timecodeFrames(player.time, fps)}|${timecodeFrames(store.duration, fps)}`
      if (text !== last && timeEl.current) {
        last = text
        const [a, b] = text.split('|')
        timeEl.current.innerHTML = `<b>${a}</b> / ${b}`
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [player, store, fps])

  // Files can be dropped anywhere on the window: they join the assets.
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        document.body.classList.add('is-dragging')
      }
    }
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) document.body.classList.remove('is-dragging')
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      document.body.classList.remove('is-dragging')
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) importFiles(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [importFiles])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(id)
  }, [toast])

  // ---- edits --------------------------------------------------------------------------------------

  /** Cuts the selected clips under the playhead, or every clip under it when none is selected there. */
  const split = useCallback(() => {
    const { project, selection } = store.getState()
    const t = player.time
    const selectedHere = [...selection].some((id) => {
      const c = project.clips.find((x) => x.id === id)
      return c && clipAt(project, c.track, t)?.id === id
    })
    store.commit(splitAt(project, t, selectedHere ? selection : new Set()))
  }, [store, player])

  const remove = useCallback(
    (invert = false) => {
      const { project, selection, marks } = store.getState()
      const closeGap = ripple !== invert
      if (selection.size) {
        store.commit(closeGap ? rippleRemove(project, selection) : removeClips(project, selection), new Set())
        return
      }
      if (marks.in !== null || marks.out !== null) {
        const a = marks.in ?? 0
        const b = marks.out ?? projectDuration(project)
        store.commit(extractRange(project, a, b))
        store.setMarks({ in: null, out: null })
        player.seek(a)
      }
    },
    [store, player, ripple],
  )

  const trim = useCallback(
    (side: 'start' | 'end') => {
      const { project, selection } = store.getState()
      const t = player.time
      const next = rippleTrimTo(project, t, side, selection)
      if (next === project) return
      store.commit(next)
      if (side === 'start') {
        const before = project.clips.filter((c) => (selection.size ? selection.has(c.id) : true) && c.at < t && clipEnd(c) > t)
        player.seek(Math.min(...before.map((c) => c.at), t))
      }
    },
    [store, player],
  )

  const duplicate = useCallback(() => {
    const { project, selection } = store.getState()
    if (!selection.size) return
    const r = duplicateClips(project, selection)
    store.commit(r.project, new Set(r.added))
  }, [store])

  const marker = useCallback(() => store.commit(addMarker(store.project, player.time)), [store, player])

  const goToEdit = useCallback(
    (dir: 1 | -1) => {
      const pts = editPoints(store.project)
      const t = player.time
      const target = dir === 1 ? pts.find((x) => x > t + 1e-3) : pts.findLast((x) => x < t - 1e-3)
      if (target === undefined) return
      if (player.isPlaying) player.pause()
      player.seek(target)
    },
    [store, player],
  )

  const mark = useCallback(
    (edge: 'in' | 'out') => {
      const { marks } = store.getState()
      const t = player.time
      if (edge === 'in') store.setMarks({ in: t, out: marks.out !== null && marks.out > t ? marks.out : null })
      else store.setMarks({ in: marks.in !== null && marks.in < t ? marks.in : null, out: t })
    },
    [store, player],
  )

  const onVolume = useCallback(
    (ids: ReadonlySet<number>, volume: number, final: boolean) => {
      if (!volumeBefore.current) volumeBefore.current = store.beginGesture()
      store.preview(setVolume(volumeBefore.current, ids, volume))
      if (final) {
        store.endGesture(volumeBefore.current)
        volumeBefore.current = null
      }
    },
    [store],
  )

  const onTransform = useCallback(
    (id: number, fit: Transform, final: boolean) => {
      if (!fitBefore.current) fitBefore.current = store.beginGesture()
      store.preview(setTransform(fitBefore.current, new Set([id]), fit))
      if (final) {
        store.endGesture(fitBefore.current)
        fitBefore.current = null
      }
    },
    [store],
  )

  /** When the edit is cuts of one video (picture and sound together), it can go back to the simple editor and export without re-encoding. */
  const simpleCuts = (() => {
    const cuts = asSimpleCuts(state.project)
    const src = cuts ? state.sources.find((s) => s.id === cuts.source) : undefined
    if (!cuts || !src || src.kind !== 'video' || src.error) return null
    const hasSound = state.project.clips.some((c) => audioTracks(state.project).some((t) => t.id === c.track))
    if (shapeOf(src).hasAudio !== hasSound) return null
    return { src, clips: cuts.ranges.map(([a, b], i) => makeClip(a, b, cuts.speeds[i])) }
  })()

  const toSimple = () => {
    if (state.project.clips.length === 0) {
      if (initial) onSimple({ ...initial, clips: [makeClip(0, initial.media.info.duration)] })
      else onHome()
      return
    }
    if (!simpleCuts) {
      say('The simple editor handles one video on one track. Remove the other files from the timeline to go back.')
      return
    }
    player.pause()
    handedBack.current = simpleCuts.src.id
    onSimple({ file: simpleCuts.src.file, url: simpleCuts.src.url, media: simpleCuts.src.media, clips: simpleCuts.clips })
  }

  // Hold the right half of the preview: 2x while held.
  useHoldToDouble(frameEl, player)

  // In to out, when a mark is set: it can be exported alone.
  const inOut = (() => {
    const { marks } = state
    if (marks.in === null && marks.out === null) return null
    const a = marks.in ?? 0
    const b = Math.min(marks.out ?? projectDuration(state.project), projectDuration(state.project))
    return b - a > 0.05 ? { a, b } : null
  })()
  const simplePart = simpleCuts && inOut ? keepRange(simpleCuts.clips, inOut.a, inOut.b) : null

  // ---- keyboard -----------------------------------------------------------------------------------

  useEffect(() => {
    const run: Record<ActionId, () => void> = {
      play: () => player.toggle(),
      shuttleBack: () => player.shuttle(-1),
      stop: () => player.pause(),
      shuttleForward: () => player.shuttle(1),
      double: () => player.toggleDouble(),
      frameBack: () => player.step(-frame),
      frameForward: () => player.step(frame),
      framesBack: () => player.step(-5 * frame),
      framesForward: () => player.step(5 * frame),
      prevEdit: () => goToEdit(-1),
      nextEdit: () => goToEdit(1),
      start: () => player.seek(0),
      end: () => player.seek(store.duration),
      selectTool: () => setTool('select'),
      razorTool: () => setTool('razor'),
      split,
      markIn: () => mark('in'),
      markOut: () => mark('out'),
      trimStart: () => trim('start'),
      trimEnd: () => trim('end'),
      delete: () => remove(),
      deleteOther: () => remove(true),
      duplicate,
      selectAll: () => store.select(new Set(store.project.clips.map((c) => c.id))),
      clear: () => {
        if (store.getState().selection.size) store.select(new Set())
        else store.setMarks({ in: null, out: null })
      },
      undo: () => store.undo(),
      redo: () => store.redo(),
      marker,
      snapping: () => setSnapping((on) => !on),
      zoomIn: () => timeline.current?.zoomBy(1.5),
      zoomOut: () => timeline.current?.zoomBy(1 / 1.5),
      zoomFit: () => timeline.current?.zoomFit(),
      help: () => setShowKeys(true),
    }
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input:not([type="range"]), textarea, [contenteditable], dialog')) return
      const combo = comboOf(e)
      const action = combo ? keymap.actionOf(combo) : undefined
      if (!action) return
      e.preventDefault()
      run[action]()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, player, split, duplicate, mark, trim, marker, goToEdit, remove, frame])

  // ---- layout -------------------------------------------------------------------------------------

  const startResize = (e: React.PointerEvent) => {
    const startY = e.clientY
    const startH = timelineH
    const move = (ev: PointerEvent) => setTimelineH(Math.round(Math.max(180, Math.min(window.innerHeight - 260, startH - (ev.clientY - startY)))))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const used = new Set(state.project.clips.map((c) => c.source))
  const hasSelection = state.selection.size > 0
  const ratio = seq.width / seq.height

  return (
    <div className="ed" style={{ '--ed-tl': `${timelineH}px` } as React.CSSProperties}>
      <header className="ed-bar">
        <HomeLink
          warning={
            autosave
              ? 'This edit stays saved in this browser, files included: pick it up again from the home page.'
              : 'This edit isn’t saved: its files and its timeline will be lost.'
          }
          onLeave={onHome}
          disabled={exporting}
        />
        <input className="ed-name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Project name" spellCheck={false} />
        {autosave && <SaveBadge status={saveStatus} />}
        <ModeSwitch mode="advanced" onChange={toSimple} disabled={exporting} />
        <div className="bar-actions">
          <button type="button" className="btn btn-icon" onClick={() => store.undo()} disabled={!state.canUndo} data-tip={withKey('undo', 'undo')} aria-label="Undo">
            <UndoIcon />
          </button>
          <button type="button" className="btn btn-icon" onClick={() => store.redo()} disabled={!state.canRedo} data-tip={withKey('redo', 'redo')} aria-label="Redo">
            <UndoIcon flip />
          </button>
          <button type="button" className="btn btn-icon ed-keys" onClick={() => setShowKeys(true)} data-tip={withKey('keyboard shortcuts', 'help')} aria-label="Keyboard shortcuts">
            <KeyboardIcon />
          </button>
          {simpleCuts ? (
            <ExportControl
              file={simpleCuts.src.file}
              clips={simpleCuts.clips}
              media={simpleCuts.src.media}
              part={simplePart?.length ? { clips: simplePart, length: totalLength(simplePart) } : null}
              partName="in to out"
              onBusyChange={setExporting}
              onMessage={say}
            />
          ) : (
            <RenderExport project={state.project} sources={state.sources} name={`${name}.mp4`} size={seq} fps={fps} range={inOut} onBusyChange={setExporting} onMessage={say} />
          )}
        </div>
      </header>

      <div className="ed-top">
        <nav className="ed-rail" aria-label="Panels">
          <RailButton tab="media" current={tab} onPick={setTab} label="Media" icon={<MediaIcon />} />
          <RailButton tab="audio" current={tab} onPick={setTab} label="Audio" icon={<MusicIcon />} />
          <RailButton tab="text" current={tab} onPick={setTab} label="Text" icon={<TextIcon />} soon />
          <RailButton tab="effects" current={tab} onPick={setTab} label="Effects" icon={<SparkIcon />} soon />
          <RailButton tab="transitions" current={tab} onPick={setTab} label="Transitions" icon={<TransitionIcon />} soon />
        </nav>

        <AssetsPanel sources={state.sources} used={used} filter={tab === 'audio' ? 'audio' : 'all'} onImport={importFiles} onAdd={(s) => placeAt(s, player.time, null)} onRemove={removeSource} />

        <section className="ed-panel ed-viewer" aria-label="Viewer" ref={screen}>
          <div className={view === 'fit' ? 'ed-stage' : 'ed-stage is-zoomed'} ref={stage}>
            <div className="ed-frame" ref={frameEl} style={{ aspectRatio: `${seq.width} / ${seq.height}`, width: view === 'fit' ? `min(100cqw, calc(100cqh * ${ratio}))` : `${Math.round(seq.width * view)}px` }}>
              <div className="ed-screen" ref={previewHost} />
              <TransformBox store={store} player={player} size={seq} />
            </div>
          </div>
          <div className="ed-transport">
            <span className="ed-time" ref={timeEl} aria-live="off" />
            <div className="ed-transport-mid">
              <button type="button" className="btn btn-icon btn-quiet" onClick={() => player.step(-frame)} data-tip={withKey('one frame back', 'frameBack')} aria-label="One frame back">
                <StepIcon />
              </button>
              <button type="button" className="btn btn-play" onClick={() => player.toggle()} aria-label={playing ? 'Pause' : 'Play'} data-tip={withKey(playing ? 'pause' : 'play', 'play')}>
                {playing ? <PauseIcon /> : <PlayIcon />}
              </button>
              <button type="button" className="btn btn-icon btn-quiet" onClick={() => player.step(frame)} data-tip={withKey('one frame forward', 'frameForward')} aria-label="One frame forward">
                <StepIcon flip />
              </button>
              {shuttle !== 0 && shuttle !== 1 && <span className="shuttle">{shuttle < 0 ? `−${-shuttle * speed}×` : `${shuttle * speed}×`}</span>}
            </div>
            <div className="ed-transport-end">
              <SpeedMenu value={speed} boost={shuttle > 1 ? shuttle : 1} onChange={(v) => player.setSpeed(v)} className="btn btn-quiet" />
              <ViewZoomMenu value={view} fitScale={fitScale} onChange={setView} />
              <button
                type="button"
                className="btn btn-icon btn-quiet"
                onClick={() => (document.fullscreenElement ? document.exitFullscreen() : screen.current?.requestFullscreen())}
                data-tip="full screen"
                aria-label="Full screen"
              >
                <FullscreenIcon />
              </button>
            </div>
          </div>
        </section>

        <PropertiesPanel
          project={state.project}
          sources={state.sources}
          selection={state.selection}
          fps={fps}
          size={seq}
          onVolume={onVolume}
          onTransform={onTransform}
          onUnlink={(ids) => store.commit(unlink(store.project, ids))}
          onDelete={() => remove()}
        />
      </div>

      <div className="ed-split" onPointerDown={startResize} role="separator" aria-orientation="horizontal" aria-label="Resize the timeline" />

      <section className="ed-panel ed-timeline" aria-label="Timeline">
        <div className="ed-tools">
          <div className="ed-tool-group" role="group" aria-label="Tools">
            <ToolButton on={tool === 'select'} onClick={() => setTool('select')} label="selection" action="selectTool">
              <PointerIcon />
            </ToolButton>
            <ToolButton on={tool === 'razor'} onClick={() => setTool('razor')} label="razor: click a clip to cut it, ⇧ for every track" action="razorTool">
              <RazorIcon />
            </ToolButton>
            <span className="tool-sep" />
            <ToolButton onClick={split} label="split at the playhead" action="split">
              <ScissorsIcon />
            </ToolButton>
            <ToolButton onClick={() => trim('start')} label="trim the start up to the playhead" action="trimStart">
              <TrimIcon />
            </ToolButton>
            <ToolButton onClick={() => trim('end')} label="trim the end from the playhead" action="trimEnd">
              <TrimIcon end />
            </ToolButton>
            <ToolButton onClick={duplicate} disabled={!hasSelection} label="duplicate" action="duplicate">
              <DuplicateIcon />
            </ToolButton>
            <ToolButton onClick={() => remove()} disabled={!hasSelection && state.marks.in === null && state.marks.out === null} label="delete" action="delete" danger>
              <TrashIcon />
            </ToolButton>
            <span className="tool-sep" />
            <ToolButton onClick={marker} label="marker" action="marker">
              <MarkerIcon />
            </ToolButton>
          </div>
          <div className="ed-tool-group is-end" role="group" aria-label="Timeline options">
            <ToolButton on={snapping} onClick={() => setSnapping((on) => !on)} label="snapping" action="snapping">
              <MagnetIcon />
            </ToolButton>
            <ToolButton on={ripple} onClick={() => setRipple((on) => !on)} label="close the gap when deleting">
              <RippleIcon />
            </ToolButton>
            <span className="tool-sep" />
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => timeline.current?.zoomBy(1 / 1.5)} aria-label="Zoom out" data-tip={withKey('zoom out', 'zoomOut')}>
              −
            </button>
            <input
              className="ed-zoom"
              type="range"
              min={0}
              max={1000}
              value={Math.round(zoom * 1000)}
              onChange={(e) => timeline.current?.setZoomLevel(Number(e.target.value) / 1000)}
              aria-label="Zoom"
            />
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => timeline.current?.zoomBy(1.5)} aria-label="Zoom in" data-tip={withKey('zoom in', 'zoomIn')}>
              +
            </button>
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => timeline.current?.zoomFit()} aria-label="Show everything" data-tip={withKey('show everything', 'zoomFit')}>
              <FitIcon />
            </button>
          </div>
        </div>
        <ProjectTimeline ref={timeline} store={store} player={player} tool={tool} snapping={snapping} fps={fps} onZoom={setZoom} onDrop={onDrop} />
      </section>

      {showKeys && <Shortcuts onClose={() => setShowKeys(false)} />}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  )
}

/** Whether the project is safe in the browser: a quiet word next to its name. */
function SaveBadge({ status }: { status: SaveStatus }) {
  if (status.kind === 'idle') return null
  const label =
    status.kind === 'saving'
      ? status.progress === null
        ? 'saving…'
        : `saving files ${Math.round(status.progress * 100)}%`
      : status.kind === 'saved'
        ? 'saved'
        : 'not saved'
  const tip =
    status.kind === 'error'
      ? `the edit couldn’t be saved in this browser: ${status.message}`
      : 'saved in this browser as you edit, files included · nothing is sent anywhere'
  return (
    <span className={`ed-saved is-${status.kind}`} data-tip={tip} role="status">
      <span className="ed-saved-dot" aria-hidden="true" />
      {label}
    </span>
  )
}

/** The first audio track with room for a whole source at `at` (when it has sound). */
function firstFreeAudio(p: ReturnType<ProjectStore['beginGesture']>, at: number, s: Source): number | null {
  const shape = shapeOf(s)
  if (!shape.hasAudio) return null
  const len = shape.still ? STILL_LEN : shape.duration
  const free = audioTracks(p).find((t) => !t.locked && !clipsOn(p, t.id).some((c) => c.at < at + len - 1e-6 && clipEnd(c) > at + 1e-6))
  return (free ?? audioTracks(p).at(-1)!).id
}

function RailButton({ tab, current, onPick, label, icon, soon = false }: { tab: Tab; current: Tab; onPick: (t: Tab) => void; label: string; icon: React.ReactNode; soon?: boolean }) {
  return (
    <button
      type="button"
      className={current === tab ? 'ed-rail-btn is-on' : 'ed-rail-btn'}
      onClick={() => !soon && onPick(tab)}
      aria-pressed={current === tab}
      aria-disabled={soon}
      data-tip={soon ? `${label.toLowerCase()} · coming soon` : label.toLowerCase()}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}

function ToolButton({ on, onClick, label, action, disabled, danger, children }: { on?: boolean; onClick: () => void; label: string; action?: ActionId; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  const cls = ['btn', 'btn-icon', on ? 'is-on' : 'btn-quiet', danger ? 'btn-danger' : ''].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-pressed={on} data-tip={action ? withKey(label, action) : label} aria-label={label}>
      {children}
    </button>
  )
}
