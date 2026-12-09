import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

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

const ortVersion = (JSON.parse(readFileSync(new URL('./node_modules/onnxruntime-web/package.json', import.meta.url), 'utf8')) as { version: string }).version

/**
 * The speech model's runtime (onnxruntime-web, used by transformers.js for auto subtitles) points at its
 * 27 MB .wasm next to itself, which vite would copy into dist/: too big for Cloudflare (25 MiB per file).
 * It is loaded from the jsDelivr CDN instead, the same file transformers.js asks for by default, and only
 * once someone makes subtitles.
 */
function ortWasmFromCdn(): Plugin {
  return {
    name: 'snipr:ort-wasm-from-cdn',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('onnxruntime-web') || !code.includes('.wasm"')) return null
      const out = code.replace(
        /new URL\("(ort-wasm[\w.-]*\.wasm)",\s*import\.meta\.url\)/g,
        (_, file: string) => `new URL("https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/${file}")`,
      )
      return out === code ? null : { code: out, map: null }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), ortWasmFromCdn()],
  worker: { format: 'es', plugins: () => [ortWasmFromCdn()] },
  // Shown in the info bar under the import box.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_UPDATED__: JSON.stringify(lastUpdate()),
  },
  build: {
    rollupOptions: {
      // The editor, plus two plain pages linked from the footer: /legal/ and /privacy/.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        legal: fileURLToPath(new URL('./legal/index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('./privacy/index.html', import.meta.url)),
      },
    },
  },
})
