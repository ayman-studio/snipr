import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { bootAccount } from './core/account'
import { startBridge } from './core/bridge'
import { countVisit } from './core/stats'
import './styles.css'

// Opened by another site to edit one of its videos ("Edit in Snipr"): get ready to receive it.
startBridge()

// No StrictMode: the player and the timeline own DOM and media resources that must be created once.
createRoot(document.getElementById('root')!).render(<App />)

// Snipr Pro: a sign-in link or a return from Stripe in the address (does nothing unless the Pro backend is configured).
void bootAccount()

// Anonymous visit counter (does nothing unless a counting service is configured).
countVisit()
