import { createClient, type SupportedStorage } from '@supabase/supabase-js'
import type { Database } from '../types/database'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
const fragment = new URLSearchParams(location.hash.slice(1))
export const invitation = fragment.get('type') === 'invite' && fragment.has('access_token')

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
      detectSessionInUrl: invitation,
    },
  })
}

export const supabase = connect()
