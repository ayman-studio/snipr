import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { clipLength, clipOffset, locate, makeClip, removeClip, removeRange, splitAt } from '../core/edit'
import type { MediaData } from '../core/media'
import { Player } from '../core/player'
import { EditorStore, fileKey } from '../core/store'
import { Inspector } from './advanced/Inspector'
import { MediaPanel } from './advanced/MediaPanel'
import { Shortcuts } from './advanced/Shortcuts'
import './advanced/advanced.css'
import { ExportControl } from './ExportControl'
import { timecode, timecodeFrames } from './format'
import { Timeline, type TimelineHandle } from './Timeline'
import type { Tool } from './timelineView'
import { Wordmark } from './Wordmark'

interface Props {
  file: File
  url: string
  media: MediaData
  onOpen: (file: File) => void
}

interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

/** The advanced interface is a choice that sticks: whoever turned it on finds it again next time. */
const ADVANCED_KEY = 'snipr:advanced'
function readAdvanced(): boolean {
  try {
    return localStorage.getItem(ADVANCED_KEY) === '1'
  } catch {
    return false
  }
}

export function Editor({ file, url, media, onOpen }: Props) {
  const [store] = useState(() => new EditorStore(media.info.duration, fileKey(file)))
  const [player] = useState(() => new Player(url))
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const playing = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.isPlaying,
  )
  const [toast, setToast] = useState<Toast | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [advanced, setAdvanced] = useState(readAdvanced)
  const [tool, setTool] = useState<Tool>('select')
  const [snapping, setSnapping] = useState(true)
  const [showKeys, setShowKeys] = useState(false)
  const shuttle = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.shuttleRate,
  )
  const frameRate = media.info.video?.frameRate || 30
  const previewHost = useRef<HTMLDivElement>(null)
  const timeEl = useRef<HTMLSpanElement>(null)
  const timeline = useRef<TimelineHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Mount the player, keep it in sync with the edit, restore earlier cuts on this same file.
  useEffect(() => {
    previewHost.current!.appendChild(player.element)
    player.onError = (reason) => {
      const codec = media.info.video?.codec?.toUpperCase() ?? 'this'
      setPreviewError(
        reason === 'unsupported'
          ? `This browser can’t play ${codec} video, so there is no preview. You can still cut and export. For a preview, open Snipr in Chrome, Edge or Safari.`
          : `The preview stopped: ${reason}`,
      )
    }
    let lastClips = store.getState().clips
    player.setClips(lastClips)
    const unsub = store.subscribe(() => {
      if (store.getState().clips !== lastClips) {
        lastClips = store.getState().clips
        player.setClips(lastClips)
      }
    })
    // Buttons shouldn't keep focus after a click, or Space would press them instead of playing.
    const blur = () => {
      const el = document.activeElement
      if (el instanceof HTMLButtonElement) el.blur()
    }
    window.addEventListener('pointerup', blur)
    if (store.restore()) {
      setToast({
        text: 'Your earlier cuts on this video are back.',
        action: {
          label: 'Start over',
          run: () => store.commit([makeClip(0, media.info.duration)]),
        },
      })
    }
    return () => {
      unsub()
      window.removeEventListener('pointerup', blur)
      player.destroy()
    }
  }, [store, player, media])

  // Time display, written straight to the DOM every frame.
  useEffect(() => {
    let raf = 0
    let last = ''
    const tick = () => {
      const text = advanced
        ? `${timecodeFrames(player.time, frameRate)} / ${timecodeFrames(store.duration, frameRate)}`
        : `${timecode(player.time)} / ${timecode(store.duration)}`
      if (text !== last && timeEl.current) {
        timeEl.current.textContent = text
        last = text
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [player, store, advanced, frameRate])

  const toggleAdvanced = useCallback(() => {
    setAdvanced((was) => {
      try {
        localStorage.setItem(ADVANCED_KEY, was ? '0' : '1')
      } catch {
        // Best effort: without storage the choice just doesn't stick.
      }
      return !was
    })
  }, [])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), toast.action ? 8000 : 4000)
    return () => clearTimeout(id)
  }, [toast])

  const split = useCallback(() => {
    const clips = store.getState().clips
    const next = splitAt(clips, player.time)
    store.commit(next)
  }, [store, player])

  const remove = useCallback(() => {
    const { clips, selection } = store.getState()
    if (!selection) return
    if (selection.kind === 'range') {
      store.commit(removeRange(clips, selection.a, selection.b))
      player.seek(Math.min(selection.a, selection.b))
    } else {
      const index = clips.findIndex((c) => c.id === selection.id)
      if (index < 0) return
      const at = clipOffset(clips, index)
      store.commit(removeClip(clips, selection.id))
      player.seek(at)
    }
  }, [store, player])

  /** Moves the playhead to the cut before (-1) or after (1) it. */
  const goToCut = useCallback(
    (direction: 1 | -1) => {
      const { clips } = store.getState()
      const t = player.time
      const cuts = [0]
      for (const c of clips) cuts.push(cuts[cuts.length - 1] + clipLength(c))
      const target = direction === 1 ? cuts.find((c) => c > t + 1e-3) : cuts.findLast((c) => c < t - 1e-3)
      if (target === undefined) return
      if (player.isPlaying) player.pause()
      player.seek(target)
    },
    [store, player],
  )

  /** Marks the start (I) or the end (O) of a passage at the playhead. */
  const mark = useCallback(
    (edge: 'in' | 'out') => {
      const { selection } = store.getState()
      const t = player.time
      const range = selection?.kind === 'range' ? { a: Math.min(selection.a, selection.b), b: Math.max(selection.a, selection.b) } : null
      if (edge === 'in') store.select({ kind: 'range', a: t, b: range && range.b > t ? range.b : store.duration })
      else store.select({ kind: 'range', a: range && range.a < t ? range.a : 0, b: t })
    },
    [store, player],
  )

  /** Removes what lies between the playhead and the start (Q) or the end (W) of the clip under it. */
  const trimToPlayhead = useCallback(
    (side: 'start' | 'end') => {
      const { clips } = store.getState()
      const t = player.time
      const loc = locate(clips, t)
      if (!loc) return
      const a = side === 'start' ? loc.offset : t
      const b = side === 'start' ? t : loc.offset + clipLength(loc.clip)
      if (b - a < 1e-3) return
      store.commit(removeRange(clips, a, b))
      player.seek(a)
    },
    [store, player],
  )

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable], dialog')) return
      const cmd = e.metaKey || e.ctrlKey
      const frame = 1 / frameRate
      if (cmd && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) store.redo()
        else store.undo()
        return
      }
      if (cmd && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        store.redo()
        return
      }
      if (advanced && cmd && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        split()
        return
      }
      if (cmd || e.altKey) return
      if (advanced && advancedKey(e)) {
        e.preventDefault()
        return
      }
      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault()
          player.toggle()
          break
        case 's':
        case 'S':
          e.preventDefault()
          split()
          break
        case 'Backspace':
        case 'Delete':
          e.preventDefault()
          remove()
          break
        case 'Escape':
          store.select(null)
          break
        case 'ArrowLeft':
          e.preventDefault()
          player.step(e.shiftKey ? -1 : -frame)
          break
        case 'ArrowRight':
          e.preventDefault()
          player.step(e.shiftKey ? 1 : frame)
          break
        case 'Home':
          e.preventDefault()
          player.seek(0)
          break
        case 'End':
          e.preventDefault()
          player.seek(store.duration)
          break
        case '+':
        case '=':
          timeline.current?.zoomBy(1.5)
          break
        case '-':
          timeline.current?.zoomBy(1 / 1.5)
          break
      }
    }
    /** The keys that only exist, or mean something else, in the advanced interface. True when handled. */
    const advancedKey = (e: KeyboardEvent): boolean => {
      const frame = 1 / frameRate
      switch (e.key.length === 1 ? e.key.toLowerCase() : e.key) {
        case 'v':
          setTool('select')
          return true
        case 'c':
          setTool('razor')
          return true
        case 's':
          setSnapping((on) => !on)
          return true
        case 'j':
          player.shuttle(-1)
          return true
        case 'k':
          player.pause()
          return true
        case 'l':
          player.shuttle(1)
          return true
        case 'i':
          mark('in')
          return true
        case 'o':
          mark('out')
          return true
        case 'q':
          trimToPlayhead('start')
          return true
        case 'w':
          trimToPlayhead('end')
          return true
        case 'ArrowUp':
          goToCut(-1)
          return true
        case 'ArrowDown':
          goToCut(1)
          return true
        case 'ArrowLeft':
          player.step(e.shiftKey ? -5 * frame : -frame)
          return true
        case 'ArrowRight':
          player.step(e.shiftKey ? 5 * frame : frame)
          return true
        case '\\':
          timeline.current?.zoomFit()
          return true
        case '?':
          setShowKeys(true)
          return true
      }
      return false
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, player, split, remove, frameRate, advanced, goToCut, mark, trimToPlayhead])

  const { width = 16, height = 9 } = media.info.video ?? {}
  const hasSelection = state.selection !== null
  const edited = state.clips.length !== 1 || state.clips[0].start > 0 || state.clips[0].end < media.info.duration

  const frame = 1 / frameRate

  return (
    <div className={advanced ? 'editor is-advanced' : 'editor'}>
      <header className="bar">
        <Wordmark />
        <button type="button" className="file-name" onClick={() => fileInput.current?.click()} title="Open another video" disabled={exporting}>
          {file.name}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="video/*,.mov,.mp4,.m4v,.webm,.mkv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onOpen(f)
            e.target.value = ''
          }}
        />
        <div className="bar-actions">
          <button
            type="button"
            className={advanced ? 'btn btn-mode is-on' : 'btn btn-mode'}
            onClick={toggleAdvanced}
            aria-pressed={advanced}
            title={advanced ? 'Back to the simple editor' : 'Tracks, tools and the editing keyboard'}
          >
            <PanelsIcon /> Advanced
          </button>
          <button type="button" className="btn btn-icon" onClick={() => store.undo()} disabled={!state.canUndo} title={`Undo (${mod}Z)`} aria-label="Undo">
            <UndoIcon />
          </button>
          <button type="button" className="btn btn-icon" onClick={() => store.redo()} disabled={!state.canRedo} title={`Redo (${mod}⇧Z)`} aria-label="Redo">
            <UndoIcon flip />
          </button>
          <ExportControl
            file={file}
            clips={state.clips}
            media={media}
            onBusyChange={setExporting}
            onMessage={(text) => setToast({ text })}
          />
        </div>
      </header>

      {advanced && <MediaPanel file={file} media={media} />}

      <main className="stage">
        <div className="preview" ref={previewHost} style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width / height}))` }} onClick={() => player.toggle()}>
          {previewError && <p className="preview-error">{previewError}</p>}
        </div>
      </main>

      {advanced && <Inspector file={file} media={media} clips={state.clips} selection={state.selection} />}

      {advanced ? (
        <section className="controls controls-advanced" aria-label="Playback and editing">
          <div className="tool-group" role="group" aria-label="Tools">
            <button type="button" className={tool === 'select' ? 'btn btn-icon is-on' : 'btn btn-icon'} onClick={() => setTool('select')} aria-pressed={tool === 'select'} title="Selection tool (V)" aria-label="Selection tool">
              <PointerIcon />
            </button>
            <button type="button" className={tool === 'razor' ? 'btn btn-icon is-on' : 'btn btn-icon'} onClick={() => setTool('razor')} aria-pressed={tool === 'razor'} title="Razor tool (C): click on the timeline to cut" aria-label="Razor tool">
              <RazorIcon />
            </button>
            <span className="tool-sep" />
            <button type="button" className={snapping ? 'btn btn-icon is-on' : 'btn btn-icon'} onClick={() => setSnapping((on) => !on)} aria-pressed={snapping} title="Snapping (S)" aria-label="Snapping">
              <MagnetIcon />
            </button>
            <span className="tool-sep" />
            <button type="button" className="btn btn-icon" onClick={split} title={`Cut at the playhead (${mod}K)`} aria-label="Cut at the playhead">
              <ScissorsIcon />
            </button>
            <button type="button" className="btn btn-icon btn-danger" onClick={remove} disabled={!hasSelection} title="Delete the selection (⌫)" aria-label="Delete the selection">
              <TrashIcon />
            </button>
          </div>

          <div className="transport" role="group" aria-label="Playback">
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => goToCut(-1)} title="Previous cut (↑)" aria-label="Previous cut">
              <SkipIcon />
            </button>
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => player.step(-frame)} title="One frame back (←)" aria-label="One frame back">
              <StepIcon />
            </button>
            <button type="button" className="btn btn-play" onClick={() => player.toggle()} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => player.step(frame)} title="One frame forward (→)" aria-label="One frame forward">
              <StepIcon flip />
            </button>
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => goToCut(1)} title="Next cut (↓)" aria-label="Next cut">
              <SkipIcon flip />
            </button>
            <span className="time" ref={timeEl} aria-live="off" />
            {shuttle !== 0 && shuttle !== 1 && <span className="shuttle">{shuttle < 0 ? `−${-shuttle}×` : `${shuttle}×`}</span>}
          </div>

          <div className="tool-group is-end">
            <button type="button" className="btn btn-icon btn-quiet" onClick={() => setShowKeys(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
              <KeyboardIcon />
            </button>
            <span className="tool-sep" />
            <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1 / 1.5)} aria-label="Zoom out (−)" title="Zoom out (−)">
              −
            </button>
            <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomFit()} aria-label="Show everything (\)" title="Show everything (\)">
              <FitIcon />
            </button>
            <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1.5)} aria-label="Zoom in (+)" title="Zoom in (+)">
              +
            </button>
          </div>
        </section>
      ) : (
        <section className="controls" aria-label="Playback and editing">
          <button type="button" className="btn btn-play" onClick={() => player.toggle()} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <span className="time" ref={timeEl} aria-live="off" />
          <div className="tools">
            <button type="button" className="btn" onClick={split} title="Split at the playhead (S)">
              <ScissorsIcon /> Split
            </button>
            <button type="button" className="btn btn-danger" onClick={remove} disabled={!hasSelection} title="Delete the selection (⌫)">
              <TrashIcon /> Delete
            </button>
          </div>
          <div className="zoom" role="group" aria-label="Zoom">
            <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1 / 1.5)} aria-label="Zoom out (−)">
              −
            </button>
            <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1.5)} aria-label="Zoom in (+)">
              +
            </button>
          </div>
        </section>
      )}

      <Timeline ref={timeline} store={store} player={player} media={media} advanced={advanced} tool={tool} snapping={snapping} label={file.name} />

      {!advanced && (
        <p className="hint">
          {hasSelection
            ? 'Press Delete to remove it. Esc to cancel.'
            : edited
              ? 'Drag across another passage to remove it, or export when you’re done.'
              : 'Drag across a passage on the timeline, then press Delete. Or press S to split at the playhead.'}
        </p>
      )}

      {showKeys && <Shortcuts onClose={() => setShowKeys(false)} />}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                toast.action!.run()
                setToast(null)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8Z" fill="currentColor" />
    </svg>
  )
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
      <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
    </svg>
  )
}

function ScissorsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.6 7.6 20 18M8.6 16.4 20 6" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5" />
    </svg>
  )
}

function UndoIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function PanelsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...stroke} aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M3 14.5h18M9 4v10.5" />
    </svg>
  )
}

function PointerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="m5 3.5 5.2 16 2.6-6.7 6.7-2.6Z" />
    </svg>
  )
}

function RazorIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M4 16.5 15.5 5l4 4L8 20.5H4Z" />
      <path d="m12.5 8 4 4" />
    </svg>
  )
}

function MagnetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0Z" />
      <path d="M5 8h4M15 8h4" />
    </svg>
  )
}

function SkipIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <rect x="5" y="5" width="2.4" height="14" rx="1" fill="currentColor" />
      <path d="M19 5.9v12.2a.7.7 0 0 1-1.1.6l-8.6-6.1a.7.7 0 0 1 0-1.2l8.6-6.1a.7.7 0 0 1 1.1.6Z" fill="currentColor" />
    </svg>
  )
}

function StepIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="m14 6-6 6 6 6" />
    </svg>
  )
}

function KeyboardIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...stroke} aria-hidden="true">
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8" />
    </svg>
  )
}

function FitIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M4 6v12M20 6v12M8 12h8M10.5 9.5 8 12l2.5 2.5M13.5 9.5 16 12l-2.5 2.5" />
    </svg>
  )
}
