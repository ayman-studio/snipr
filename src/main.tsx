import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { App } from './App'
import { bootAccount } from './core/account'
import { bridgeState, startBridge } from './core/bridge'
import { wasOpen } from './core/projectSave'
import { countVisit } from './core/stats'
import { loadEditors } from './ui/loadEditors'
import './styles.css'

// Opened by another site to edit one of its videos ("Edit in Snipr"): get ready to receive it.
startBridge()

// No StrictMode: the player and the timeline own DOM and media resources that must be created once.
// The home page comes prerendered at build time (scripts/prerender.mjs), so that its text is in the HTML for
// search engines and link previews, and the headline shows before any script has run. React takes that
// page over as it is. When something else opens first (a reload in the advanced editor, a video sent by
// another site), the prerendered page is dropped and the app starts from scratch.
const root = document.getElementById('root')!
if (root.firstElementChild && !wasOpen() && bridgeState().kind === 'off') hydrateRoot(root, <App />)
else {
  root.replaceChildren()
  createRoot(root).render(<App />)
}

// Snipr Pro: a sign-in link or a return from Stripe in the address (does nothing unless the Pro backend is configured).
void bootAccount()

// Anonymous visit counter (does nothing unless a counting service is configured).
countVisit()

// The editors are fetched once the page is up and the browser is idle, so that a dropped video opens at once.
addEventListener('load', () => {
  const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 1500))
  idle(() => void loadEditors().catch(() => undefined), { timeout: 4000 })
})
