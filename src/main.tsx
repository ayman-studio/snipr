import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { countVisit } from './core/stats'
import './styles.css'

// No StrictMode: the player and the timeline own DOM and media resources that must be created once.
createRoot(document.getElementById('root')!).render(<App />)

// Anonymous visit counter (does nothing unless a counting service is configured).
countVisit()
