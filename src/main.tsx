import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans'
import './styles.css'
import { App } from './App'

// Acceso directo con su propia ruta en Pages, incluso con la caché de versiones anteriores.
if (['/portadas','/portadas/','/portadas/index.html'].includes(location.pathname) && !location.hash) {
  history.replaceState(history.state, '', '/' + location.search + '#portadas')
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/offline.js', { updateViaCache: 'none' }).catch(() => {
    console.warn('No se pudo preparar la reapertura sin conexión.')
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
