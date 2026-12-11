import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { LocalVariant } from '../types/batch'
import { syncVariant } from './cloud'

export function useUploads(ownerId: string, items: LocalVariant[], update: Dispatch<SetStateAction<LocalVariant[]>>) {
  const [online, setOnline] = useState(navigator.onLine)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [pass, setPass] = useState(0)
  const attempted = useRef(new Set<string>())
  const active = useRef(false)
  const lifetime = useRef<AbortController | null>(null)
  const pending = items.filter(item => item.pending_upload)

  function retry() {
    attempted.current.clear()
    setPass(v => v + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    const connected = () => { setOnline(true); retry() }
    const offline = () => setOnline(false)
    window.addEventListener('online', connected)
    window.addEventListener('offline', offline)
    return () => {
      controller.abort()
      window.removeEventListener('online', connected)
      window.removeEventListener('offline', offline)
    }
  }, [ownerId])

  // Una sola operación en curso. Las nuevas variantes se suman mientras el Worker sigue dibujando.
  useEffect(() => {
    const signal = lifetime.current?.signal
    if (!online || !signal || signal.aborted || active.current) return
    const item = pending.reverse().find(entry => !attempted.current.has(entry.id))
    if (!item) return
    const { id } = item
    active.current = true
    attempted.current.add(id)
    setBusy(true)
    syncVariant(ownerId, id, signal).then(path => {
      if (signal.aborted) return
      update(previous => path
        ? previous.map(v => v.id === id ? { ...v, pending_upload: false, storage_path: path } : v)
        : previous.filter(v => v.id !== id))
      setRevision(value => value + 1)
    }).catch(() => {
      // El PNG y pending_upload ya se guardaron juntos. Continuar con el resto de la cola.
    }).finally(() => {
      active.current = false
      if (!signal.aborted) {
        setBusy(false)
        setPass(value => value + 1)
      }
    })
  }, [ownerId, online, items, pass, update])

  return { pending: pending.length, online, busy, revision, retry }
}
