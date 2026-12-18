import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import '@fontsource/inter-tight/latin-600.css'
import '@fontsource/inter-tight/latin-700.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-600.css'
import './index.css'
import './design.css'
import { OptionsProvider } from './lib/options'
import { StatusProvider } from './lib/status'
import { ToastProvider } from './lib/toast'

// Hash routes (#/predictions, #/match/<id>...) keep the server simple: it only ever serves index.html.
createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <HashRouter>
      <OptionsProvider>
        <ToastProvider>
          <StatusProvider>
            <App />
          </StatusProvider>
        </ToastProvider>
      </OptionsProvider>
    </HashRouter>
  </StrictMode>,
)
