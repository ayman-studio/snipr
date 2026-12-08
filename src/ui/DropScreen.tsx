import { Fragment, lazy, Suspense, useRef } from 'react'
import { InfoBar } from './InfoBar'
import { Wordmark } from './Wordmark'

// The animated background loads in its own chunk after the page is up: it never delays the drop box.
const Heatwave = lazy(() => import('./heatwave/Heatwave'))
// Same for the 3D mark: its box is reserved, the canvas fades in once the first frame is drawn.
const Film3D = lazy(() => import('./film3d/Film3D'))
// And for the light that trails behind the cursor. It is for real cursors only (no touch screens),
// and not for people who asked their system for less motion.
const GlowCursor = lazy(() => import('./glowcursor/GlowCursor'))
// The sections under the hero (how it works, pricing, FAQ...) come in their own chunk too.
const HomeSections = lazy(() => import('./home/HomeSections'))
const wantsGlow = window.matchMedia?.('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches ?? false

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

interface Props {
  loading: boolean
  error?: string
  onOpen: (file: File) => void
}

/**
 * Home page: one headline, one sentence, and the import box right under it. Dropping a video anywhere
 * on the page opens it straight in the editor, with no extra step.
 */
export function DropScreen({ loading, error, onOpen }: Props) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <div className="home">
      <header className="bar">
        <Wordmark />
        <nav className="bar-actions">
          <a className="link" href="https://github.com/ayman-studio/snipr" target="_blank" rel="noreferrer">
            <GitHubIcon /> Open source
          </a>
        </nav>
      </header>

      <main className="hero">
        <div className="hero-bg" aria-hidden="true">
          <Suspense fallback={null}>
            <Heatwave
              colors={['#737373', '#e5e5e5', '#525252']}
              source="bottom"
              spacing={1}
              spread={1}
              heat={1}
              speed={1}
              mouseInteraction={true}
              clickWave={true}
              fill={0.2}
              grain={0.2}
            />
          </Suspense>
        </div>
        <div className="hero-mark" aria-hidden="true">
          <Suspense fallback={null}>
            <Film3D />
          </Suspense>
        </div>
        <h1 className="hero-title">
          <Words text="the most effortless video editor" />{' '}
          <span className="hero-title-muted">
            <Words text="on the web." />
          </span>
        </h1>
        <ul className="tags" aria-label="What you get">
          {TAGS.map((tag) => (
            <li key={tag.label}>
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={tag.icon} />
              </svg>
              {tag.label}
            </li>
          ))}
        </ul>
        <p className="hero-sub">drop a video. edit. download. that’s it.</p>

        <div
          className={`drop-box ${loading ? 'is-loading' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Choose a video to edit"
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
              <span className="drop-box-title">opening your video…</span>
            </>
          ) : (
            <>
              <UploadIcon />
              <span className="drop-box-title">drop your video here</span>
              <span className="drop-box-sub">MP4, MOV or WebM. It never leaves your device.</span>
              <span className="btn btn-primary drop-box-button">Choose a file</span>
            </>
          )}
        </div>

        {error && (
          <p className="drop-error" role="alert">
            {error}
          </p>
        )}

        <InfoBar />

        {/* Light and shade that travel with the wave when the hero leaves (home/flow.ts). */}
        <div className="hero-sheen" aria-hidden="true">
          <div />
        </div>
      </main>

      {wantsGlow && (
        <Suspense fallback={null}>
          {/* One pixel per CSS pixel is enough for a soft light, and normal blending looks the same as
              screen for a white light: both keep this third full-window canvas cheap. */}
          <GlowCursor
            className="home-glow"
            color="#ffffff"
            intensity={0.3}
            trailWidth={1}
            linger={1.4}
            glow={1}
            clickBurst
            theme="dark"
            blendMode="normal"
            maxDevicePixelRatio={1}
            aria-hidden="true"
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <HomeSections onPick={() => input.current?.click()} />
      </Suspense>

      <input
        ref={input}
        type="file"
        accept="video/*,.mov,.mp4,.m4v,.webm,.mkv"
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

/** One box per word: when the hero leaves, each word rides the wave on its own (home/flow.ts). */
function Words({ text }: { text: string }) {
  return text.split(' ').map((word, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="word">{word}</span>
    </Fragment>
  ))
}

function UploadIcon() {
  return (
    <svg className="drop-box-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4 14.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.5" />
    </svg>
  )
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}
