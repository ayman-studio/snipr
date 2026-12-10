/** Version from package.json, set by vite.config.ts. */
declare const __APP_VERSION__: string
/** ISO date of the last commit, set by vite.config.ts. */
declare const __APP_UPDATED__: string

/** Files dropped before the app started, kept by public/drop-guard.js. */
interface Window {
  sniprDrop?: { files: File[] | null; ready: boolean }
}
