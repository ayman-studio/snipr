/**
 * The Snipr Pro account, seen from the site: who is signed in, whether they have Pro, how many server
 * AI minutes they have left, and the few calls that sign in, buy and manage the subscription.
 *
 * Everything goes to the Pro backend (a private repo) whose address is VITE_API_URL. When it is not
 * set, the account does not exist at all: no request, paid buttons stay "soon" and the advanced
 * editor stays open to everyone, as before.
 *
 * An account only shows up when someone clicks a paid feature. Nothing here runs a request at startup
 * unless the person already has something to do with the account (a sign-in link, a return from
 * Stripe), or the site asks who is signed in.
 */

const base = (import.meta.env.VITE_API_URL as string | undefined)?.trim().replace(/\/+$/, '')

export const accountEnabled = Boolean(base)

/** Address of the Pro backend, for the workers that call it (server transcription). Null when there is none. */
export const apiBase: string | null = base || null

export type Item = 'pro-monthly' | 'pro-yearly' | 'credits-120' | 'credits-500'

export interface Me {
  email: string
  pro: boolean
  plan: 'monthly' | 'yearly' | 'founder' | 'free-pro' | null
  status: string | null
  trialEndsAt: number | null
  renewsAt: number | null
  endsAt: number | null
  canManage: boolean
  trialUsed: boolean
  minutes: { left: number; plan: number; planEndsAt: number | null; packs: number; packsExpireAt: number | null }
}

export interface ServerStatus {
  billing: boolean
  founderSeatsLeft: number
  trialDays: number
  serverAi: boolean
}

/** What the account dialog shows. `null`: closed. */
export type View =
  | { kind: 'pro'; reason?: ProReason; yearly?: boolean }
  | { kind: 'credits'; inEditor?: boolean }
  | { kind: 'sign-in'; email?: string; message?: string }
  | { kind: 'check-email'; email: string; devLink?: string }
  | { kind: 'account' }
  | { kind: 'welcome'; message: string }

export interface AccountState {
  /** "unknown" until the first /me answer. */
  phase: 'off' | 'unknown' | 'ready'
  me: Me | null
  status: ServerStatus | null
  view: View | null
}

let state: AccountState = { phase: accountEnabled ? 'unknown' : 'off', me: null, status: null, view: null }
const listeners = new Set<() => void>()

/**
 * Remembers on this device that someone signed in, so the site only asks the server who is signed in
 * when there is a chance someone is: an anonymous visitor never sends a single request to it.
 */
const HINT_KEY = 'snipr:account'
function hasHint(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return false
  }
}
function setHint(on: boolean): void {
  try {
    if (on) localStorage.setItem(HINT_KEY, '1')
    else localStorage.removeItem(HINT_KEY)
  } catch {
    // Best effort.
  }
}

function set(patch: Partial<AccountState>): void {
  if ('me' in patch) setHint(Boolean(patch.me))
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export function subscribeAccount(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const accountState = (): AccountState => state

export const openAccount = (view: View): void => set({ view })
export const closeAccount = (): void => set({ view: null })

/**
 * Pro features (advanced editor, silences, subtitles) are not open yet: until payment is plugged in
 * (VITE_API_URL), they are shown greyed out with "pro, coming soon" and nobody can use them.
 */
/**
 * For the dev server only (`npm run dev`), VITE_DEV_PRO=1 in .env.local opens the Pro features without
 * an account, to try them locally. A build never reads it: the site stays locked.
 */
const devPro = import.meta.env.DEV && import.meta.env.VITE_DEV_PRO === '1'

export const proComingSoon = !accountEnabled && !devPro

/** Whether the person can use the Pro features: only a signed-in Pro, once payment is open. */
export function canUsePro(): boolean {
  return devPro || (accountEnabled && Boolean(state.me?.pro))
}
export const canUseAdvanced = canUsePro

/** The Pro feature someone clicked, so the Pro window can say what it unlocks. */
export type ProReason = 'advanced' | 'silences' | 'subtitles'

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  if (!base) throw new ApiError(0, 'off')
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'include',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'offline')
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'server_error')
  return data
}

let refreshing: Promise<Me | null> | null = null

/** Asks who is signed in. Calls in flight are shared. */
export function refreshAccount(): Promise<Me | null> {
  if (!accountEnabled) return Promise.resolve(null)
  refreshing ??= call<{ user: Me | null }>('/me')
    .then(
      ({ user }) => {
        set({ phase: 'ready', me: user })
        return user
      },
      () => {
        set({ phase: 'ready' })
        return state.me
      },
    )
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

export async function loadStatus(): Promise<ServerStatus | null> {
  if (!accountEnabled) return null
  try {
    const status = await call<ServerStatus>('/status')
    set({ status })
    return status
  } catch {
    return null
  }
}

/** Sends the sign-in link. `next` is what to do once signed in (buy something, open the advanced editor). */
export async function sendSignInLink(email: string, next?: Item | 'advanced'): Promise<void> {
  const answer = await call<{ devLink?: string }>('/auth/start', { email, next })
  set({ view: { kind: 'check-email', email, devLink: answer.devLink } })
}

/**
 * Opens Stripe Checkout. From the home page it replaces the page; from an editor (`newTab`), it goes
 * to a tab opened right away during the click, so the video being edited is not lost.
 */
export async function buy(item: Item, email: string | undefined, target?: Window | null): Promise<void> {
  try {
    const answer = await call<{ url?: string; step?: 'check-email'; devLink?: string }>('/billing/checkout', { item, email })
    if (answer.url) {
      if (target && !target.closed) target.location.href = answer.url
      else location.assign(answer.url)
      return
    }
    target?.close()
    set({ view: { kind: 'check-email', email: email ?? '', devLink: answer.devLink } })
  } catch (error) {
    target?.close()
    throw error
  }
}

export async function openPortal(target?: Window | null): Promise<void> {
  const { url } = await call<{ url: string }>('/billing/portal', {})
  if (target && !target.closed) target.location.href = url
  else location.assign(url)
}

export async function signOut(): Promise<void> {
  await call('/auth/signout', {}).catch(() => {})
  set({ me: null, view: null })
}

function cleanUrl(): void {
  history.replaceState(null, '', location.pathname + location.hash.replace(/#(signin=[^&]*|account)$/, ''))
}

/**
 * Handles what the page was opened with: a sign-in link (#signin=…), a return from Stripe
 * (?checkout=…), or the "manage my subscription" link of the trial email (#account). Then asks who
 * is signed in, but only if there is a reason to: the session cookie is not readable from here.
 */
export async function bootAccount(): Promise<void> {
  if (!accountEnabled) return
  const hash = location.hash
  const params = new URLSearchParams(location.search)
  const token = /^#signin=([\w-]{20,})$/.exec(hash)?.[1]
  const checkoutId = params.get('checkout')

  if (token) {
    cleanUrl()
    try {
      const { next, user } = await call<{ next: string | null; user: Me }>('/auth/verify', { token })
      set({ phase: 'ready', me: user })
      // Signed in on the way to a purchase: carry on to Stripe.
      if (next && next.startsWith('pro-') && user.pro) set({ view: { kind: 'account' } })
      else if (next && next !== 'advanced') await buy(next as Item, undefined).catch(() => set({ view: { kind: 'account' } }))
      else set({ view: { kind: 'welcome', message: `signed in as ${user.email}.` } })
    } catch {
      set({ view: { kind: 'sign-in', message: 'this link has expired or was already used. get a new one.' } })
    }
    return
  }

  if (checkoutId?.startsWith('cs_')) {
    params.delete('checkout')
    history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : '') + location.hash)
    try {
      const answer = await call<{ step: 'sign-in' | null; email: string | null }>('/billing/claim', { session_id: checkoutId })
      if (answer.step === 'sign-in') {
        set({ view: { kind: 'sign-in', email: answer.email ?? undefined, message: 'payment done. sign in to use it here.' } })
        return
      }
      const me = await refreshAccount()
      const message = me?.status === 'trialing' ? 'your 7-day pro trial has started.' : me?.pro && me.minutes.packs === 0 ? 'welcome to snipr pro.' : 'your minutes are ready.'
      set({ view: { kind: 'welcome', message: `${message} if you were editing in another tab, you can go back to it.` } })
    } catch {
      set({ view: { kind: 'welcome', message: 'payment received. it can take a minute to show up here.' } })
      await refreshAccount()
    }
    return
  }

  if (hash === '#account') {
    cleanUrl()
    const me = await refreshAccount()
    set({ view: me ? { kind: 'account' } : { kind: 'sign-in', message: 'sign in to manage your subscription.' } })
    return
  }

  // Nobody signed in on this device: no request at all.
  if (hasHint()) await refreshAccount()
  else set({ phase: 'ready' })
}

/** A sign-in link opened in a tab where Snipr is already open only changes the hash. */
if (accountEnabled && typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    if (/^#(signin=|account$)/.test(location.hash)) void bootAccount()
  })
}

/** Coming back to this tab after paying in another one: ask again. */
if (accountEnabled && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.phase === 'ready' && (state.me || hasHint())) void refreshAccount()
  })
}
