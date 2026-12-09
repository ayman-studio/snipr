/**
 * "Edit in Snipr" from another site (a video library, a CMS…). The site opens Snipr in a new tab
 * with `?from=<its origin>`, hands it the video from browser to browser, and gets the edited file back the
 * same way. Nothing goes through a server, and Snipr never fetches anything from the site.
 *
 * Protocol, version 1 (every message is an object with a `type`, sent with `postMessage`):
 *
 *   Snipr → site   { type: 'snipr:ready', version: 1 }                 Snipr can receive (sent again on reload)
 *   site → Snipr   { type: 'snipr:progress', loaded, total? }           optional, while the site gets the file
 *   site → Snipr   { type: 'snipr:file', file: File, app?: string }     the video; app = the site's name ("Save to …")
 *   site → Snipr   { type: 'snipr:error', message }                     the site could not get the file
 *   Snipr → site   { type: 'snipr:save', file: File }                   the edited video
 *   site → Snipr   { type: 'snipr:save-progress', loaded, total }       optional, while the site stores it
 *   site → Snipr   { type: 'snipr:saved' } | { type: 'snipr:save-error', message }
 *
 * Messages are taken only from the window that opened Snipr and from the origin it named, and are sent only
 * there: a site gets back nothing but the edit of the video it handed over. Files travel as Blobs, which the
 * browser passes by reference (a 1 GB video is not copied in memory).
 */

export type BridgeState =
  | { kind: 'off' }
  /** Waiting for the video. `progress` while the site is still getting it, when it says how far it is. */
  | { kind: 'waiting'; app: string; progress: number | null }
  | { kind: 'error'; app: string; message: string }
  /** The video arrived: exports go back to the site while it is still open. */
  | { kind: 'linked'; app: string }

const FROM_KEY = 'snipr:bridge-from'

let state: BridgeState = { kind: 'off' }
let origin = ''
let pendingFile: File | null = null
const listeners = new Set<() => void>()
/** The save in flight, if any. */
let saving: { resolve: () => void; reject: (e: Error) => void; progress?: (p: number) => void } | null = null

function set(next: BridgeState): void {
  state = next
  for (const l of listeners) l()
}

/** The origin the page was opened for, from the address (then kept for a reload of the tab). */
function readFrom(): string {
  try {
    const url = new URL(location.href)
    const from = url.searchParams.get('from')
    if (from) {
      url.searchParams.delete('from')
      history.replaceState(history.state, '', url.pathname + url.search + url.hash)
      const o = new URL(from).origin
      if (o === from.replace(/\/$/, '') && /^https?:$/.test(new URL(o).protocol)) {
        sessionStorage.setItem(FROM_KEY, o)
        return o
      }
      return ''
    }
    return sessionStorage.getItem(FROM_KEY) ?? ''
  } catch {
    return ''
  }
}

/** A short, plain name for the buttons: the site's own, or its host name. */
function appName(name: unknown): string {
  const clean = typeof name === 'string' ? name.replace(/[^\p{L}\p{N} .'’_-]/gu, '').trim().slice(0, 32) : ''
  return clean || new URL(origin).host
}

function opener(): Window | null {
  const o = window.opener as Window | null
  return o && !o.closed ? o : null
}

function send(message: unknown): boolean {
  const o = opener()
  if (!o) return false
  o.postMessage(message, origin)
  return true
}

function fraction(loaded: unknown, total: unknown): number | null {
  return typeof loaded === 'number' && typeof total === 'number' && total > 0 ? Math.min(1, Math.max(0, loaded / total)) : null
}

function onMessage(e: MessageEvent): void {
  if (e.origin !== origin || e.source !== window.opener) return
  const m = e.data as Record<string, unknown> | null
  if (!m || typeof m !== 'object' || typeof m.type !== 'string') return
  const app = state.kind === 'off' ? new URL(origin).host : state.app
  switch (m.type) {
    case 'snipr:progress':
      if (state.kind === 'waiting') set({ kind: 'waiting', app, progress: fraction(m.loaded, m.total) })
      break
    case 'snipr:file':
      if (m.file instanceof Blob) {
        const file = m.file instanceof File ? m.file : new File([m.file], 'video.mp4', { type: m.file.type })
        pendingFile = file
        set({ kind: 'linked', app: appName(m.app) })
      }
      break
    case 'snipr:error':
      set({ kind: 'error', app, message: typeof m.message === 'string' ? m.message.slice(0, 200) : 'The video could not be sent.' })
      break
    case 'snipr:save-progress':
      saving?.progress?.(fraction(m.loaded, m.total) ?? 0)
      break
    case 'snipr:saved':
      saving?.resolve()
      saving = null
      break
    case 'snipr:save-error':
      saving?.reject(new Error(typeof m.message === 'string' ? m.message.slice(0, 200) : 'it could not be saved'))
      saving = null
      break
  }
}

/** Starts listening when the page was opened by a site that wants to hand over a video. Call once. */
export function startBridge(): void {
  origin = readFrom()
  if (!origin || !window.opener) {
    sessionStorage.removeItem(FROM_KEY)
    return
  }
  window.addEventListener('message', onMessage)
  set({ kind: 'waiting', app: new URL(origin).host, progress: null })
  send({ type: 'snipr:ready', version: 1 })
}

export function bridgeState(): BridgeState {
  return state
}

export function subscribeBridge(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The video the site handed over, once (the editor takes it). */
export function takeBridgeFile(): File | null {
  const f = pendingFile
  pendingFile = null
  return f
}

/** Where an export goes: the site that handed the video over, while its tab is still open. */
export function saveTarget(): string | null {
  return state.kind === 'linked' && opener() ? state.app : null
}

/**
 * Sends the edited video back to the site and waits until the site says it is stored.
 * Rejects when the site is gone or reports an error: the caller then falls back to a download.
 */
export function saveToSite(file: File, onProgress?: (p: number) => void): Promise<void> {
  saving?.reject(new Error('replaced by a newer save'))
  return new Promise((resolve, reject) => {
    saving = { resolve, reject, progress: onProgress }
    if (!send({ type: 'snipr:save', file })) {
      saving = null
      reject(new Error('the tab was closed'))
      return
    }
    // The site closing its tab mid-save would leave us waiting forever.
    const watch = setInterval(() => {
      if (saving?.resolve !== resolve) clearInterval(watch)
      else if (!opener()) {
        clearInterval(watch)
        saving = null
        reject(new Error('the tab was closed'))
      }
    }, 1000)
  })
}

/** Back to the site's tab once the edit is stored there; this tab closes itself (it was opened for this). */
export function returnToSite(): void {
  try {
    opener()?.focus()
  } catch {
    // Some browsers refuse to focus another tab: closing this one shows it anyway.
  }
  window.close()
}
