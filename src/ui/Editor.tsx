import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { canUsePro, openAccount, proComingSoon } from '../core/account'
import { type Clip, clipLength, clipOffset, keepRange, locate, makeClip, rateOf, removeClip, removeRange, setSpeed, splitAt, totalLength } from '../core/edit'
import type { MediaData } from '../core/media'
import { Player } from '../core/player'
import { EditorStore, fileKey, type Selection } from '../core/store'
import './advanced/advanced.css'
import { ExportControl } from './ExportControl'
import { timecode } from './format'
import { findSilences, removedLength, removeSourceRanges } from '../core/silence'
import { CaptionsIcon, FastIcon, PauseIcon, PlayIcon, ScissorsIcon, SilenceIcon, TrashIcon, UndoIcon } from './icons'
import { ModeSwitch } from './ModeSwitch'
import { SpeedMenu } from './SpeedMenu'
import { Timeline, type TimelineHandle } from './Timeline'
import { HomeLink } from './HomeLink'
import { useHoldToDouble } from './holdToDouble'
import { type Captions, loadCaptions, placeCaptions, saveCaptions } from '../core/captions'
import { captionFonts } from './subtitles/fonts'
import { SubtitleLayer, SubtitlesPanel } from './subtitles/Subtitles'

interface Props {
  file: File
  url: string
  media: MediaData
  onOpen: (file: File) => void
  /** Back to the home page. */
  onHome: () => void
  /** Cuts coming back from the advanced editor. */
  initialClips?: readonly Clip[]
  /** Opens the advanced editor with the current cuts. */
  onAdvanced: (clips: readonly Clip[]) => void
}

interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

export function Editor({ file, url, media, onOpen, onHome, initialClips, onAdvanced }: Props) {
  const [store] = useState(() => new EditorStore(media.info.duration, fileKey(file)))
  const [player] = useState(() => new Player(url))
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const playing = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.isPlaying,
  )
  const rate = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.shuttleRate,
  )
  const [toast, setToast] = useState<Toast | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const frameRate = media.info.video?.frameRate || 30
  const previewHost = useRef<HTMLDivElement>(null)
  const timeEl = useRef<HTMLSpanElement>(null)
  const timeline = useRef<TimelineHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const key = fileKey(file)
  const [captions, setCaptionsState] = useState<Captions | null>(() => loadCaptions(key))
  const [subsOpen, setSubsOpen] = useState(false)
  const setCaptions = useCallback(
    (c: Captions | null) => {
      setCaptionsState(c)
      saveCaptions(key, c)
    },
    [key],
  )
  const placed = useMemo(() => (captions ? placeCaptions(captions.captions, state.clips) : []), [captions, state.clips])
  const burned = captions?.on && placed.length && canUsePro() ? { placed, style: captions.style, fonts: captionFonts() } : null

  // The selected clip or passage, for "export the selection only".
  const part = useMemo(() => {
    const { clips, selection } = state
    if (!selection) return null
    let a: number
    let b: number
    if (selection.kind === 'range') {
      a = Math.min(selection.a, selection.b)
      b = Math.max(selection.a, selection.b)
    } else {
      const i = clips.findIndex((c) => c.id === selection.id)
      if (i < 0) return null
      a = clipOffset(clips, i)
      b = a + clipLength(clips[i])
    }
    const kept = keepRange(clips, a, b)
    if (!kept.length) return null
    const partPlaced = captions?.on && canUsePro() ? placeCaptions(captions.captions, kept) : []
    return {
      clips: kept,
      length: totalLength(kept),
      captions: partPlaced.length && captions ? { placed: partPlaced, style: captions.style, fonts: captionFonts() } : null,
    }
  }, [state, captions])

  // Hold the right half of the preview: 2x while held.
  useHoldToDouble(previewHost, player)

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
    if (initialClips?.length) store.commit(initialClips)
    else if (store.restore()) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialClips is only read once, on mount.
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

  // Speed of the selected clip or passage, or of the whole video when nothing is selected.
  const changeSpeed = useCallback(
    (speed: number) => {
      const { clips, selection } = store.getState()
      let a = 0
      let b = totalLength(clips)
      if (selection?.kind === 'range') {
        a = Math.min(selection.a, selection.b)
        b = Math.max(selection.a, selection.b)
      } else if (selection?.kind === 'clip') {
        const i = clips.findIndex((c) => c.id === selection.id)
        if (i < 0) return
        a = clipOffset(clips, i)
        b = a + clipLength(clips[i])
      }
      const here = locate(clips, player.time)
      const res = setSpeed(clips, a, b, speed)
      if (res.clips === clips) return
      // The selection follows what changed, now longer or shorter.
      let sel: Selection = null
      const first = res.clips.findIndex((c) => c.id === res.changed[0])
      const last = res.clips.findIndex((c) => c.id === res.changed[res.changed.length - 1])
      if (selection?.kind === 'clip' && res.changed.length === 1) sel = { kind: 'clip', id: res.changed[0] }
      else if (selection?.kind === 'range' && first >= 0) sel = { kind: 'range', a: clipOffset(res.clips, first), b: clipOffset(res.clips, last) + clipLength(res.clips[last]) }
      store.commit(res.clips, sel)
      // The playhead stays on the same frame of the video.
      if (here) {
        let offset = 0
        for (const c of res.clips) {
          if (here.sourceTime >= c.start && here.sourceTime < c.end) {
            player.seek(offset + (here.sourceTime - c.start) / rateOf(c))
            break
          }
          offset += clipLength(c)
        }
      }
    },
    [store, player],
  )

  // Pro: cuts every pause longer than half a second, from the waveform, on the device. One undo brings them back.
  const removeSilences = useCallback(() => {
    if (proComingSoon) return
    if (!canUsePro()) {
      openAccount({ kind: 'pro', reason: 'silences' })
      return
    }
    if (!media.info.audio) {
      setToast({ text: 'This video has no sound: no silence to remove.' })
      return
    }
    if (!media.peaks || !media.peaksDone) {
      setToast({ text: 'Still listening to the sound, try again in a moment.' })
      return
    }
    const clips = store.getState().clips
    const silences = findSilences(media.peaks, media.peakRate, media.info.duration)
    const next = removeSourceRanges(clips, silences)
    if (next === clips) {
      setToast({ text: 'No silence found.' })
      return
    }
    const removed = removedLength(clips, silences)
    const count = silences.filter((r) => clips.some((c) => r.end > c.start && r.start < c.end)).length
    store.commit(next)
    player.seek(0)
    setToast({
      text: `Removed ${count} ${count === 1 ? 'silence' : 'silences'}, ${removed < 10 ? removed.toFixed(1) : Math.round(removed)} s.`,
      action: { label: 'Undo', run: () => store.undo() },
    })
  }, [store, player, media])

  // Pro: auto subtitles, in a panel beside the preview.
  const toggleSubtitles = useCallback(() => {
    if (proComingSoon) return
    if (!canUsePro()) {
      openAccount({ kind: 'pro', reason: 'subtitles' })
      return
    }
    setSubsOpen((o) => !o)
  }, [])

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
        case 'x':
        case 'X':
          // 2x until pressed again; pausing brings it back to 1x.
          e.preventDefault()
          player.toggleDouble()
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
  }, [store, player, split, remove, frameRate])

  const { width = 16, height = 9 } = media.info.video ?? {}
  const hasSelection = state.selection !== null
  const speedNow = currentSpeed(state.clips, state.selection)
  const edited = state.clips.length !== 1 || state.clips[0].start > 0 || state.clips[0].end < media.info.duration

  return (
    <div className="editor">
      <header className="bar">
        <HomeLink warning="Your cuts stay saved in this browser: drop the same video again to pick up where you left off." onLeave={onHome} disabled={exporting} />
        <button type="button" className="file-name" onClick={() => fileInput.current?.click()} data-tip="open another video" disabled={exporting}>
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
        <ModeSwitch mode="simple" onChange={() => onAdvanced(state.clips)} disabled={exporting} />
        <div className="bar-actions">
          <button type="button" className="btn btn-icon" onClick={() => store.undo()} disabled={!state.canUndo} data-tip={`undo (${mod}Z)`} aria-label="Undo">
            <UndoIcon />
          </button>
          <button type="button" className="btn btn-icon" onClick={() => store.redo()} disabled={!state.canRedo} data-tip={`redo (${mod}⇧Z)`} aria-label="Redo">
            <UndoIcon flip />
          </button>
          <ExportControl
            file={file}
            clips={state.clips}
            media={media}
            captions={burned}
            part={part}
            onBusyChange={setExporting}
            onMessage={(text) => setToast({ text })}
          />
        </div>
      </header>

      <main className={`stage ${subsOpen ? 'has-panel' : ''}`}>
        <div className="stage-view">
          <div className="preview" ref={previewHost} style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width / height}))` }} onClick={() => player.toggle()}>
            {captions?.on && canUsePro() && <SubtitleLayer player={player} placed={placed} style={captions.style} />}
            {previewError && <p className="preview-error">{previewError}</p>}
            {rate > 1 && (
              <span className="preview-rate" aria-live="polite">
                {rate}× <FastIcon />
              </span>
            )}
          </div>
        </div>
        {subsOpen && (
          <SubtitlesPanel
            file={file}
            clips={state.clips}
            hasSound={Boolean(media.info.audio)}
            player={player}
            placed={placed}
            captions={captions}
            onChange={(c) => {
              const before = captions
              setCaptions(c)
              if (!c && before) setToast({ text: 'Subtitles removed.', action: { label: 'Undo', run: () => setCaptions(before) } })
            }}
            onClose={() => setSubsOpen(false)}
            onMessage={(text) => setToast({ text })}
          />
        )}
      </main>

      <section className="controls" aria-label="Playback and editing">
        <button type="button" className="btn btn-play" onClick={() => player.toggle()} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className="time" ref={timeEl} aria-live="off" />
        <div className="tools">
          <button type="button" className="btn" onClick={split} data-tip="split at the playhead (S)">
            <ScissorsIcon /> Split
          </button>
          <button
            type="button"
            className={`btn ${proComingSoon ? 'is-locked' : ''}`}
            onClick={removeSilences}
            disabled={exporting}
            aria-disabled={proComingSoon || undefined}
            data-tip={proComingSoon ? 'cut every pause in one click: pro, coming soon' : 'cut every pause, in one click (pro)'}
          >
            <SilenceIcon /> Silences
          </button>
          <button
            type="button"
            className={`btn ${subsOpen ? 'is-on' : ''} ${proComingSoon ? 'is-locked' : ''}`}
            onClick={toggleSubtitles}
            disabled={exporting}
            aria-pressed={subsOpen}
            aria-disabled={proComingSoon || undefined}
            data-tip={proComingSoon ? 'auto subtitles: pro, coming soon' : 'words on screen, made on your computer (pro)'}
          >
            <CaptionsIcon /> Subtitles
          </button>
          <SpeedMenu
            value={speedNow}
            playback={rate}
            onChange={changeSpeed}
            disabled={exporting}
            tip={state.selection ? 'speed of the selection' : 'speed of the whole video (select a clip or a passage to change only that part)'}
          />
          <button type="button" className="btn btn-danger" onClick={remove} disabled={!hasSelection} data-tip="delete the selection (⌫)">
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
        {state.selection?.kind === 'clip'
          ? 'Drag an edge of the clip to shorten it, press Delete to remove it, or export only this part. Esc to cancel.'
          : hasSelection
          ? 'Press Delete to remove it, or export only this part from the export menu. Esc to cancel.'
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

/** The speed the menu shows: of the selected clip, of the clips under the selected passage, or of all. Null when mixed. */
function currentSpeed(clips: readonly Clip[], selection: Selection): number | null {
  let a = -Infinity
  let b = Infinity
  if (selection?.kind === 'clip') {
    const c = clips.find((x) => x.id === selection.id)
    return c ? rateOf(c) : null
  }
  if (selection?.kind === 'range') {
    a = Math.min(selection.a, selection.b)
    b = Math.max(selection.a, selection.b)
  }
  const seen = new Set<number>()
  let offset = 0
  for (const c of clips) {
    const len = clipLength(c)
    if (offset + len > a + 1e-6 && offset < b - 1e-6) seen.add(rateOf(c))
    offset += len
  }
  return seen.size === 1 ? [...seen][0] : seen.size === 0 ? 1 : null
}
