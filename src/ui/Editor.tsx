import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { clipOffset, makeClip, removeClip, removeRange, splitAt } from '../core/edit'
import type { MediaData } from '../core/media'
import { Player } from '../core/player'
import { EditorStore, fileKey } from '../core/store'
import { ExportControl } from './ExportControl'
import { timecode } from './format'
import { Timeline, type TimelineHandle } from './Timeline'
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
      const text = `${timecode(player.time)} / ${timecode(store.duration)}`
      if (text !== last && timeEl.current) {
        timeEl.current.textContent = text
        last = text
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [player, store])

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

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable]')) return
      const cmd = e.metaKey || e.ctrlKey
      const frame = 1 / (media.info.video?.frameRate || 30)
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
      if (cmd || e.altKey) return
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
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, player, split, remove, media])

  const { width = 16, height = 9 } = media.info.video ?? {}
  const hasSelection = state.selection !== null
  const edited = state.clips.length !== 1 || state.clips[0].start > 0 || state.clips[0].end < media.info.duration

  return (
    <div className="editor">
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

      <main className="stage">
        <div className="preview" ref={previewHost} style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width / height}))` }} onClick={() => player.toggle()}>
          {previewError && <p className="preview-error">{previewError}</p>}
        </div>
      </main>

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

      <Timeline ref={timeline} store={store} player={player} media={media} />

      <p className="hint">
        {hasSelection
          ? 'Press Delete to remove it. Esc to cancel.'
          : edited
            ? 'Drag across another passage to remove it, or export when you’re done.'
            : 'Drag across a passage on the timeline, then press Delete. Or press S to split at the playhead.'}
      </p>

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
