import { useEffect, useLayoutEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

const key = 'generador-qr:theme'
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')

function savedTheme() {
  try {
    const value = localStorage.getItem(key)
    if (value === 'light' || value === 'dark') return value
  } catch { /* La preferencia sigue disponible en memoria si el navegador bloquea el almacenamiento. */ }
  return null
}

export function useTheme() {
  const [preference, setPreference] = useState(savedTheme)
  const [systemDark, setSystemDark] = useState(systemTheme.matches)
  const dark = preference ? preference === 'dark' : systemDark

  useEffect(() => {
    const followSystem = () => setSystemDark(systemTheme.matches)
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setPreference(savedTheme())
    }
    systemTheme.addEventListener('change', followSystem)
    window.addEventListener('storage', sync)
    return () => {
      systemTheme.removeEventListener('change', followSystem)
      window.removeEventListener('storage', sync)
    }
  }, [])

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#181715' : '#ffffff')
  }, [dark])

  function toggle() {
    const next = dark ? 'light' : 'dark'
    setPreference(next)
    try { localStorage.setItem(key, next) } catch { /* Modo privado sin persistencia. */ }
  }

  return { dark, toggle }
}

export function ThemeToggle({ dark, toggle }: ReturnType<typeof useTheme>) {
  const Icon = dark ? Sun : Moon
  const label = dark ? 'Activar modo claro' : 'Activar modo oscuro'
  return (
    <button type="button" className="theme-toggle" onClick={toggle} title={label} aria-label={label}>
      <Icon size={18} strokeWidth={1.85} aria-hidden="true" />
      <span>{dark ? 'Modo claro' : 'Modo oscuro'}</span>
    </button>
  )
}
