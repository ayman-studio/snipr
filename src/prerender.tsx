// Build time only (scripts/prerender.mjs, run by `npm run build`): renders the home page to HTML, as the
// browser shows it before any script runs. Never part of the site's own bundle.
import { prerenderToNodeStream } from 'react-dom/static'
import { App } from './App'

export { FAQ } from './ui/home/faq'

export async function render(): Promise<string> {
  const { prelude } = await prerenderToNodeStream(<App />)
  let html = ''
  for await (const chunk of prelude) html += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
  return html
}
