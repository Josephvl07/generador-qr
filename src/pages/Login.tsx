import { useState, type FormEvent } from 'react'
import { Check, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from 'lucide-react'
import { requestPasswordLink, setInitialPassword, signIn } from '../lib/auth'

type LoginProps = {
  checking: boolean
  message?: string
  invited?: string
  expired: boolean
  onConfigured: () => void
}

export function Login({ checking, message, invited, expired, onConfigured }: LoginProps) {
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const [recover, setRecover] = useState(false)
  const [sent, setSent] = useState(false)
  const requesting = !invited && (expired || recover)
  const busy = pending || checking
  const notice = error || message
  const VisibilityIcon = visible ? EyeOff : Eye

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError(undefined)
    if (requesting) {
      const problem = await requestPasswordLink(String(form.get('email')))
      setPending(false)
      setError(problem)
      setSent(!problem)
      return
    }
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
      <h1 id="page-title">{invited ? 'Crea tu contraseña' : sent ? 'Revisa tu correo'
        : requesting ? 'Solicita un enlace' : 'Bienvenido'}</h1>
      <p className="intro">{invited ? 'Elige una contraseña para Generador QR. Usarás esta contraseña para entrar desde tus dispositivos.'
        : sent ? 'Si tu cuenta está autorizada, recibirás un correo de Supabase. Abre el enlace más reciente en este equipo y guarda tu contraseña.'
        : requesting ? (expired ? 'El enlace ya se usó, venció o es inválido. Escribe tu correo para recibir uno nuevo.'
          : 'Escribe el correo de tu invitación. Te enviaremos un enlace para crear o cambiar tu contraseña.')
        : location.hash === '#portadas' ? 'Inicia sesión para ver tus portadas de afterlive.'
        : location.hash === '#disenador' ? 'Inicia sesión para abrir el Diseñador QR.'
        : location.hash === '#v2' ? 'Inicia sesión para abrir V2.'
        : 'Inicia sesión para acceder al generador.'}</p>

      {!sent && <form onSubmit={submit} onChange={() => setError(undefined)} aria-busy={busy}>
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

        {!requesting && <div className="field">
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
        </div>}

        {!requesting && !invited && <label className="remember relative flex w-fit cursor-pointer items-center gap-2.5">
          <input className="peer sr-only" name="remember" type="checkbox" defaultChecked />
          <span className="check-box grid place-items-center" aria-hidden="true">
            <Check size={13} strokeWidth={3} />
          </span>
          Mantener la sesión iniciada
        </label>}

        {notice && !busy && <p className="alert" role="alert">{notice}</p>}
        <button className="primary-button" type="submit" disabled={busy}>
          {busy && <LoaderCircle className="motion-safe:animate-spin" size={19} aria-hidden="true" />}
          {busy ? 'Verificando…' : invited ? 'Guardar contraseña' : requesting ? 'Enviar enlace' : 'Iniciar sesión'}
        </button>
      </form>}
      {!invited && <button className="password-link" type="button" disabled={busy} onClick={() => {
        setError(undefined)
        setSent(false)
        setVisible(false)
        setRecover(!requesting)
        if (expired) onConfigured()
      }}>{requesting ? 'Volver a iniciar sesión' : 'Crear o recuperar contraseña'}</button>}
    </>
  )
}
