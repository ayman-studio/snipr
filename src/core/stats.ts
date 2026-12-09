/**
 * Anonymous usage counters: how many visits, how many videos cut. Each one is a bare "+1" sent to a
 * small counting service (a Cloudflare Worker). Nothing about the visitor or the video is sent: no
 * cookie, no identifier, no file name, no size, no duration.
 *
 * The service address comes from VITE_STATS_URL (BASE, no trailing slash). When it is not set, nothing
 * is sent and the counters are not shown. The service must offer:
 * - `GET BASE` → 200, JSON `{ "visits": 1234, "cuts": 567 }`;
 * - `POST BASE/visit` and `POST BASE/cut` → +1, no body, answered with 200 or 204;
 * - `Access-Control-Allow-Origin` for https://snipr.video (and http://localhost:5173 in dev).
 * A visit is counted once per tab, after the first render; a cut when an export is downloaded.
 */

const base = (import.meta.env.VITE_STATS_URL as string | undefined)?.trim().replace(/\/+$/, '')
const VISIT_KEY = 'snipr:visit-counted'

export const statsEnabled = Boolean(base)

export interface Totals {
  visits: number
  cuts: number
}

let visit: Promise<void> = Promise.resolve()

function post(event: 'visit' | 'cut'): Promise<void> {
  if (!base) return Promise.resolve()
  // No body and no custom header: a "simple" request, so the browser sends no CORS preflight.
  return fetch(`${base}/${event}`, { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).then(
    () => {},
    () => {},
  )
}

/**
 * Counts this visit, once per tab session: reloading the page does not count again. Call it at
 * startup: the request itself waits a moment, so it never competes with the first paint.
 */
export function countVisit(): void {
  if (!base) return
  visit = new Promise<void>((resolve) => setTimeout(resolve, 1200)).then(() => {
    try {
      if (sessionStorage.getItem(VISIT_KEY)) return
      sessionStorage.setItem(VISIT_KEY, '1')
    } catch {
      // Storage blocked: count anyway.
    }
    return post('visit')
  })
}

/** Counts one exported video. */
export function countCut(): void {
  void post('cut')
}

/** The totals to show, or null when there is no service or it does not answer. */
export async function readTotals(): Promise<Totals | null> {
  if (!base) return null
  await visit
  try {
    const response = await fetch(base, { credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) return null
    const data: unknown = await response.json()
    const { visits, cuts } = data as Partial<Totals>
    if (typeof visits !== 'number' || typeof cuts !== 'number') return null
    return { visits, cuts }
  } catch {
    return null
  }
}
