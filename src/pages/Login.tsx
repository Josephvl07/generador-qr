import { useState, type FormEvent } from 'react'
import { Check, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from 'lucide-react'
import { setInitialPassword, signIn } from '../lib/auth'

type LoginProps = {
  checking: boolean
  message?: string
  invited?: string
  onConfigured: () => void
}

export function Login({ checking, message, invited, onConfigured }: LoginProps) {
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const busy = pending || checking
  const notice = error || message
  const VisibilityIcon = visible ? EyeOff : Eye

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError(undefined)
    const result = invited ? await setInitialPassword(String(form.get('password'))) : await signIn(
      String(form.get('email')),
      String(form.get('password')),
      form.has('remember'),
    )
    setError(result)
    setPending(false)
    if (!result) onConfigured()
  }

  return (
    <>
      <h1 id="page-title">{invited ? 'Crea tu contraseña' : 'Bienvenido'}</h1>
      <p className="intro">{invited ? 'Usarás esta contraseña para entrar desde tus dispositivos.'
        : 'Inicia sesión para acceder al generador.'}</p>

      <form onSubmit={submit} onChange={() => setError(undefined)} aria-busy={busy}>
        <div className="field">
          <label htmlFor="email">Correo electrónico</label>
          <div className="input-shell flex items-center">
            <Mail size={20} aria-hidden="true" />
            <input key={invited ?? 'login'} readOnly={!!invited} defaultValue={invited}
              id="email" name="email" type="email" autoComplete="username"
              autoCapitalize="none" spellCheck={false} placeholder="tu@correo.com" required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="password">Contraseña</label>
          <div className="input-shell flex items-center">
            <LockKeyhole size={20} aria-hidden="true" />
            <input
              id="password" name="password" type={visible ? 'text' : 'password'}
              autoComplete={invited ? 'new-password' : 'current-password'} placeholder="••••••••" required
            />
            <button
              type="button" className="visibility grid place-items-center"
              onClick={() => setVisible(!visible)} aria-controls="password"
              aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              <VisibilityIcon size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        {!invited && <label className="remember relative flex w-fit cursor-pointer items-center gap-2.5">
          <input className="peer sr-only" name="remember" type="checkbox" defaultChecked />
          <span className="check-box grid place-items-center" aria-hidden="true">
            <Check size={13} strokeWidth={3} />
          </span>
          Mantener la sesión iniciada
        </label>}

        {notice && !busy && <p className="alert" role="alert">{notice}</p>}
        <button className="primary-button" type="submit" disabled={busy}>
          {busy && <LoaderCircle className="motion-safe:animate-spin" size={19} aria-hidden="true" />}
          {busy ? 'Verificando…' : invited ? 'Guardar contraseña' : 'Iniciar sesión'}
        </button>
      </form>
    </>
  )
}
