import Lenis from 'lenis'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { accountEnabled, accountState, openAccount, subscribeAccount } from '../../core/account'
import { readTotals, statsEnabled } from '../../core/stats'
import { WHATS_NEW_EVENT } from '../events'
import { FilmMark } from '../FilmMark'
import Floor from '../backdrop/Floor'
import { CanvaLogo, CapCutLogo, ClipchampLogo, KapwingLogo } from './logos'
import './home.css'

/*
  Everything under the hero on the home page: how it works, the comparison, privacy, pricing, FAQ, a
  last call to action and the footer. Few words: animations and icons carry it. It is
  loaded in its own chunk after the hero, so it never slows down the first drop.
*/

const ICONS = {
  drop: 'M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10v3.5h11V10',
  download: 'M8 2.5v8M5 7.5l3 3 3-3M2.5 10v3.5h11V10',
  scissors: 'M4.5 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM4.5 13.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6.2 5.4 13.5 12.5M6.2 10.6 13.5 3.5',
  check: 'M3.5 8.5 6.5 11.5 12.5 4.5',
  cross: 'M5 5l6 6M11 5l-6 6',
  film: 'M2.5 3.5h11v9h-11zM5 3.5v9M11 3.5v9M2.5 6.5H5M2.5 9.5H5M11 6.5h2.5M11 9.5h2.5',
  noWatermark: 'M8 2.2S4 6.3 4 9.4a4 4 0 0 0 8 0C12 6.3 8 2.2 8 2.2ZM2.5 3l11 10.5',
  noAccount: 'M6.5 7.2a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM2 13.8c0-2.4 2-4 4.5-4s4.5 1.6 4.5 4M11.8 5.6l2.8 2.8M14.6 5.6l-2.8 2.8',
  laptop: 'M3.2 3.5h9.6v7H3.2zM1.5 13h13',
  window: 'M2.5 3.5h11v9h-11zM2.5 6.3h11M4.6 4.9h.01M6.4 4.9h.01',
  code: 'M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9.2 3 6.8 13',
  bolt: 'M8.8 1.8 3.5 9h4l-.8 5.2L12 7H8Z',
  gift: 'M2.5 6.5h11V9h-11zM3.5 9v4.5h9V9M8 6.5v7M8 6.5C6.4 6.5 5 5.8 5 4.5 5 3.6 5.6 3 6.4 3 7.6 3 8 5 8 6.5ZM8 6.5c1.6 0 3-.7 3-2C11 3.6 10.4 3 9.6 3 8.4 3 8 5 8 6.5Z',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2M8 10v1.5',
  chip: 'M4.5 4.5h7v7h-7zM6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14',
  subtitles: 'M2.5 3.5h11v9h-11zM4.5 8.5h3M9 8.5h2.5M4.5 10.5h7',
  spark: 'M8 2.5 9.3 6.7 13.5 8 9.3 9.3 8 13.5 6.7 9.3 2.5 8 6.7 6.7Z',
  layers: 'M8 2.5 14 5.5 8 8.5 2 5.5ZM2 8.5l6 3 6-3M2 11.5l6 3 6-3',
  silence: 'M1.5 8h2.5M5.5 5.5v5M8 3.5v9M10.5 5.5v5M12 8h2.5',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v3.2l2.2 1.4',
  coin: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 5v6M9.8 6.3H7.4a1.1 1.1 0 0 0 0 2.2h1.2a1.1 1.1 0 0 1 0 2.2H6.2',
  drive: 'M2.5 9.5h11v4h-11zM2.5 9.5l2-6h7l2 6M11 11.5h.01',
  phone: 'M5 1.8h6v12.4H5zM7.3 12.2h1.4',
  mail: 'M2.5 3.5h11v9h-11zM2.5 4l5.5 4.5L13.5 4',
  github:
    'M6 13.5c-3 1-3-1.5-4.2-1.8M10 15v-2.3c0-.7.1-1.2-.3-1.6 1.9-.2 3.8-.9 3.8-4.2 0-.9-.3-1.7-.9-2.4.1-.3.4-1.2-.1-2.4 0 0-.7-.2-2.4.9a8 8 0 0 0-4.2 0C4.2 1.9 3.5 2.1 3.5 2.1c-.5 1.2-.2 2.1-.1 2.4-.6.7-.9 1.5-.9 2.4 0 3.3 1.9 4 3.8 4.2-.4.4-.4.9-.3 1.6V15',
}

type IconName = keyof typeof ICONS

function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

const REPO = 'https://github.com/ayman-studio/snipr'
const CONTACT = 'contact@snipr.video'

/**
 * yes, no, or sometimes. Order: Snipr, Clipchamp, CapCut, Kapwing, Canva. Checked on their official pages and in
 * their editors on 9 December 2026:
 * - Clipchamp: Microsoft account required; never a watermark (paid items block the export instead); preview and
 *   export run on the computer, but Microsoft says files do not always stay on the device (storage, backup, captions).
 * - CapCut: the web editor asks to sign in; a watermark with templates, Pro elements or the ending clip; cloud storage.
 * - Kapwing: its editor opens signed out, but "start editing" leads to sign-in and saving needs an account; a
 *   watermark on every free export (720p max); rendered on their servers.
 * - Canva: account required; a watermark on premium elements for free users.
 * - None of them export without re-encoding, none is open source.
 */
type Mark = 'y' | 'n' | 'm'
const COMPARISON: { icon: IconName; label: string; marks: [Mark, Mark, Mark, Mark, Mark] }[] = [
  { icon: 'noAccount', label: 'no account', marks: ['y', 'n', 'n', 'm', 'n'] },
  { icon: 'noWatermark', label: 'no watermark', marks: ['y', 'y', 'm', 'n', 'm'] },
  { icon: 'laptop', label: '100% local', marks: ['y', 'm', 'n', 'n', 'n'] },
  { icon: 'bolt', label: 'lossless export', marks: ['y', 'n', 'n', 'n', 'n'] },
  { icon: 'code', label: 'open source', marks: ['y', 'n', 'n', 'n', 'n'] },
]

const LOCAL_STEPS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'drop', title: 'read', text: 'straight from your disk, no upload' },
  { icon: 'chip', title: 'decode', text: 'by your graphics chip, WebCodecs' },
  { icon: 'scissors', title: 'cut', text: 'in a background worker' },
  { icon: 'download', title: 'save', text: 'written to your disk, then downloaded' },
]

const FAQ: { icon: IconName; q: string; a: string }[] = [
  { icon: 'lock', q: 'Do you upload my video?', a: 'No. It never leaves your browser.' },
  { icon: 'film', q: 'Which formats?', a: 'MP4, MOV, WebM. Your export keeps the same format.' },
  { icon: 'drive', q: 'File size limit?', a: 'None from us. Only your free disk space.' },
  { icon: 'window', q: 'Which browsers?', a: 'Recent Chrome, Edge, Safari, and Firefox on desktop.' },
  { icon: 'phone', q: 'iPhone video won’t play on Windows?', a: 'It’s HEVC. Edge may need Microsoft’s free HEVC extension. You can still cut and export.' },
  { icon: 'gift', q: 'What’s the catch?', a: 'None. Editing runs on your computer, so it stays free. Pro adds the advanced editor and AI.' },
]

const number = new Intl.NumberFormat('en')
const YEAR = new Date(__APP_UPDATED__).getFullYear()

interface Props {
  /** Opens the file picker, like the import box at the top. */
  onPick: () => void
}

export default function HomeSections({ onPick }: Props) {
  const [cuts, setCuts] = useState<number | null>(null)
  const [yearly, setYearly] = useState(false)
  const { me } = useSyncExternalStore(subscribeAccount, accountState)

  useEffect(() => {
    if (!statsEnabled) return
    let alive = true
    void readTotals().then((t) => {
      if (alive && t) setCuts(t.cuts)
    })
    return () => {
      alive = false
    }
  }, [])

  // Smooth scrolling with the wheel on the home page (Lenis, MIT). It eases the scroll position over a
  // few frames and only runs while the page moves. Touch screens keep their native scroll, and Lenis
  // steps aside for people who asked for less motion. The "what's new" dialog scrolls on its own.
  const sections = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const home = sections.current?.closest<HTMLElement>('.home')
    if (!home || !sections.current) return
    const lenis = new Lenis({
      wrapper: home,
      content: sections.current,
      autoRaf: true,
      prevent: (node) => node.closest('dialog') !== null,
    })
    // In-page links (top bar and footer) glide too. Lenis's own `anchors` option lets the
    // browser jump at the same time, which sends the page to the wrong place.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]')
      const target = link && document.getElementById(link.hash.slice(1))
      if (!target) return
      event.preventDefault()
      // Where the section sits in the page, read from the layout: its box on screen is still shifted by
      // the parallax (styles.css, home-under) until the hero is gone.
      let top = 0
      for (let el: HTMLElement | null = target; el && el !== home; el = el.offsetParent as HTMLElement | null) top += el.offsetTop
      lenis.scrollTo(top - (Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0))
    }
    home.addEventListener('click', onClick)
    return () => {
      home.removeEventListener('click', onClick)
      lenis.destroy()
    }
  }, [])

  // The moving grid behind the sections only runs once the hero has started to leave: while the hero
  // covers the window it would be drawing for nobody.
  const [gridOn, setGridOn] = useState(false)
  useEffect(() => {
    const home = sections.current?.closest<HTMLElement>('.home')
    if (!home) return
    const check = () => setGridOn(home.scrollTop > home.clientHeight * 0.2)
    check()
    home.addEventListener('scroll', check, { passive: true })
    return () => home.removeEventListener('scroll', check)
  }, [])

  // Below the hero, each block comes in as it is scrolled into view (cards one after the other).
  useEffect(() => {
    const home = sections.current?.closest<HTMLElement>('.home')
    if (!home || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const targets: HTMLElement[] = []
    for (const section of home.querySelectorAll<HTMLElement>('.hs-section')) {
      for (const el of Array.from(section.children) as HTMLElement[]) {
        if (el.matches('.hs-grid3, .hs-grid2, .hs-flow, .hs-faq, .hs-stats')) {
          ;(Array.from(el.children) as HTMLElement[]).forEach((child, i) => {
            child.style.setProperty('--reveal-i', String(i))
            targets.push(child)
          })
        } else targets.push(el)
      }
    }
    targets.push(...home.querySelectorAll<HTMLElement>('.hs-ruler, .hs-footer-grid'))
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          e.target.classList.add('is-in')
          io.unobserve(e.target)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    )
    for (const el of targets) {
      el.dataset.reveal = ''
      io.observe(el)
    }
    return () => io.disconnect()
  }, [])

  return (
    <>
      {/* The floor grid: a tilted grid of squares drifting upwards, a fixed
          layer behind every section. It reads the pointer through window events, so it takes no click. */}
      <div className="hs-grid-bg" aria-hidden="true">
        <Floor
          cellSize={80}
          tilt={40}
          speed={30}
          lineColor="#262626"
          lightColor="#ffffff"
          lineWidth={0.5}
          radius={2}
          trail={0.5}
          glow={0.45}
          paused={!gridOn}
        />
      </div>
      <div className="hs" ref={sections}>
        <section id="how" className="hs-section">
          <p className="hs-eyebrow">how it works</p>
          <h2 className="hs-title">
            three steps. <em>no fourth.</em>
          </h2>
          <div className="hs-grid3">
            <div className="hs-card">
              <div className="hs-stage" aria-hidden="true">
                <div className="demo-dropzone" />
                <div className="demo-file">
                  <Icon name="film" size={18} />
                  <span>
                    RUSH_4821.MOV<small>4K · HEVC · 1.2 GB</small>
                  </span>
                </div>
              </div>
              <div className="hs-cap">
                <Icon name="drop" />
                <h3>drop</h3>
                <small>nothing uploads</small>
              </div>
            </div>
            <div className="hs-card">
              <div className="hs-stage" aria-hidden="true">
                <div className="demo-tl">
                  <div className="demo-tc">
                    <b>00:00:12.04</b>
                    <span>00:00:41.20</span>
                  </div>
                  <div className="demo-track">
                    <DemoClip seed={3} />
                    <div className="demo-clip is-gone" />
                    <DemoClip seed={7} selected />
                    <DemoClip seed={11} />
                    <div className="demo-playhead" />
                  </div>
                  <div className="demo-keys">
                    <span className="is-on">S split</span>
                    <span>⌫ delete</span>
                    <span>⌘Z undo</span>
                  </div>
                </div>
              </div>
              <div className="hs-cap">
                <Icon name="scissors" />
                <h3>edit</h3>
                <small>undo anything</small>
              </div>
            </div>
            <div className="hs-card">
              <div className="hs-stage" aria-hidden="true">
                <div className="demo-export">
                  <div className="demo-ring">
                    <svg className="demo-ring-track" viewBox="0 0 104 104">
                      <circle className="demo-ring-bg" cx="52" cy="52" r="48" />
                      <circle className="demo-ring-fg" cx="52" cy="52" r="48" />
                    </svg>
                    <Icon name="download" size={30} className="demo-ring-arrow" />
                    <Icon name="check" size={30} className="demo-ring-check" />
                  </div>
                  <span className="demo-export-file">RUSH_4821-snipr.mov · lossless</span>
                </div>
              </div>
              <div className="hs-cap">
                <Icon name="download" />
                <h3>download</h3>
                <small>same format</small>
              </div>
            </div>
          </div>
          <div className="hs-stats">
            <div>
              <b>&lt;10s</b>
              <span>to your first cut</span>
            </div>
            <div>
              <b>0 MB</b>
              <span>uploaded</span>
            </div>
            <div>
              <b>0</b>
              <span>watermarks</span>
            </div>
          </div>
        </section>

        <section id="why" className="hs-section">
          <p className="hs-eyebrow">why snipr</p>
          <h2 className="hs-title">
            no account. no watermark. <em>no catch.</em>
          </h2>
          <div className="hs-compare">
            <table>
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">feature</span>
                  </th>
                  <th className="is-us">
                    <span className="logo logo-snipr">
                      <FilmMark size={22} />
                      snipr
                    </span>
                  </th>
                  <th>
                    <span className="logo logo-clipchamp">
                      <ClipchampLogo />
                    </span>
                  </th>
                  <th>
                    <span className="logo logo-capcut">
                      <CapCutLogo />
                    </span>
                  </th>
                  <th>
                    <span className="logo logo-kapwing">
                      <KapwingLogo />
                    </span>
                  </th>
                  <th>
                    <span className="logo logo-canva">
                      <CanvaLogo />
                      <span className="logo-name">Canva</span>
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map((row) => (
                  <tr key={row.label}>
                    <td>
                      <Icon name={row.icon} className="hs-compare-icon" />
                      {row.label}
                    </td>
                    {row.marks.map((mark, i) => (
                      <td key={i} className={i === 0 ? 'is-us' : undefined}>
                        <MarkCell mark={mark} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hs-tiny">◐ sometimes · from public pages, dec 2026</p>
        </section>

        <section id="privacy" className="hs-section hs-privacy">
          <p className="hs-eyebrow">privacy</p>
          <h2 className="hs-title">
            your video never leaves <em>your device.</em>
          </h2>
          <div className="hs-device">
            <span className="hs-device-label">
              <Icon name="laptop" size={14} />
              your device · this browser tab
            </span>
            <ol className="hs-flow">
              {LOCAL_STEPS.map((step) => (
                <li key={step.title}>
                  <span className="hs-flow-icon">
                    <Icon name={step.icon} size={22} />
                  </span>
                  <b>{step.title}</b>
                  <span>{step.text}</span>
                </li>
              ))}
            </ol>
          </div>
          <a className="btn hs-github" href={REPO} target="_blank" rel="noreferrer">
            <Icon name="github" />
            check the code on github
          </a>
        </section>

        <section id="pricing" className="hs-section">
          <p className="hs-eyebrow">pricing</p>
          <h2 className="hs-title">
            free. <em>for real.</em>
          </h2>
          {accountEnabled ? (
            <>
              <div className="hs-billing" role="group" aria-label="Billing">
                <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>
                  monthly
                </button>
                <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>
                  yearly <span>-33%</span>
                </button>
              </div>
              <div className="hs-grid3 hs-plans">
                <div className="hs-card hs-plan is-free">
                  <span className="hs-pill hs-soon">forever</span>
                  <h3>free</h3>
                  <div className="hs-price">
                    <b>€0</b>
                    <small>no card, no limit</small>
                  </div>
                  <ul>
                    <PlanItem icon="scissors">cut, delete, reorder</PlanItem>
                    <PlanItem icon="bolt">lossless export</PlanItem>
                    <PlanItem icon="film">4K, any fps, HEVC, iPhone</PlanItem>
                    <PlanItem icon="noWatermark">no watermark</PlanItem>
                    <PlanItem icon="noAccount">no account</PlanItem>
                  </ul>
                  <button type="button" className="btn btn-primary" onClick={onPick}>
                    drop a video
                  </button>
                </div>
                <div className="hs-card hs-plan is-pro">
                  <span className="hs-pill hs-soon">7-day trial</span>
                  <h3>pro</h3>
                  <div className="hs-price">
                    {yearly && <s>€12</s>}
                    <b key={yearly ? 'y' : 'm'}>{yearly ? '€8' : '€12'}</b>
                    <span>/ month</span>
                    <small>{yearly ? '€96 billed yearly' : 'billed monthly'}</small>
                  </div>
                  <ul>
                    <PlanItem icon="check">everything in free</PlanItem>
                    <PlanItem icon="layers">advanced editor, tracks</PlanItem>
                    <PlanItem icon="silence">silences gone, 1 click</PlanItem>
                    <PlanItem icon="subtitles">auto subtitles, on device</PlanItem>
                    <PlanItem icon="spark">ai cut: ums, retakes</PlanItem>
                    <PlanItem icon="coin">300 ai minutes / month</PlanItem>
                  </ul>
                  {accountEnabled ? (
                    <button type="button" className="btn btn-accent" onClick={() => openAccount(me?.pro ? { kind: 'account' } : { kind: 'pro', yearly })}>
                      {me?.pro ? 'my account' : me?.trialUsed ? 'go pro' : 'start free trial'}
                    </button>
                  ) : (
                    <button type="button" className="btn btn-accent" disabled>
                      trial opens soon
                    </button>
                  )}
                </div>
                <div className="hs-card hs-plan is-credits">
                  <span className="hs-pill hs-soon">no subscription</span>
                  <h3>credits</h3>
                  <div className="hs-price">
                    <b>€5</b>
                    <span>/ 120 ai minutes</span>
                    <small>or €15 for 500</small>
                  </div>
                  <ul>
                    <PlanItem icon="subtitles">ai subtitles</PlanItem>
                    <PlanItem icon="spark">ai cut</PlanItem>
                    <PlanItem icon="coin">1 credit = 1 minute</PlanItem>
                    <PlanItem icon="clock">valid 12 months</PlanItem>
                  </ul>
                  <button type="button" className="btn" disabled={!accountEnabled} onClick={() => openAccount({ kind: 'credits' })}>
                    {accountEnabled ? 'buy minutes' : 'opens soon'}
                  </button>
                </div>
              </div>
              <p className="hs-tiny hs-founder">founder price: €69 / year for life, first 500 pro.</p>
              {accountEnabled && (
                <button type="button" className="hs-tiny hs-signin" onClick={() => openAccount(me ? { kind: 'account' } : { kind: 'sign-in' })}>
                  {me ? `signed in as ${me.email}` : 'already pro? sign in'}
                </button>
              )}
            </>
          ) : (
            // Payment isn't open yet (pro is built in public): no price on the page until it is.
            <div className="hs-grid2 hs-plans is-soon">
              <div className="hs-card hs-plan is-free">
                <span className="hs-pill hs-soon">forever</span>
                <h3>free</h3>
                <div className="hs-price">
                  <b>€0</b>
                  <small>no card, no limit</small>
                </div>
                <ul>
                  <PlanItem icon="scissors">cut, delete, reorder</PlanItem>
                  <PlanItem icon="bolt">lossless export</PlanItem>
                  <PlanItem icon="film">4K, any fps, HEVC, iPhone</PlanItem>
                  <PlanItem icon="noWatermark">no watermark</PlanItem>
                  <PlanItem icon="noAccount">no account</PlanItem>
                </ul>
                <button type="button" className="btn btn-primary" onClick={onPick}>
                  drop a video
                </button>
              </div>
              <div className="hs-card hs-plan is-pro">
                <span className="hs-pill hs-soon">coming soon</span>
                <h3>pro</h3>
                <div className="hs-price">
                  <b>soon</b>
                  <small>built in public</small>
                </div>
                <ul>
                  <PlanItem icon="check">everything in free</PlanItem>
                  <PlanItem icon="layers">advanced editor, tracks</PlanItem>
                  <PlanItem icon="silence">silences gone, 1 click</PlanItem>
                  <PlanItem icon="subtitles">auto subtitles, on device</PlanItem>
                  <PlanItem icon="spark">ai cut: ums, retakes</PlanItem>
                </ul>
                <button type="button" className="btn btn-accent" disabled>
                  coming soon
                </button>
              </div>
            </div>
          )}
        </section>

        <section id="faq" className="hs-section">
          <p className="hs-eyebrow">faq</p>
          <h2 className="hs-title">questions.</h2>
          <div className="hs-faq">
            {/* Two independent columns: opening a question never stretches the one beside it. */}
            {[FAQ.slice(0, 3), FAQ.slice(3)].map((column, c) => (
              <div key={c} className="hs-faq-col">
                {column.map((item, i) => (
                  <FaqItem key={item.q} icon={item.icon} question={item.q} answer={item.a} startOpen={c === 0 && i === 0} />
                ))}
              </div>
            ))}
          </div>
          <p className="hs-tiny">
            more questions → <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          </p>
        </section>

      </div>

      {/* Full width, from one edge of the window to the other. */}
      <div className="hs">
        <section className="hs-section hs-cta">
          <p className="hs-eyebrow">end</p>
          <h2 className="hs-title">
            go on. <em>cut something.</em>
          </h2>
          <button type="button" className="hs-drop" onClick={onPick}>
            <Icon name="drop" size={22} />
            <b>drop your video here</b>
          </button>
          {cuts !== null && (
            <p className="hs-counter">
              <span className="hs-dot" />
              <span>
                <b>{number.format(cuts)}</b> videos cut
              </span>
            </p>
          )}
        </section>
      </div>

      <div className="hs-ruler" aria-hidden="true">
        <i>00:00:10</i>
      </div>

      <footer className="hs-footer">
        <div className="hs-footer-grid">
          <div className="hs-brand">
            <FilmMark size={22} />
            snipr
          </div>
          <FooterColumn title="product">
            <a href="#how">how it works</a>
            <a href="#pricing">pricing</a>
            <a href="#faq">faq</a>
            <button type="button" onClick={() => window.dispatchEvent(new Event(WHATS_NEW_EVENT))}>
              what’s new
            </button>
          </FooterColumn>
          <FooterColumn title="open source">
            <a href={REPO} target="_blank" rel="noreferrer">
              <Icon name="github" size={14} />
              github
            </a>
            <a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
              AGPL-3.0
            </a>
            <a href={`${REPO}/issues`} target="_blank" rel="noreferrer">
              report a bug
            </a>
          </FooterColumn>
          <FooterColumn title="legal">
            <a href="/legal/">legal notice</a>
            <a href="/privacy/">privacy policy</a>
          </FooterColumn>
          <FooterColumn title="contact">
            <a href={`mailto:${CONTACT}`}>
              <Icon name="mail" size={14} />
              {CONTACT}
            </a>
          </FooterColumn>
        </div>
        <div className="hs-footer-base">
          <span>© {YEAR} snipr</span>
          <span>v{__APP_VERSION__}</span>
        </div>
      </footer>
    </>
  )
}

/** Heights (0 to 1) of a fake waveform, always the same for a given seed. */
function fakeWave(seed: number): number[] {
  let s = seed * 9301 + 49297
  return Array.from({ length: 28 }, () => {
    s = (s * 16807) % 2147483647
    return 0.25 + (s % 1000) / 1333
  })
}

function DemoClip({ seed, selected = false }: { seed: number; selected?: boolean }) {
  const bars = fakeWave(seed).map((h, i) => <rect key={i} x={i * 2} y={12 - h * 11} width="1.2" height={h * 22} />)
  return (
    <div className={`demo-clip${selected ? ' is-selected' : ''}`}>
      <i className="demo-thumbs" />
      <svg className="demo-wave" viewBox="0 0 56 24" preserveAspectRatio="none">
        {bars}
      </svg>
    </div>
  )
}

function MarkCell({ mark }: { mark: Mark }) {
  if (mark === 'y')
    return (
      <span className="mark is-yes" role="img" aria-label="yes">
        <Icon name="check" size={14} />
      </span>
    )
  if (mark === 'n')
    return (
      <span className="mark is-no" role="img" aria-label="no">
        <Icon name="cross" size={14} />
      </span>
    )
  return (
    <span className="mark is-some" role="img" aria-label="sometimes">
      ◐
    </span>
  )
}

/** One question. The answer slides open (its row grows from 0fr to 1fr), the plus turns into a minus. */
function FaqItem({ icon, question, answer, startOpen }: { icon: IconName; question: string; answer: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const id = useId()
  return (
    <div className={open ? 'hs-faq-item is-open' : 'hs-faq-item'}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((was) => !was)}>
        <Icon name={icon} />
        <span>{question}</span>
        <span className="hs-faq-sign" aria-hidden="true" />
      </button>
      <div id={id} className="hs-faq-answer" inert={!open}>
        <div>
          <p>{answer}</p>
        </div>
      </div>
    </div>
  )
}

function PlanItem({ icon, children }: { icon: IconName; children: string }) {
  return (
    <li>
      <Icon name={icon} />
      {children}
    </li>
  )
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4>{title}</h4>
      <ul>
        {(Array.isArray(children) ? children : [children]).map((child, i) => (
          <li key={i}>{child}</li>
        ))}
      </ul>
    </div>
  )
}
