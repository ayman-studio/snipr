import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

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

/**
 * The publisher's details on /legal/ and /privacy/ (name, SIREN, address, phone) are not in the repository:
 * they are filled in at build time from SNIPR_LEGAL_NAME, SNIPR_LEGAL_SIREN, SNIPR_LEGAL_ADDRESS and
 * SNIPR_LEGAL_PHONE (in .env.local, or GitHub variables for the deploy workflow, which refuses to deploy
 * without them). Without them the pages say "not set". They never reach the scripts of the site.
 */
function legalDetails(mode: string): Plugin {
  const env = { ...loadEnv(mode, process.cwd(), 'SNIPR_LEGAL_'), ...process.env }
  const escape = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const value = (key: string) => escape(env[`SNIPR_LEGAL_${key}`]?.trim() || '(not set)')
  const phone = env.SNIPR_LEGAL_PHONE?.trim()
  const fields: Record<string, string> = {
    name: value('NAME'),
    siren: value('SIREN'),
    address: value('ADDRESS'),
    phone: phone ? `<a href="tel:${escape(phone.replace(/[^\d+]/g, ''))}">${escape(phone)}</a>` : '(not set)',
  }
  return {
    name: 'snipr:legal-details',
    transformIndexHtml: (html) => html.replace(/\{\{legal\.(\w+)\}\}/g, (all, key: string) => fields[key] ?? all),
  }
}

// https://vite.dev/config/
export default defineConfig(({ isSsrBuild, mode }) => ({
  plugins: [react(), ortWasmFromCdn(), legalDetails(mode)],
  worker: { format: 'es', plugins: () => [ortWasmFromCdn()] },
  // Mediabunny is only reached from the editors and the media workers, which load after the first page. Left
  // to be found then, the dev server would bundle it on the first dropped video and reload the page, losing it.
  optimizeDeps: { include: ['mediabunny'] },
  // Shown in the info bar under the import box.
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_UPDATED__: JSON.stringify(lastUpdate()),
  },
  // `vite build --ssr src/prerender.tsx` (see scripts/prerender.mjs) only builds the prerender entry.
  build: isSsrBuild
    ? {}
    : {
        rollupOptions: {
          // The editor, plus two plain pages linked from the footer: /legal/ and /privacy/.
          input: {
            main: fileURLToPath(new URL('./index.html', import.meta.url)),
            legal: fileURLToPath(new URL('./legal/index.html', import.meta.url)),
            privacy: fileURLToPath(new URL('./privacy/index.html', import.meta.url)),
          },
        },
      },
}))
