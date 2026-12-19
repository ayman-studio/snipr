import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ProjectSummary } from '../core/projectSave'
import { useHydrated } from './hydrated'
import { InfoBar } from './InfoBar'
import { MEDIA_ACCEPT } from './mediaFiles'
import { Wordmark } from './Wordmark'

// The animated background loads in its own chunk after the page is up: it never delays the drop box.
const Waves = lazy(() => import('./backdrop/Waves'))
// Same for the 3D mark: its box is reserved, the canvas fades in once the first frame is drawn.
const Film3D = lazy(() => import('./film3d/Film3D'))
// And for the light that trails behind the cursor. It is for real cursors only (no touch screens),
// and not for people who asked their system for less motion.
const Trail = lazy(() => import('./backdrop/Trail'))
// The sections under the hero (how it works, pricing, FAQ...) come in their own chunk too.
const HomeSections = lazy(() => import('./home/HomeSections'))
const wantsGlow = typeof window !== 'undefined' && (window.matchMedia?.('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches ?? false)

/** The promises under the headline. Each icon is one small stroked path on a 16px grid, drawn for Snipr. */
const TAGS: { label: string; icon: string }[] = [
  // A gift.
  { label: 'free', icon: 'M2.5 6.5h11V9h-11zM3.5 9v4.5h9V9M8 6.5v7M8 6.5C6.4 6.5 5 5.8 5 4.5 5 3.6 5.6 3 6.4 3 7.6 3 8 5 8 6.5ZM8 6.5c1.6 0 3-.7 3-2C11 3.6 10.4 3 9.6 3 8.4 3 8 5 8 6.5Z' },
  // A person, crossed out.
  { label: 'no account', icon: 'M6.5 7.2a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM2 13.8c0-2.4 2-4 4.5-4s4.5 1.6 4.5 4M11.8 5.6l2.8 2.8M14.6 5.6l-2.8 2.8' },
  // A drop of ink, struck through.
  { label: 'no watermark', icon: 'M8 2.2S4 6.3 4 9.4a4 4 0 0 0 8 0C12 6.3 8 2.2 8 2.2ZM2.5 3l11 10.5' },
  // A browser window: nothing to install, it runs in the page.
  { label: 'no install', icon: 'M2.5 3.5h11v9h-11zM2.5 6.3h11M4.6 4.9h.01M6.4 4.9h.01' },
  // A laptop: it all happens on your device.
  { label: '100% local', icon: 'M3.2 3.5h9.6v7H3.2zM1.5 13h13' },
  // Code brackets.
  { label: 'open source', icon: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9.2 3 6.8 13' },
  // A lightning bolt: straight to the point.
  { label: 'no bullsh*t', icon: 'M8.8 1.8 3.5 9h4l-.8 5.2L12 7H8Z' },
]

/** The sections under the hero, for the top bar: two on the left of the logo, three on the right. */
const NAV: [string, string][] = [
  ['#how', 'how it works'],
  ['#why', 'why snipr'],
  ['#privacy', 'privacy'],
  ['#pricing', 'pricing'],
  ['#faq', 'faq'],
]

interface Props {
  loading: boolean
  /** The file being opened is a sound, not a video. */
  sound?: boolean
  /** Another site is handing a video over ("Edit in Snipr"): what to show while it arrives. */
  incoming?: string
  error?: string
  onOpen: (file: File) => void
  /** The edit saved by the advanced editor, to pick up again. */
  saved?: ProjectSummary | null
  onResume?: () => void
  onForget?: () => void
}

/**
 * Home page: one headline, one sentence, and the import box right under it. Dropping a video anywhere
 * on the page opens it straight in the editor, with no extra step.
 */
export function DropScreen({ loading: opening, sound, incoming, error, onOpen, saved, onResume, onForget }: Props) {
  const loading = opening || !!incoming
  const input = useRef<HTMLInputElement>(null)
  // The page comes prerendered (scripts/prerender.mjs): the canvases are added once React has taken it over.
  const live = useHydrated()

  return (
    <div className="home">
      {/* First stop of the keyboard: straight to the drop zone, past the section links. */}
      <a
        className="skip-link"
        href="#drop"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('drop')?.focus()
        }}
      >
        skip to the video drop
      </a>
      <header className="bar">
        {/* The sections of the page, split on both sides of the logo. */}
        <nav className="bar-nav is-left" aria-label="Sections">
          {NAV.slice(0, 2).map(([href, label]) => (
            <a key={href} className="link" href={href}>
              {label}
            </a>
          ))}
        </nav>
        <Wordmark />
        <nav className="bar-nav is-right" aria-label="More sections">
          {NAV.slice(2).map(([href, label]) => (
            <a key={href} className="link" href={href}>
              {label}
            </a>
          ))}
        </nav>
      </header>

      <main className="hero">
        <div className="hero-bg" aria-hidden="true">
          <Suspense fallback={null}>
            {live && (
              <Waves
                colors={['#737373', '#e5e5e5', '#525252']}
                spacing={1}
                spread={1}
                heat={1}
                speed={1}
                fill={0.2}
                grain={0.2}
                pointer
                clickWave
              />
            )}
          </Suspense>
        </div>
        <div className="hero-mark" aria-hidden="true">
          <Suspense fallback={null}>
            {live && <Film3D />}
          </Suspense>
        </div>
        <h1 className="hero-title">
          {words('the most effortless video editor', 0)}{' '}
          <span className="hero-title-muted">{words('on the web.', 5)}</span>
        </h1>
        <ul className="tags" aria-label="What you get">
          {TAGS.map((tag, i) => (
            <li key={tag.label} style={{ '--i': i } as React.CSSProperties}>
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={tag.icon} />
              </svg>
              {tag.label}
            </li>
          ))}
        </ul>
        <p className="hero-sub">drop a video. edit. download. that’s it.</p>

        <div
          id="drop"
          className={`drop-box ${loading ? 'is-loading' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => !loading && input.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !loading) {
              e.preventDefault()
              input.current?.click()
            }
          }}
        >
          {loading ? (
            <>
              <span className="spinner" aria-hidden="true" />
              <span className="drop-box-title">{opening ? `opening your ${sound ? 'sound' : 'video'}…` : incoming}</span>
            </>
          ) : (
            <>
              <UploadIcon />
              <span className="drop-box-title">drop your video here</span>
              <span className="drop-box-sub">MP4, MOV, WebM, or a sound alone: MP3, WAV, M4A. It never leaves your device.</span>
              <span className="btn btn-primary drop-box-button">Choose a file</span>
            </>
          )}
        </div>

        {live && saved && !loading && onResume && onForget && <ResumeCard saved={saved} onResume={onResume} onForget={onForget} />}

        {error && (
          <p className="drop-error" role="alert">
            {error}
          </p>
        )}

        <InfoBar />

        <div className="hero-edge" aria-hidden="true" />
      </main>

      {live && wantsGlow && (
        <Suspense fallback={null}>
          {/* The light that trails behind the cursor. */}
          <Trail className="home-glow" intensity={0.3} width={1} linger={1.4} glow={1} clickBurst />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <HomeSections onPick={() => input.current?.click()} />
      </Suspense>

      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onOpen(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}

/** The last edit of the advanced editor, kept in this browser: one click to get back to it. */
function ResumeCard({ saved, onResume, onForget }: { saved: ProjectSummary; onResume: () => void; onForget: () => void }) {
  const [sure, setSure] = useState(false)
  useEffect(() => {
    if (!sure) return
    const id = setTimeout(() => setSure(false), 3000)
    return () => clearTimeout(id)
  }, [sure])
  const files = `${saved.files} ${saved.files === 1 ? 'file' : 'files'}`
  return (
    <div className="resume">
      <button type="button" className="resume-open" onClick={onResume} data-tip="saved in this browser, files included">
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 8a5.5 5.5 0 1 0 1.7-4M2.5 2.5V5H5" />
        </svg>
        <span>resume</span>
        <b>{saved.name || 'untitled'}</b>
        <span className="resume-meta">
          {files} · {ago(saved.savedAt)}
        </span>
      </button>
      <button
        type="button"
        className={sure ? 'resume-forget is-sure' : 'resume-forget'}
        onClick={() => (sure ? onForget() : setSure(true))}
        aria-label={sure ? 'Click again to delete the saved edit' : 'Forget the saved edit'}
        data-tip={sure ? 'click again: the edit and its saved files are deleted from this browser' : 'forget this edit'}
      >
        {sure ? 'delete?' : <CloseSmall />}
      </button>
    </div>
  )
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
function ago(at: number): string {
  const s = Math.max(0, (Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  const d = Math.floor(s / 86400)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

function CloseSmall() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
    </svg>
  )
}

function UploadIcon() {
  return (
    <svg className="drop-box-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4 14.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.5" />
    </svg>
  )
}

/** The words of the headline, each in its own span so they can come in one after the other. */
function words(text: string, first: number) {
  return text.split(' ').map((w, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="hero-word" style={{ '--i': first + i } as React.CSSProperties}>
        {w}
      </span>
    </Fragment>
  ))
}
