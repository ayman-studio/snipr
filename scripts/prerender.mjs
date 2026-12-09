// Run by `npm run build`, after vite has built dist/ and the prerender entry (dist-ssr/, see
// src/prerender.tsx). Writes the home page, as React renders it before any script has run, into
// dist/index.html: search engines, link previews and AI crawlers read the text without running the
// app, and the headline shows before the scripts are loaded. The app then takes that page over
// (hydrateRoot in src/main.tsx). Also writes the FAQ into the page's structured data.
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const page = join(root, 'dist', 'index.html')
const ssr = join(root, 'dist-ssr')

// What the app reads from the browser while it starts, as a first visit sees it: nothing saved, no
// reduced motion, no touch screen. Everything else only runs in effects, which a prerender never runs.
const memory = () => {
  const items = new Map()
  return {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, String(v)),
    removeItem: (k) => items.delete(k),
    clear: () => items.clear(),
    key: (i) => [...items.keys()][i] ?? null,
    get length() {
      return items.size
    },
  }
}
globalThis.window = globalThis
globalThis.location = new URL('https://snipr.video/')
globalThis.localStorage = memory()
globalThis.sessionStorage = memory()
globalThis.matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}

const { render, FAQ } = await import(pathToFileURL(join(ssr, 'prerender.js')).href)
const html = await render()

const faq = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQ.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
}
// `<` is escaped so that no answer can ever close the script element.
const jsonLd = `<script type="application/ld+json">${JSON.stringify(faq).replace(/</g, '\\u003c')}</script>`

let out = readFileSync(page, 'utf8')
if (!out.includes('<div id="root"></div>')) throw new Error('dist/index.html: no empty <div id="root"></div> to fill')
out = out.replace('<div id="root"></div>', () => `<div id="root">${html}</div>`).replace('</head>', () => `    ${jsonLd}\n  </head>`)
writeFileSync(page, out)
rmSync(ssr, { recursive: true, force: true })
console.log(`Home page prerendered into dist/index.html (${Math.round(html.length / 1024)} kB of HTML).`)
