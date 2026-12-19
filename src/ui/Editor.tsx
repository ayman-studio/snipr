import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { canUsePro, openAccount, proComingSoon } from '../core/account'
import { type Clip, clipLength, clipOffset, keepRange, makeClip, removeClip, removeRange, splitAt, totalLength } from '../core/edit'
import type { MediaData } from '../core/media'
import { Player } from '../core/player'
import { EditorStore, fileKey } from '../core/store'
import './advanced/advanced.css'
import { ExportControl } from './ExportControl'
import { timecode } from './format'
import { findSilences, removedLength, removeSourceRanges } from '../core/silence'
import { CaptionsIcon, FastIcon, PauseIcon, PlayIcon, ScissorsIcon, SilenceIcon, TrashIcon, UndoIcon } from './icons'
import { ModeSwitch } from './ModeSwitch'
import { SoundExportControl } from './SoundExportControl'
import { SpeedMenu } from './SpeedMenu'
import { Timeline, type TimelineHandle } from './Timeline'
import { HomeLink } from './HomeLink'
import { useHoldToDouble } from './holdToDouble'
import { MEDIA_ACCEPT } from './mediaFiles'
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
/** A phone or a tablet: the hints talk about taps and pinches instead of keys. */
const touchScreen = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

export function Editor({ file, url, media, onOpen, onHome, initialClips, onAdvanced }: Props) {
  /** A sound edited alone: no picture, so the waveform takes the place of the preview. */
  const sound = media.info.video === null
  const [store] = useState(() => new EditorStore(media.info.duration, fileKey(file)))
  const [player] = useState(() => new Player(url, sound))
  const state = useSyncExternalStore(store.subscribe, store.getState)
  const playing = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.isPlaying,
  )
  const rate = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.shuttleRate,
  )
  const speed = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.speed,
  )
  const [toast, setToast] = useState<Toast | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  // The arrow keys step by one frame; a sound has none, so by a fiftieth of a second.
  const frameRate = media.info.video?.frameRate || (sound ? 50 : 30)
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
  const burned = !sound && captions?.on && placed.length && canUsePro() ? { placed, style: captions.style, fonts: captionFonts() } : null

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
    const partPlaced = !sound && captions?.on && canUsePro() ? placeCaptions(captions.captions, kept) : []
    return {
      clips: kept,
      length: totalLength(kept),
      captions: partPlaced.length && captions ? { placed: partPlaced, style: captions.style, fonts: captionFonts() } : null,
    }
  }, [state, captions, sound])

  // Hold the right half of the preview: 2x while held.
  useHoldToDouble(previewHost, player)

  // Mount the player, keep it in sync with the edit, restore earlier cuts on this same file.
  useEffect(() => {
    // A sound plays without being on the page.
    previewHost.current?.appendChild(player.element)
    player.onError = (reason) => {
      const codec = (sound ? media.info.audio?.codec : media.info.video?.codec)?.toUpperCase() ?? 'this'
      setPreviewError(
        reason !== 'unsupported'
          ? `${sound ? 'Playback' : 'The preview'} stopped: ${reason}`
          : sound
            ? `This browser can’t play ${codec} sound. You can still cut and export. To hear it, open Snipr in Chrome, Edge or Safari.`
            : `This browser can’t play ${codec} video, so there is no preview. You can still cut and export. For a preview, open Snipr in Chrome, Edge or Safari.`,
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
        text: `Your earlier cuts on this ${sound ? 'sound' : 'video'} are back.`,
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

  // Pro: cuts every pause longer than half a second, from the waveform, on the device. One undo brings them back.
  const removeSilences = useCallback(() => {
    // Said out loud: on a touch screen there is no hover tag to tell why nothing happens.
    if (proComingSoon) {
      setToast({ text: 'Removing silences in one click comes with Pro, soon.' })
      return
    }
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
    if (proComingSoon) {
      setToast({ text: 'Auto subtitles come with Pro, soon.' })
      return
    }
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
        default:
          // The keys 1 and 2 of the top row, whatever the layout (1 & / 2 é on AZERTY).
          if (e.code === 'Digit1') timeline.current?.zoomBy(1 / 1.5)
          else if (e.code === 'Digit2') timeline.current?.zoomBy(1.5)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, player, split, remove, frameRate])

  const { width = 16, height = 9 } = media.info.video ?? {}
  const hasSelection = state.selection !== null
  const edited = state.clips.length !== 1 || state.clips[0].start > 0 || state.clips[0].end < media.info.duration

  // Undo and redo sit in the top bar. A phone has no room left there, so they move down next to the play
  // button: the CSS hides the copy that is not used, which takes it out of the accessibility tree too.
  const undoRedo = (where: 'only-wide' | 'only-narrow') => (
    <>
      <button type="button" className={`btn btn-icon ${where}`} onClick={() => store.undo()} disabled={!state.canUndo} data-tip={`undo (${mod}Z)`} aria-label="Undo">
        <UndoIcon />
      </button>
      <button type="button" className={`btn btn-icon ${where}`} onClick={() => store.redo()} disabled={!state.canRedo} data-tip={`redo (${mod}⇧Z)`} aria-label="Redo">
        <UndoIcon flip />
      </button>
    </>
  )

  return (
    <div className="editor">
      <header className="bar">
        <HomeLink warning={`Your cuts stay saved in this browser: drop the same ${sound ? 'sound' : 'video'} again to pick up where you left off.`} onLeave={onHome} disabled={exporting} />
        <button type="button" className="file-name" onClick={() => fileInput.current?.click()} data-tip="open another video or sound" disabled={exporting}>
          {file.name}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={MEDIA_ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onOpen(f)
            e.target.value = ''
          }}
        />
        <ModeSwitch mode="simple" onChange={() => onAdvanced(state.clips)} disabled={exporting} />
        <div className="bar-actions">
          {undoRedo('only-wide')}
          {sound ? (
            <SoundExportControl file={file} clips={state.clips} media={media} part={part} onBusyChange={setExporting} onMessage={(text) => setToast({ text })} />
          ) : (
            <ExportControl
              file={file}
              clips={state.clips}
              media={media}
              captions={burned}
              part={part}
              onBusyChange={setExporting}
              onMessage={(text) => setToast({ text })}
            />
          )}
        </div>
      </header>

      {sound ? (
        // The waveform is the whole picture of a sound: the timeline, as tall as the room there is.
        <main className="stage stage-sound">
          <Timeline ref={timeline} store={store} player={player} media={media} fill />
          {previewError && <p className="preview-error">{previewError}</p>}
          {rate > 1 && (
            <span className="preview-rate" aria-live="polite">
              {rate * speed}× <FastIcon />
            </span>
          )}
        </main>
      ) : (
        <main className={`stage ${subsOpen ? 'has-panel' : ''}`}>
          <div className="stage-view">
            <div className="preview" ref={previewHost} style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width / height}))` }} onClick={() => player.toggle()}>
              {captions?.on && canUsePro() && <SubtitleLayer player={player} placed={placed} style={captions.style} />}
              {previewError && <p className="preview-error">{previewError}</p>}
              {rate > 1 && (
                <span className="preview-rate" aria-live="polite">
                  {rate * speed}× <FastIcon />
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
      )}

      <section className="controls" aria-label="Playback and editing">
        <button type="button" className="btn btn-play" onClick={() => player.toggle()} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className="time" ref={timeEl} aria-live="off" />
        {undoRedo('only-narrow')}
        <div className={sound ? 'tools is-sound' : 'tools'}>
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
          {/* Subtitles are burned into the picture: a sound has none. */}
          {!sound && (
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
          )}
          <SpeedMenu value={speed} boost={rate > 1 ? rate : 1} onChange={(v) => player.setSpeed(v)} />
          <button type="button" className="btn btn-danger" onClick={remove} disabled={!hasSelection} data-tip="delete the selection (⌫)">
            <TrashIcon /> Delete
          </button>
        </div>
        <div className="zoom" role="group" aria-label="Zoom">
          <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1 / 1.5)} aria-label="Zoom out" data-tip="zoom out, alt + wheel to zoom where you point (1)">
            −
          </button>
          <button type="button" className="btn btn-icon" onClick={() => timeline.current?.zoomBy(1.5)} aria-label="Zoom in" data-tip="zoom in, alt + wheel to zoom where you point (2)">
            +
          </button>
        </div>
      </section>

      {!sound && <Timeline ref={timeline} store={store} player={player} media={media} />}

      <p className="hint">
        {state.selection?.kind === 'clip'
          ? touchScreen
            ? 'Drag an edge of the clip to shorten it, tap Delete to remove it, or export only this part.'
            : 'Drag an edge of the clip to shorten it, press Delete to remove it, or export only this part. Esc to cancel.'
          : hasSelection
          ? touchScreen
            ? 'Tap Delete to remove it, or export only this part from the export menu.'
            : 'Press Delete to remove it, or export only this part from the export menu. Esc to cancel.'
          : edited
            ? 'Drag across another passage to remove it, or export when you’re done.'
            : touchScreen
              ? `Drag across a passage ${sound ? 'of the sound' : 'on the timeline'}, then tap Delete. Pinch ${sound ? 'it' : 'the timeline'} to zoom.`
              : `Drag across a passage ${sound ? 'of the sound' : 'on the timeline'}, then press Delete. Or press S to split at the playhead.`}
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
