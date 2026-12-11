import { createClient, type SupportedStorage } from '@supabase/supabase-js'
import type { Database } from '../types/database'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
const fragment = new URLSearchParams(location.hash.slice(1))
const type = fragment.get('type')
export const passwordLink = (type === 'invite' || type === 'recovery') &&
  !!fragment.get('access_token') && !!fragment.get('refresh_token')
export const rejectedLink = fragment.has('error') || fragment.has('error_code') ||
  ((type === 'invite' || type === 'recovery') && !passwordLink)
if (rejectedLink) history.replaceState(history.state, '', location.pathname + location.search)

// Una sesión antigua puede seguir activa aunque Supabase haya rechazado el enlace.
export function matchesPasswordLink(accessToken: string) {
  return passwordLink && fragment.get('access_token') === accessToken
}

export function clearPasswordLink() {
  fragment.delete('access_token')
  fragment.delete('refresh_token')
}

// Supabase gestiona los tokens. La preferencia de esta pestaña decide dónde se guardan.
const tabOnly = 'generador-qr:tab-only'
export function rememberSession(remember: boolean) {
  if (remember) sessionStorage.removeItem(tabOnly)
  else sessionStorage.setItem(tabOnly, '1')
}

export function currentStorage() {
  return sessionStorage.getItem(tabOnly) ? sessionStorage : localStorage
}

const storage: SupportedStorage = {
  getItem: (name) => currentStorage().getItem(name),
  setItem: (name, value) => currentStorage().setItem(name, value),
  removeItem: (name) => currentStorage().removeItem(name),
}

function connect() {
  if (!key || !url || !URL.canParse(url)) return null
  const { protocol, hostname } = new URL(url)
  if (protocol !== 'https:' && !(protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname))) {
    return null
  }
  return createClient<Database>(url, key, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: passwordLink,
    },
  })
}

export const supabase = connect()
