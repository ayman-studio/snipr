// The only place where the Snipr account shows up: a small window opened by a paid button (pro, credits,
// the advanced editor), by a sign-in link, or on the way back from Stripe. Nothing asks for an email
// before someone clicks something that costs money.

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import {
  accountState,
  ApiError,
  buy,
  closeAccount,
  type Item,
  loadStatus,
  type Me,
  openAccount,
  openPortal,
  sendSignInLink,
  signOut,
  subscribeAccount,
  type ProReason,
  type View,
} from '../../core/account'
import './account.css'

const MESSAGES: Record<string, string> = {
  bad_email: 'that email doesn’t look right.',
  too_many_links: 'too many links asked for this email. wait a bit and try again.',
  billing_off: 'payments are not open yet.',
  price_missing: 'payments are not open yet.',
  offline: 'can’t reach snipr. check your connection.',
}
const say = (error: unknown) => (error instanceof ApiError && MESSAGES[error.code]) || 'something went wrong. try again.'

const day = (t: number | null) => (t ? new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

export function AccountDialog() {
  const { view, me, status } = useSyncExternalStore(subscribeAccount, accountState)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (view && !d.open) d.showModal()
    if (!view && d.open) d.close()
  }, [view])

  // Prices on the pro window depend on the founder seats left: ask once, when it first opens.
  useEffect(() => {
    if (view && (view.kind === 'pro' || view.kind === 'credits') && !status) void loadStatus()
  }, [view, status])

  return (
    <dialog
      ref={dialog}
      className="whats-new account-dialog"
      aria-label="snipr account"
      onClose={closeAccount}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAccount()
      }}
    >
      {view && <Body key={view.kind} view={view} me={me} founderSeats={status?.founderSeatsLeft ?? 0} />}
    </dialog>
  )
}

function Body({ view, me, founderSeats }: { view: View; me: Me | null; founderSeats: number }) {
  switch (view.kind) {
    case 'pro':
      return <ProView me={me} founderSeats={founderSeats} inEditor={Boolean(view.reason)} reason={view.reason} yearlyFirst={view.yearly} />
    case 'credits':
      return <CreditsView me={me} inEditor={Boolean(view.inEditor)} />
    case 'sign-in':
      return <SignInView email={view.email} message={view.message} />
    case 'check-email':
      return (
        <Frame title="check your inbox.">
          <p className="acc-muted">
            we sent a link to <b>{view.email}</b>. open it on this device to continue.
          </p>
          {view.devLink && (
            <a className="acc-dev" href={view.devLink}>
              dev: open the link
            </a>
          )}
          <div className="acc-actions">
            <button type="button" className="btn" onClick={closeAccount}>
              ok
            </button>
          </div>
        </Frame>
      )
    case 'account':
      return me ? <AccountView me={me} /> : <SignInView />
    case 'welcome':
      return (
        <Frame title={me?.pro ? 'you’re pro.' : 'done.'}>
          <p className="acc-muted">{view.message}</p>
          <div className="acc-actions">
            <button type="button" className="btn btn-primary" onClick={closeAccount} autoFocus>
              ok
            </button>
          </div>
        </Frame>
      )
  }
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="whats-new-body acc-body">
      <button type="button" className="acc-close" onClick={closeAccount} aria-label="close">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
      <h2>{title}</h2>
      {children}
    </div>
  )
}

/** The email field, shown only when nobody is signed in. */
function useEmail(me: Me | null) {
  const [email, setEmail] = useState('')
  const field = me ? null : (
    <input
      className="acc-input"
      type="email"
      required
      autoComplete="email"
      inputMode="email"
      placeholder="you@email.com"
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      aria-label="email"
      autoFocus
    />
  )
  return { email: me ? undefined : email.trim(), field }
}

/** Runs a purchase. From an editor, Stripe opens in a new tab (opened during the click) so the video stays. */
function usePurchase(inEditor: boolean) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (item: Item, email: string | undefined) => {
    setError('')
    setBusy(true)
    const tab = inEditor ? window.open('', '_blank') : null
    try {
      await buy(item, email, tab)
      if (tab) closeAccount()
    } catch (e) {
      setError(say(e))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

const REASONS: Record<ProReason, string> = {
  advanced: 'the advanced editor is part of pro.',
  silences: 'removing silences in one click is part of pro.',
  subtitles: 'auto subtitles are part of pro.',
}

const PRO_POINTS = ['advanced editor, tracks', 'silences gone, 1 click', 'auto subtitles', 'ai cut: ums, retakes', '300 ai minutes / month']

function ProView({ me, founderSeats, inEditor, reason, yearlyFirst = false }: { me: Me | null; founderSeats: number; inEditor: boolean; reason?: ProReason; yearlyFirst?: boolean }) {
  const [yearly, setYearly] = useState(yearlyFirst)
  const { email, field } = useEmail(me)
  const { busy, error, run } = usePurchase(inEditor)
  const founder = founderSeats > 0
  const trial = !me?.trialUsed

  if (me?.pro) return <AccountView me={me} />

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(yearly ? 'pro-yearly' : 'pro-monthly', email)
  }
  return (
    <Frame title="snipr pro.">
      {reason && <p className="acc-muted">{REASONS[reason]} your video stays here.</p>}
      <ul className="acc-points">
        {PRO_POINTS.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <div className="acc-billing" role="group" aria-label="Billing">
        <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>
          €12 / month
        </button>
        <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>
          {founder ? '€69 / year' : '€96 / year'}
        </button>
      </div>
      {yearly && founder && <p className="acc-tiny">founder price, for life. {founderSeats} seats left.</p>}
      <form className="acc-form" onSubmit={submit}>
        {field}
        <button type="submit" className="btn acc-accent" disabled={busy}>
          {busy ? 'opening checkout…' : trial ? 'start the 7-day free trial' : 'subscribe'}
        </button>
      </form>
      {error && <p className="acc-error">{error}</p>}
      <p className="acc-tiny">
        {trial ? 'card needed. nothing charged for 7 days, cancel in one click before. ' : 'cancel anytime. '}
        prices include tax.
      </p>
      {!me && (
        <button type="button" className="acc-link" onClick={() => openAccount({ kind: 'sign-in' })}>
          already pro? sign in
        </button>
      )}
    </Frame>
  )
}

function CreditsView({ me, inEditor }: { me: Me | null; inEditor: boolean }) {
  const [pack, setPack] = useState<Item>('credits-120')
  const { email, field } = useEmail(me)
  const { busy, error, run } = usePurchase(inEditor)
  return (
    <Frame title="ai minutes.">
      <p className="acc-muted">for server ai (subtitles, ai cut). no subscription, valid 12 months. on-device ai never uses them.</p>
      <div className="acc-packs" role="radiogroup" aria-label="Pack">
        {(
          [
            ['credits-120', '€5', '120 minutes'],
            ['credits-500', '€15', '500 minutes'],
          ] as const
        ).map(([id, price, label]) => (
          <button key={id} type="button" role="radio" aria-checked={pack === id} className="acc-pack" onClick={() => setPack(id)}>
            <b>{price}</b>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <form
        className="acc-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(pack, email)
        }}
      >
        {field}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'opening checkout…' : 'buy'}
        </button>
      </form>
      {error && <p className="acc-error">{error}</p>}
      <p className="acc-tiny">prices include tax.</p>
    </Frame>
  )
}

function SignInView({ email: initial, message }: { email?: string; message?: string }) {
  const [email, setEmail] = useState(initial ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Frame title="sign in.">
      <p className="acc-muted">{message ?? 'we’ll email you a link. no password.'}</p>
      <form
        className="acc-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            await sendSignInLink(email.trim())
          } catch (err) {
            setError(say(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        <input className="acc-input" type="email" required autoComplete="email" placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="email" autoFocus />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'sending…' : 'send me a link'}
        </button>
      </form>
      {error && <p className="acc-error">{error}</p>}
    </Frame>
  )
}

function AccountView({ me }: { me: Me }) {
  const [error, setError] = useState('')
  const plan =
    me.plan === 'free-pro'
      ? 'pro, on the house'
      : me.status === 'trialing'
        ? `pro trial, ends ${day(me.trialEndsAt)}`
        : me.pro
          ? `pro ${me.plan === 'monthly' ? 'monthly' : me.plan === 'founder' ? 'yearly, founder price' : 'yearly'}`
          : 'free'
  const renewal = me.endsAt ? `ends ${day(me.endsAt)}` : me.renewsAt && me.status !== 'trialing' ? `renews ${day(me.renewsAt)}` : me.status === 'past_due' ? 'payment failed, update your card' : null
  return (
    <Frame title="your account.">
      <dl className="acc-facts">
        <dt>email</dt>
        <dd>{me.email}</dd>
        <dt>plan</dt>
        <dd>
          {plan}
          {renewal && <small>{renewal}</small>}
        </dd>
        <dt>ai minutes</dt>
        <dd>
          {me.minutes.left} left
          {me.minutes.plan > 0 && me.minutes.planEndsAt && (
            <small>
              {me.minutes.plan} from the plan until {day(me.minutes.planEndsAt)}
            </small>
          )}
          {me.minutes.packs > 0 && <small>{me.minutes.packs} from packs</small>}
        </dd>
      </dl>
      {error && <p className="acc-error">{error}</p>}
      <div className="acc-actions">
        <button type="button" className="btn btn-quiet" onClick={() => void signOut()}>
          sign out
        </button>
        {!me.pro && (
          <button type="button" className="btn acc-accent" onClick={() => openAccount({ kind: 'pro' })}>
            try pro
          </button>
        )}
        <button type="button" className="btn" onClick={() => openAccount({ kind: 'credits' })}>
          buy minutes
        </button>
        {me.canManage && (
          <button type="button" className="btn btn-primary" onClick={() => openPortal().catch((e) => setError(say(e)))}>
            manage subscription
          </button>
        )}
      </div>
    </Frame>
  )
}
