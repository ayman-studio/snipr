import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { accountState, canUseAdvanced, openAccount, proComingSoon, subscribeAccount } from './core/account'
import { bridgeState, subscribeBridge, takeBridgeFile } from './core/bridge'
import { type Clip, makeClip } from './core/edit'
import { MediaData } from './core/media'
import { forgetProject, type LoadedProject, loadProject, readSummary, wasOpen } from './core/projectSave'
import { analyze } from './media/client'
import type { AnalyzeEvent } from './media/protocol'
import type { SimpleHandoff } from './ui/advanced/AdvancedEditor'
import { DropScreen } from './ui/DropScreen'
import { type Editors, loadEditors, loadedEditors } from './ui/loadEditors'
import { isSoundFile, isVideoFile, pickMedia } from './ui/mediaFiles'
import { Tips } from './ui/Tips'
import { THUMB_HEIGHT_PX } from './ui/thumbSize'
// The editors' styles stay in the main stylesheet, in the same order as before they were split off,
// so that the cascade does not change.
import './ui/advanced/advanced.css'
import './ui/subtitles/subtitles.css'

// The account window is only loaded the first time a paid button opens it.
const AccountDialog = lazy(() => import('./ui/account/AccountDialog').then((m) => ({ default: m.AccountDialog })))

/**
 * Changes screen (home, simple editor, advanced editor) with a short cross-fade instead of a hard cut:
 * the browser's View Transitions keep a picture of the old screen and blend it into the new one.
 * Without them, or with reduced motion, the change is immediate.
 */
function smoothly(update: () => void): void {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update()
    return
  }
  document.startViewTransition(() => flushSync(update))
}

type Phase =
  | { kind: 'empty'; error?: string }
  /** Reading the saved project back, right after a reload in the advanced editor. */
  | { kind: 'resuming' }
  /** The saved project of the advanced editor, read back from the browser. */
  | { kind: 'project'; saved: LoadedProject }
  | { kind: 'loading'; file: File }
  | {
      kind: 'editing'
      file: File
      url: string
      media: MediaData
      /** Cuts handed over by the other editor. */
      clips?: readonly Clip[]
      /** Files dropped with the first one (advanced editor). */
      extra?: File[]
    }

/** The advanced editor is a choice that sticks: whoever turned it on finds it again next time. */
const ADVANCED_KEY = 'snipr:advanced'
function readAdvanced(): boolean {
  try {
    return localStorage.getItem(ADVANCED_KEY) === '1'
  } catch {
    return false
  }
}

export function App() {
  return (
    <>
      <Screens />
      <Tips />
      <Account />
    </>
  )
}

function Account() {
  const { view } = useSyncExternalStore(subscribeAccount, accountState, accountState)
  // Stays mounted once loaded, so the window can fade out when it closes.
  const [loaded, setLoaded] = useState(false)
  if (view && !loaded) setLoaded(true)
  if (!loaded) return null
  return (
    <Suspense fallback={null}>
      <AccountDialog />
    </Suspense>
  )
}

function Screens() {
  // A reload in the advanced editor goes straight back to the saved project (not for a video lent by another site).
  const [phase, setPhase] = useState<Phase>(() => (wasOpen() && bridgeState().kind === 'off' ? { kind: 'resuming' } : { kind: 'empty' }))
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const [wantsAdvanced, setAdvanced] = useState(readAdvanced)
  // The advanced editor is Pro: closed to everyone until payment opens, then for Pro only.
  const account = useSyncExternalStore(subscribeAccount, accountState, accountState)
  // (Read again on every account change: `account` above re-renders this.)
  const advanced = wantsAdvanced && canUseAdvanced()
  const stopAnalysis = useRef<(() => void) | null>(null)
  /** Counts the videos opened, so that a slow editor fetch never shows a video that was replaced. */
  const opening = useRef(0)
  const current = useRef(phase)
  const advancedOn = useRef(advanced)
  useEffect(() => {
    current.current = phase
    advancedOn.current = advanced
  }, [phase, advanced])

  const switchMode = useCallback((on: boolean) => {
    setAdvanced(on)
    try {
      localStorage.setItem(ADVANCED_KEY, on ? '1' : '0')
    } catch {
      // Best effort: without storage the choice just doesn't stick.
    }
  }, [])

  const resuming = phase.kind === 'resuming'
  useEffect(() => {
    if (!resuming) return
    let alive = true
    Promise.all([loadProject(), loadEditors().catch(() => null)]).then(([saved]) => {
      if (!alive) return
      if (saved) setPhase({ kind: 'project', saved })
      else setPhase({ kind: 'empty' })
    })
    return () => {
      alive = false
    }
  }, [resuming])

  const resume = useCallback(async () => {
    if (!canUseAdvanced()) {
      if (!proComingSoon) openAccount({ kind: 'pro', reason: 'advanced' })
      return
    }
    const [saved] = await Promise.all([loadProject(), loadEditors().catch(() => null)])
    if (!saved) {
      void forgetProject()
      setPhase({ kind: 'empty', error: 'The saved edit couldn’t be read back from this browser.' })
      return
    }
    smoothly(() => {
      setPhase({ kind: 'project', saved })
      switchMode(true)
    })
  }, [switchMode])

  const forget = useCallback(() => {
    void forgetProject()
    refresh()
  }, [])

  const open = useCallback((file: File, extra?: File[]) => {
    stopAnalysis.current?.()
    const prev = current.current
    if (prev.kind === 'editing') {
      // Released once the editor has unmounted.
      setTimeout(() => {
        URL.revokeObjectURL(prev.url)
        prev.media.dispose()
      }, 1000)
    }
    setPhase({ kind: 'loading', file })
    const token = ++opening.current
    let media: MediaData | null = null
    const onEvent = (e: AnalyzeEvent) => {
      switch (e.type) {
        case 'info':
          media = new MediaData(e.info)
          {
            const ready = media
            const show = () => {
              // Another video was opened meanwhile.
              if (opening.current !== token) return
              // An MP3 is played from its repacked copy, where the player finds any time exactly.
              const played = e.listen ? new Blob([e.listen], { type: 'audio/mp4' }) : file
              smoothly(() => setPhase({ kind: 'editing', file, url: URL.createObjectURL(played), media: ready, extra }))
            }
            loadEditors().then(show, () => {
              if (opening.current !== token) return
              stopAnalysis.current?.()
              stopAnalysis.current = null
              setPhase({ kind: 'empty', error: 'Snipr couldn’t load the editor. Check your connection and reload the page.' })
            })
          }
          break
        case 'keyframes':
          if (media) {
            media.keyframes = e.times
            media.changed()
          }
          break
        case 'thumb':
          if (media) {
            media.addThumb({ time: e.time, bitmap: e.bitmap })
            media.changed()
          } else e.bitmap.close()
          break
        case 'waveform':
          if (media) {
            media.peaks = e.peaks
            media.peakRate = e.rate
            media.peaksDone = e.done
            media.changed()
          }
          break
        case 'error':
          // Before the editor opened, the file itself could not be read.
          if (!media) setPhase({ kind: 'empty', error: readError(e.message, file) })
          else console.warn('[snipr] analysis:', e.message)
          break
      }
    }
    // A file with sound and no picture opens too: the sound is edited alone.
    stopAnalysis.current = analyze(file, THUMB_HEIGHT_PX, onEvent, true)
  }, [])

  // "Edit in Snipr": the video handed over by another site opens like a dropped one.
  const bridge = useSyncExternalStore(subscribeBridge, bridgeState, bridgeState)
  useEffect(() => {
    const take = () => {
      const file = takeBridgeFile()
      if (file) open(file)
    }
    queueMicrotask(take)
    return subscribeBridge(take)
  }, [open])

  // In the editors, Ctrl + wheel (and a trackpad pinch) never zooms the whole page: Alt + wheel zooms the
  // timeline or the preview. The browser's own zoom stays on Ctrl + and Ctrl −.
  const editing = phase.kind === 'editing' || phase.kind === 'project'
  useEffect(() => {
    if (!editing) return
    // Alt + wheel zooms the timeline or the preview: releasing Alt afterwards must not open the browser's menu.
    let altWheel = false
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
      if (e.altKey) altWheel = true
    }
    const keyup = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && altWheel) e.preventDefault()
      if (e.key === 'Alt') altWheel = false
    }
    window.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keyup', keyup)
    return () => {
      window.removeEventListener('wheel', wheel)
      window.removeEventListener('keyup', keyup)
    }
  }, [editing])

  // A video or a sound can be dropped anywhere on the page, at any time.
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
    const take = (files: File[]) => {
      const file = pickMedia(files)
      if (file) open(file, advancedOn.current ? files.filter((f) => f !== file) : undefined)
      else if (files.length) setPhase({ kind: 'empty', error: 'That file is not a video or a sound. Drop an MP4, MOV or WebM video, or an MP3, WAV or M4A sound.' })
    }
    const drop = (e: DragEvent) => {
      // The advanced editor takes the files itself, into its assets.
      if ((advancedOn.current && current.current.kind === 'editing') || current.current.kind === 'project') return
      e.preventDefault()
      document.body.classList.remove('is-dragging')
      take([...(e.dataTransfer?.files ?? [])])
    }
    // A video dropped before the app had started (public/drop-guard.js): it opens now.
    const early = window.sniprDrop
    if (early) {
      early.ready = true
      const files = early.files
      early.files = null
      if (files?.length && current.current.kind === 'empty') take(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [open])

  if (phase.kind === 'resuming') return null
  // The editors are loaded before any of these phases is entered; this only guards against a failed fetch.
  const ed = loadedEditors()
  if ((phase.kind === 'project' || phase.kind === 'editing') && !ed) {
    void loadEditors().then(refresh, () => undefined)
    return null
  }
  const { AdvancedEditor, Editor } = ed ?? ({} as Editors)
  // The saved project opens in the advanced editor, which is Pro: wait to know who is signed in.
  const proKnown = account.phase === 'off' || account.phase === 'ready'
  if (phase.kind === 'project' && !proKnown) return null
  // Not Pro (any more): the saved project stays in the browser and the home page offers to resume it.
  const lockedOut = !canUseAdvanced()
  if (phase.kind === 'project' && !lockedOut) {
    return (
      <AdvancedEditor
        key="project"
        restore={phase.saved}
        onSimple={(h) =>
          smoothly(() => {
            setPhase({ kind: 'editing', file: h.file, url: h.url, media: h.media, clips: h.clips })
            switchMode(false)
          })
        }
        onHome={() => smoothly(() => setPhase({ kind: 'empty' }))}
      />
    )
  }
  if (phase.kind === 'editing') {
    const home = () => {
      stopAnalysis.current?.()
      stopAnalysis.current = null
      // Released once the editor has unmounted.
      setTimeout(() => {
        URL.revokeObjectURL(phase.url)
        phase.media.dispose()
      }, 1000)
      smoothly(() => setPhase({ kind: 'empty' }))
    }
    if (advanced) {
      const back = (h: SimpleHandoff) => {
        if (h.url !== phase.url) {
          // The simple editor now works on another file of the project: the first one is let go.
          setTimeout(() => {
            URL.revokeObjectURL(phase.url)
            phase.media.dispose()
          }, 1000)
        }
        smoothly(() => {
          setPhase({ kind: 'editing', file: h.file, url: h.url, media: h.media, clips: h.clips })
          switchMode(false)
        })
      }
      return (
        <AdvancedEditor
          key={phase.url}
          initial={{ file: phase.file, url: phase.url, media: phase.media, clips: phase.clips ?? [makeClip(0, phase.media.info.duration)] }}
          extra={phase.extra}
          autosave={bridge.kind === 'off'}
          onSimple={back}
          onHome={home}
        />
      )
    }
    return (
      <Editor
        key={phase.url}
        file={phase.file}
        url={phase.url}
        media={phase.media}
        onOpen={open}
        onHome={home}
        initialClips={phase.clips}
        onAdvanced={(clips) => {
          if (!canUseAdvanced()) {
            if (!proComingSoon) openAccount({ kind: 'pro', reason: 'advanced' })
            return
          }
          smoothly(() => {
            setPhase({ ...phase, clips, extra: undefined })
            switchMode(true)
          })
        }}
      />
    )
  }
  const incoming =
    bridge.kind === 'waiting'
      ? `receiving the video from ${bridge.app}…${bridge.progress === null ? '' : ` ${Math.round(bridge.progress * 100)}%`}`
      : undefined
  const bridgeError = bridge.kind === 'error' ? `${bridge.app} couldn’t send the video: ${bridge.message}` : undefined
  return (
    <DropScreen
      loading={phase.kind === 'loading'}
      sound={phase.kind === 'loading' && isSoundFile(phase.file) && !isVideoFile(phase.file)}
      incoming={incoming}
      error={phase.kind === 'empty' ? (phase.error ?? bridgeError) : undefined}
      onOpen={open}
      saved={bridge.kind === 'off' && !proComingSoon ? readSummary() : null}
      onResume={resume}
      onForget={forget}
    />
  )
}

function readError(message: string, file: File): string {
  if (message === 'no-media') return 'This file has no picture and no sound. Drop a video or a sound file.'
  if (isSoundFile(file) && !isVideoFile(file)) return 'Snipr can’t read this file. Try an MP3, WAV or M4A sound.'
  return 'Snipr can’t read this file. Try an MP4, MOV or WebM video.'
}
