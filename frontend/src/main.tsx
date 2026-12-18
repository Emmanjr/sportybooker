import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import './index.css'
import { OptionsProvider } from './lib/options'
import { ToastProvider } from './lib/toast'

// Hash routes (#/build, #/history...) keep the server simple: it only ever serves index.html.
createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <HashRouter>
      <OptionsProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </OptionsProvider>
    </HashRouter>
  </StrictMode>,
)
