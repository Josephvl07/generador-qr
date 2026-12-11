import { lazy, Suspense, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Artwork } from './components/Artwork'
import { useAccess } from './lib/auth'
import { invitation } from './lib/supabase'
import { Login } from './pages/Login'

const Generador = lazy(() => import('./pages/Generador'))

export function App() {
  const access = useAccess()
  const [needsPassword, setNeedsPassword] = useState(invitation)

  if (access.status === 'owner' && !needsPassword) {
    return (
      <Suspense fallback={<p className="grid min-h-svh place-items-center" role="status">Abriendo generador…</p>}>
        <Generador key={access.ownerId} email={access.email} ownerId={access.ownerId} />
      </Suspense>
    )
  }

  return (
    <main className="auth-layout">
      <section className="entry-panel" aria-labelledby="page-title">
        <div className="brand flex items-center gap-3">
          <img src="/marca.svg" alt="" width="36" height="36" />
          <span>Generador QR</span>
        </div>

        <div className="entry-content w-full">
          <Login checking={access.status === 'checking'} message={access.status === 'signedOut' ? access.message : undefined}
            invited={access.status === 'owner' && needsPassword ? access.email : undefined}
            onConfigured={() => setNeedsPassword(false)} />
        </div>

        <div className="private-label flex items-center gap-2 text-sm">
          <ShieldCheck size={17} strokeWidth={1.75} aria-hidden="true" />
          Acceso privado
        </div>
      </section>
      <Artwork />
    </main>
  )
}
