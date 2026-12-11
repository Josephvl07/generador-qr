import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { clearPasswordLink, currentStorage, matchesPasswordLink, rememberSession, supabase } from './supabase'

export type Access =
  | { status: 'checking' }
  | { status: 'signedOut'; message?: string }
  | { status: 'owner'; email: string; ownerId: string; setup: boolean }

const networkError = 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.'
const checkError = 'No se pudo verificar el acceso. Vuelve a intentarlo.'
const offlineKey = 'generador-qr:verified'
const setupKey = 'generador-qr:password-setup'

export async function getSession(): Promise<Session | null> {
  if (!supabase) return null
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session
}

export async function setInitialPassword(password: string) {
  if (!supabase) return checkError
  try {
    const { error } = await supabase.auth.updateUser({ password })
    if (!error) {
      clearPasswordLink()
      sessionStorage.removeItem(setupKey)
      return
    }
    if (error.status === 422) return 'Prueba con una contraseña nueva y más larga.'
    return 'No se pudo guardar la contraseña. Solicita un nuevo enlace de acceso.'
  } catch { return networkError }
}

export async function requestPasswordLink(email: string) {
  if (!supabase) return checkError
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: new URL('/', location.origin).href,
    })
    if (!error) return
    if (error.status === 429) return 'Se alcanzó el límite de correos. Revisa el mensaje más reciente o inténtalo más tarde.'
    return networkError
  } catch { return networkError }
}

export function expireSession() {
  window.dispatchEvent(new Event('qr:session-expired'))
}

// La autorización local queda vinculada al token que pasó RLS y a su vencimiento.
async function fingerprint(session: Session) {
  const identity = [session.access_token, session.user.id, session.user.email, session.expires_at]
  const bytes = new TextEncoder().encode(JSON.stringify(identity))
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join('-')
}

export async function signIn(email: string, password: string, remember: boolean) {
  if (!supabase) return 'Falta configurar Supabase. Revisa las variables de entorno del proyecto.'
  try {
    rememberSession(remember)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (!error) return
    if (error.status === 429) return 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.'
    if (!error.status || error.status >= 500) return networkError
    return 'Correo o contraseña incorrectos. Revisa tus datos.'
  } catch {
    return networkError
  }
}

export async function signOut() {
  if (!supabase) return
  try {
    // Cerrar la sesión de este dispositivo no debe desconectar el celular.
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (!error) return
  } catch {
    // Se conserva el aviso hasta que el usuario vuelva a intentar cerrar la sesión.
  }
  return 'No se pudo cerrar la sesión. Comprueba tu conexión e inténtalo de nuevo.'
}

export function useAccess(): Access {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [ownerId, setOwnerId] = useState<string>()
  const [setup, setSetup] = useState(false)
  const [message, setMessage] = useState<string>()

  useEffect(() => {
    if (!supabase) return
    // INITIAL_SESSION también cubre el arranque sin credenciales guardadas.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (next) setMessage(undefined)
      else {
        setOwnerId(undefined)
        sessionStorage.removeItem(setupKey)
        setSetup(false)
        currentStorage().removeItem(offlineKey)
      }
    })
    const expire = () => {
      setOwnerId(undefined)
      currentStorage().removeItem(offlineKey)
      setMessage('Tu sesión caducó. Vuelve a iniciar sesión.')
      void signOut()
    }
    window.addEventListener('qr:session-expired', expire)
    return () => {
      window.removeEventListener('qr:session-expired', expire)
      data.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const client = supabase
    if (!client || !session) return
    const controller = new AbortController()
    const { user } = session

    const verify = async () => {
      try {
        const signature = await fingerprint(session)
        if (controller.signal.aborted) return
        if (!navigator.onLine) {
          if (session.expires_at && session.expires_at * 1000 > Date.now() &&
              currentStorage().getItem(offlineKey) === signature) {
            setSetup(sessionStorage.getItem(setupKey) === signature)
            setOwnerId(user.id)
            setMessage(undefined)
          } else {
            setMessage('Conéctate para validar la sesión antes de trabajar sin conexión.')
          }
          return
        }
        // La política RLS decide si la sesión puede ver el registro del propietario.
        const { data, error, status } = await client.from('qr_owner')
          .select('user_id')
          .abortSignal(controller.signal)
          .maybeSingle()
        if (controller.signal.aborted) return
        if (error) {
          setMessage(checkError)
          // Un corte de red debe ocultar el contenido sin borrar la sesión guardada.
          if (status === 401 || status === 403) {
            currentStorage().removeItem(offlineKey)
            void signOut()
          }
          return
        }
        if (data && data.user_id === user.id && user.email) {
          setMessage(undefined)
          if (matchesPasswordLink(session.access_token)) sessionStorage.setItem(setupKey, signature)
          setSetup(sessionStorage.getItem(setupKey) === signature)
          currentStorage().setItem(offlineKey, signature)
          setOwnerId(user.id)
          return
        }
        currentStorage().removeItem(offlineKey)
        setMessage('Esta cuenta no tiene acceso al generador.')
        void signOut()
      } catch {
        if (!controller.signal.aborted) setMessage(networkError)
      }
    }
    void verify()
    const recheck = () => { void verify() }
    window.addEventListener('online', recheck)
    const expiration = session.expires_at && window.setTimeout(() => {
      setOwnerId(undefined)
      setMessage('Tu sesión caducó. Conéctate y vuelve a iniciar sesión.')
      currentStorage().removeItem(offlineKey)
    }, Math.max(0, session.expires_at * 1000 - Date.now()))
    return () => {
      controller.abort()
      window.removeEventListener('online', recheck)
      clearTimeout(expiration)
    }
  }, [session])

  if (!supabase) return { status: 'signedOut', message: 'Falta configurar Supabase. Revisa las variables de entorno del proyecto.' }
  if (session === null || message) return { status: 'signedOut', message }
  if (!session?.user.email || ownerId !== session.user.id) return { status: 'checking' }
  return { status: 'owner', email: session.user.email, ownerId: session.user.id, setup }
}
