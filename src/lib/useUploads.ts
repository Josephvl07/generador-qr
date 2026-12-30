import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { LocalVariant } from '../types/batch'
import { completeFirst, syncVariant } from './cloud'

export function useUploads(ownerId: string, items: LocalVariant[], update: Dispatch<SetStateAction<LocalVariant[]>>, running = false) {
  const [online, setOnline] = useState(navigator.onLine)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [pass, setPass] = useState(0)
  const attempted = useRef(new Set<string>())
  const active = useRef(false)
  const lifetime = useRef<AbortController | null>(null)
  const pending = items.filter(item => item.pending_upload)
  const incomplete = running || pending.length ? [] : items.filter(first =>
    first.index === 1 && first.owner_id === ownerId && first.storage_path && first.min_hamming_distance === null &&
    items.some(other => other.batchId === first.batchId && other.id !== first.id))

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
    const upload = pending.reverse().find(entry => !attempted.current.has(entry.id))
    const item = upload ?? incomplete.find(entry => !attempted.current.has('distance-' + entry.id))
    if (!item) return
    const { id } = item
    active.current = true
    attempted.current.add(upload ? id : 'distance-' + id)
    setBusy(true)
    const task = upload
      ? syncVariant(ownerId, id, signal).then(path => path
        ? { pending_upload: false, storage_path: path, filename:path.split('/').pop()! } : null)
      : completeFirst(ownerId, item, items, signal)
    task.then(changes => {
      if (signal.aborted) return
      update(previous => changes
        ? previous.map(v => v.id === id ? { ...v, ...changes } : v)
        : previous.filter(v => v.id !== id))
      setRevision(value => value + 1)
    }).catch(() => {
      // El PNG pendiente o la distancia nula permanecen en IndexedDB para reintentar.
    }).finally(() => {
      active.current = false
      if (!signal.aborted) {
        setBusy(false)
        setPass(value => value + 1)
      }
    })
  }, [ownerId, online, items, pass, update, running])

  return { pending: pending.length + incomplete.length, online, busy, revision, retry }
}
