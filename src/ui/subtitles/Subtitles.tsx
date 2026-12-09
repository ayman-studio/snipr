// Auto subtitles (Pro) in the simple editor: the panel that makes them (on the device, or on the server
// after saying so), lets you fix each line and pick the style, and the layer that shows them over the
// preview, drawn by the same function as the export.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { accountEnabled, accountState, apiBase, openAccount, refreshAccount, subscribeAccount } from '../../core/account'
import {
  CAPTION_FONT,
  type Caption,
  type CaptionPlace,
  type Captions,
  captionAt,
  captionText,
  DEFAULT_STYLE,
  drawCaption,
  groupWords,
  type Placed,
  retext,
  toSrt,
} from '../../core/captions'
import type { Clip } from '../../core/edit'
import type { Player } from '../../core/player'
import { download, SpeechFailure, startSpeech } from '../../media/client'
import type { SpeechEngine } from '../../media/speech.worker'
import { CloseIcon } from '../icons'
import { timecode } from '../format'
import './subtitles.css'

const LANGS: [string, string][] = [
  ['', 'auto-detect'],
  ['en', 'English'],
  ['fr', 'Français'],
  ['es', 'Español'],
  ['de', 'Deutsch'],
  ['it', 'Italiano'],
  ['pt', 'Português'],
  ['nl', 'Nederlands'],
  ['pl', 'Polski'],
  ['tr', 'Türkçe'],
  ['ar', 'العربية'],
  ['ru', 'Русский'],
  ['uk', 'Українська'],
  ['hi', 'हिन्दी'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['zh', '中文'],
]
const LANG_KEY = 'snipr:subs-lang'
const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator

function defaultLang(): string {
  const saved = localStorage.getItem(LANG_KEY)
  if (saved !== null && LANGS.some(([c]) => c === saved)) return saved
  const nav = (navigator.language || '').slice(0, 2).toLowerCase()
  return LANGS.some(([c]) => c === nav) ? nav : ''
}

/** Draws the subtitles over the preview, every frame, straight from the player's clock (no React render). */
export function SubtitleLayer({ player, placed, style }: { player: Player; placed: Placed[]; style: Captions['style'] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const latest = useRef({ placed, style })
  useEffect(() => {
    latest.current = { placed, style }
  }, [placed, style])

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    let raf = 0
    let key = ''
    let fontReady = false
    void document.fonts.load(`800 40px "${CAPTION_FONT}"`).then(() => {
      fontReady = true
      key = ''
    })
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(el.clientWidth * dpr)
      const h = Math.round(el.clientHeight * dpr)
      const { placed: list, style: st } = latest.current
      const t = player.time
      const cap = captionAt(list, t)
      const live = cap ? cap.words.findIndex((x) => t >= x.start && t < x.end) : -1
      const next = `${w}x${h}|${cap?.id ?? ''}|${cap?.start ?? ''}|${live}|${st.place}|${st.size}|${st.upper}|${fontReady}|${list.length}`
      if (next === key) return
      key = next
      if (el.width !== w || el.height !== h) {
        el.width = w
        el.height = h
      }
      ctx.clearRect(0, 0, w, h)
      drawCaption(ctx, cap, t, w, h, st)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [player])

  return <canvas ref={canvas} className="subs-layer" aria-hidden="true" />
}

interface PanelProps {
  file: File
  clips: readonly Clip[]
  hasSound: boolean
  player: Player
  placed: Placed[]
  captions: Captions | null
  onChange: (c: Captions | null) => void
  onClose: () => void
  onMessage: (text: string) => void
}

type Job = { stage: 'model' | 'listen'; value: number; engine: SpeechEngine; cancel: () => void }

export function SubtitlesPanel({ file, clips, hasSound, player, placed, captions, onChange, onClose, onMessage }: PanelProps) {
  const [lang, setLang] = useState(defaultLang)
  const [job, setJob] = useState<Job | null>(null)
  /** Asking before the sound goes to the server: why, and how many minutes. */
  const [offerServer, setOfferServer] = useState<string | null>(null)
  const account = useSyncExternalStore(subscribeAccount, accountState)
  const keptMinutes = Math.max(1, Math.ceil(clips.reduce((n, c) => n + c.end - c.start, 0) / 60))
  const minutesLeft = account.me?.minutes.left ?? null
  const cancelRef = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelRef.current?.(), [])

  const make = async (engine: SpeechEngine) => {
    setOfferServer(null)
    const run = startSpeech(
      { file, ranges: clips.map((c) => [c.start, c.end]), engine, language: lang || null, api: apiBase },
      (stage, value) => setJob((j) => (j ? { ...j, stage, value } : j)),
    )
    cancelRef.current = run.cancel
    setJob({ stage: engine === 'device' ? 'model' : 'listen', value: 0, engine, cancel: run.cancel })
    try {
      const out = await run.done
      const list = groupWords(out.words)
      if (!list.length) {
        onMessage('No speech found in this video.')
        return
      }
      onChange({ language: out.language, engine, captions: list, style: captions?.style ?? DEFAULT_STYLE, on: true })
      if (engine === 'server') void refreshAccount()
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (err instanceof SpeechFailure) {
        if ((err.code === 'no-webgpu' || err.code === 'device') && accountEnabled) setOfferServer(err.message)
        else if (err.code === 'no-minutes') openAccount({ kind: 'credits', inEditor: true })
        else if (err.code === 'signed-out') openAccount({ kind: 'sign-in', message: 'sign in again to use your minutes.' })
        else onMessage(err.message)
      } else onMessage(err instanceof Error ? err.message : String(err))
    } finally {
      cancelRef.current = null
      setJob(null)
    }
  }

  const start = () => {
    if (!hasSound) {
      onMessage('This video has no sound: nothing to subtitle.')
      return
    }
    if (hasWebGpu) void make('device')
    else if (accountEnabled) setOfferServer('This browser can’t run the speech model on this computer.')
    else onMessage('This browser can’t run the speech model. Try Chrome or Edge.')
  }

  const style = captions?.style ?? DEFAULT_STYLE
  const setStyle = (s: Partial<Captions['style']>) => captions && onChange({ ...captions, style: { ...style, ...s } })

  // The lines still in the edit, in the order they are heard, each with where it starts.
  const lines = useMemo(() => {
    if (!captions) return []
    const firstAt = new Map<number, number>()
    for (const p of placed) if (!firstAt.has(p.id)) firstAt.set(p.id, p.start)
    return captions.captions
      .filter((c) => firstAt.has(c.id))
      .map((c) => ({ caption: c, at: firstAt.get(c.id)! }))
      .sort((a, b) => a.at - b.at)
  }, [captions, placed])

  const edit = (c: Caption, text: string) => {
    if (!captions) return
    const next = retext(c, text)
    onChange({ ...captions, captions: captions.captions.map((x) => (x.id === c.id ? next : x)).filter((x) => x.words.length || x.id === c.id) })
  }

  const saveSrt = () => {
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'video'} (snipr).srt`
    download(new Blob([toSrt(placed)], { type: 'application/x-subrip' }), name)
  }

  return (
    <aside className="subs" aria-label="Subtitles">
      <header className="subs-head">
        <strong>Subtitles</strong>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close the subtitles panel">
          <CloseIcon />
        </button>
      </header>

      {job ? (
        <div className="subs-body">
          <div className="subs-progress" role="progressbar" aria-valuenow={Math.round(job.value * 100)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ transform: `scaleX(${job.value})` }} />
          </div>
          <p className="subs-muted">
            {job.stage === 'model'
              ? `Downloading the speech model, once: ${Math.round(job.value * 100)}%`
              : job.engine === 'server'
                ? `Transcribing on the server: ${Math.round(job.value * 100)}%`
                : `Listening on this computer: ${Math.round(job.value * 100)}%`}
          </p>
          <button type="button" className="btn btn-quiet" onClick={() => job.cancel()}>
            Cancel
          </button>
        </div>
      ) : offerServer ? (
        <div className="subs-body">
          <p>{offerServer}</p>
          <p className="subs-muted">
            Our server can do it instead: the sound of the kept parts (never the picture) is sent, transcribed, then deleted. It uses about {keptMinutes}{' '}
            {keptMinutes === 1 ? 'minute' : 'minutes'}
            {minutesLeft !== null ? ` of your ${Math.floor(minutesLeft)}` : ''}.
          </p>
          <div className="subs-row">
            <button type="button" className="btn btn-primary" onClick={() => void make('server')}>
              Use the server
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setOfferServer(null)}>
              Not now
            </button>
          </div>
        </div>
      ) : !captions ? (
        <div className="subs-body">
          <p className="subs-muted">
            Words appear as they are said, like on shorts, and are burned into the export. Made on this computer: the speech model (about 110 MB) is downloaded once, and the
            sound never leaves your computer.
          </p>
          <label className="subs-field">
            <span>Language</span>
            <select
              value={lang}
              onChange={(e) => {
                setLang(e.target.value)
                localStorage.setItem(LANG_KEY, e.target.value)
              }}
            >
              {LANGS.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn btn-primary" onClick={start}>
            Make subtitles
          </button>
        </div>
      ) : (
        <>
          <div className="subs-tools">
            <label className="subs-switch">
              <input type="checkbox" checked={captions.on} onChange={(e) => onChange({ ...captions, on: e.target.checked })} />
              <span>Burn in</span>
            </label>
            <div className="subs-seg" role="group" aria-label="Position">
              {(['top', 'middle', 'bottom'] as CaptionPlace[]).map((p) => (
                <button key={p} type="button" className={style.place === p ? 'is-on' : ''} onClick={() => setStyle({ place: p })}>
                  {p}
                </button>
              ))}
            </div>
            <div className="subs-seg" role="group" aria-label="Size">
              {(
                [
                  ['S', 0.055],
                  ['M', 0.075],
                  ['L', 0.1],
                ] as const
              ).map(([label, size]) => (
                <button key={label} type="button" className={Math.abs(style.size - size) < 0.001 ? 'is-on' : ''} onClick={() => setStyle({ size })}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className={`subs-chip ${style.upper ? 'is-on' : ''}`} onClick={() => setStyle({ upper: !style.upper })} data-tip="capital letters">
              AA
            </button>
          </div>
          <ol className="subs-lines">
            {lines.map(({ caption, at }) => (
              <li key={caption.id}>
                <button type="button" className="subs-time" onClick={() => player.seek(at)} data-tip="go there">
                  {timecode(at)}
                </button>
                <input
                  type="text"
                  defaultValue={captionText(caption)}
                  aria-label={`Subtitle at ${timecode(at)}`}
                  onFocus={() => player.seek(at)}
                  onBlur={(e) => {
                    if (e.target.value.trim() !== captionText(caption)) edit(caption, e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  }}
                />
              </li>
            ))}
            {!lines.length && <li className="subs-muted">No words in the kept parts.</li>}
          </ol>
          <footer className="subs-foot">
            <button type="button" className="btn" onClick={saveSrt} disabled={!placed.length} data-tip="for YouTube and other players">
              .srt file
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                onChange(null)
              }}
            >
              Remove subtitles
            </button>
          </footer>
        </>
      )}
    </aside>
  )
}
