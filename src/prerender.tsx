// Build time only (scripts/prerender.mjs, run by `npm run build`): renders the home page to HTML, as the
// browser shows it before any script runs. Never part of the site's own bundle.
import { prerenderToNodeStream } from 'react-dom/static'
import { App } from './App'

export { FAQ } from './ui/home/faq'

async function once(): Promise<string> {
  // No size limit per part: React would otherwise write a large part (the sections) apart, with an inline script.
  const { prelude } = await prerenderToNodeStream(<App />, { progressiveChunkSize: Number.POSITIVE_INFINITY })
  let html = ''
  for await (const chunk of prelude) html += typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
  return html
}

/**
 * Renders twice: the first pass loads the lazy parts of the page (the sections under the hero), so that
 * the second one finds them ready and writes plain HTML. A part written apart would come with a small
 * inline script to swap it in, which the site's CSP blocks (script-src 'self'): the build stops if so.
 */
export async function render(): Promise<string> {
  await once()
  const html = await once()
  if (html.includes('<script')) throw new Error('prerender: the home page still has an inline script (a part was still loading)')
  return html
}
