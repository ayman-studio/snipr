// Downloads Clash Display (the headline font) from Fontshare into public/fonts/.
//
// The font is free to use and to self-host, but its license (ITF Free Font License) does not allow
// redistributing the font files, which includes putting them in a public repository. So the files are
// not committed (public/fonts/ is ignored by git): this script fetches the official file after
// `npm install`, and again before `dev` and `build` if it is missing. Without the file the site still
// works, the headline simply falls back to Geist.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CSS_URL = 'https://api.fontshare.com/v2/css?f[]=clash-display@1&display=swap'
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'fonts', 'ClashDisplay-Variable.woff2')

if (existsSync(target) && !process.argv.includes('--force')) process.exit(0)

try {
  const css = await (await fetch(CSS_URL)).text()
  const match = css.match(/url\('([^']+\.woff2)'\)/)
  if (!match) throw new Error('no woff2 file in the Fontshare stylesheet')
  const response = await fetch(new URL(match[1], 'https://cdn.fontshare.com'))
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error('not a woff2 file')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, bytes)
  console.log(`Clash Display downloaded from Fontshare (${Math.round(bytes.length / 1024)} kB).`)
} catch (error) {
  // Never fail an install or a build for a font.
  console.warn(`Could not download Clash Display (${error.message}). The headline will use the fallback font.`)
}
