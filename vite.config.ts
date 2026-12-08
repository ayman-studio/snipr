import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/** When the site last changed: the date of the last commit, or now when git is not there. */
function lastUpdate(): string {
  try {
    const date = execSync('git -c safe.directory=* log -1 --format=%cI', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    if (date) return date
  } catch {
    // Not a git checkout: fall through.
  }
  return new Date().toISOString()
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Shown in the info bar under the import box.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_UPDATED__: JSON.stringify(lastUpdate()),
  },
})
