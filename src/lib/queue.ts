import { useEffect, useRef, useState } from 'react'
import type { Database } from '../types/database'
import { check, clientFor, cloudImage, type CloudRow } from './cloud'

export type QueueEvent = {
  generation_id: string
  background_name: string
  categoria: string | null
  level: string
  consumed_at: string
  label: string | null
}
export type QueueItem = { row: CloudRow; index: number; filename: string; eligible: boolean }
export type QueueSession = { id: string; created_at: string; expires_at: string; items: QueueItem[] }
export type QueueSnapshot = {
  now: string
  available: number
  reserved: number
  today: number
  days: { date: string; count: number }[]
  next: CloudRow | null
  upcoming: CloudRow[]
  sessions: QueueSession[]
  recent: QueueEvent[]
}

type Args = Database['public']['Functions']['qr_publication_queue']['Args']
class QueueError extends Error {}

async function request(owner: string, args: Omit<Args,'p_zone'>) {
  const client = await clientFor(owner)
  const p_zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const { data, error, status } = await client.rpc('qr_publication_queue', { ...args, p_zone })
  if (error?.code === 'P0001') {
    throw new QueueError('La cola ha cambiado o la reserva ya caducó. Revisa la siguiente variante disponible.')
  }
  check(error, status)
  if (!data || typeof data !== 'object') throw new Error('Respuesta de cola incompleta.')
  return data as QueueSnapshot & { plan?: CloudRow[] }
}

export function usePublicationQueue(owner: string, revision: number) {
  const [data, setData] = useState<QueueSnapshot>()
  const [progress, setProgress] = useState<{ current: number; total: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [reload, setReload] = useState(0)
  const refresh = () => setReload(v => v + 1)
  const writing = useRef(false)
  const sequence = useRef(0)
  const mounted = useRef(false)
  const deferred = useRef(false)

  useEffect(() => {
    mounted.current = true
    const wake = () => { if (!document.hidden) refresh() }
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    const timer = window.setInterval(wake, 60_000)
    return () => {
      mounted.current = false
      clearInterval(timer)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [owner])

  useEffect(() => {
    if (writing.current) { deferred.current = true; return }
    const id = ++sequence.current
    request(owner, { p_action: 'status' }).then(state => {
      if (id === sequence.current) {
        setData(state)
        setError('')
      }
    }).catch(() => {
      if (id === sequence.current) setError('No se pudo actualizar la cola. Comprueba tu conexión y vuelve a intentarlo.')
    })
    return () => { sequence.current++ }
  }, [owner, revision, reload])

  useEffect(() => {
    if (!data?.sessions.length) return
    const expiry = Math.min(...data.sessions.map(item => Date.parse(item.expires_at)))
    // Calcular el tiempo restante con el reloj del servidor, aunque el móvil esté adelantado.
    const timer = setTimeout(refresh, Math.max(250, expiry - Date.parse(data.now) + 100))
    return () => clearTimeout(timer)
  }, [data])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3700)
    return () => clearTimeout(timer)
  }, [toast])

  async function change(run: () => Promise<QueueSnapshot>, message: string) {
    if (writing.current) return false
    writing.current = true
    sequence.current++
    setBusy(true)
    setError('')
    setToast('')
    try {
      const updated = await run()
      if (!mounted.current) return false
      setData(updated)
      setToast(message)
      return true
    } catch (cause) {
      if (!mounted.current) return false
      // La confirmación de una escritura puede haberse perdido por un corte de red.
      try { setData(await request(owner, { p_action: 'status' })) } catch { /* Mantener la última vista. */ }
      setError(cause instanceof QueueError ? cause.message :
        'No se pudo confirmar la operación. Revisa la cola antes de volver a intentarlo.')
      return false
    } finally {
      writing.current = false
      setBusy(false)
      setProgress(undefined)
      if (deferred.current) { deferred.current = false; refresh() }
    }
  }

  function consume(id: string, label: string, sessionId?: string) {
    return change(() => request(owner, { p_action: 'consume', p_variant: id,
      p_label: label.trim() || undefined, p_session: sessionId }), 'Variante marcada como usada.')
  }

  async function prepare(count: number) {
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      setError('Elige entre 1 y 50 variantes.')
      return
    }
    const id = crypto.randomUUID()
    const ok = await change(async () => {
      const { plan } = await request(owner, { p_action: 'plan', p_count: count })
      if (!plan) throw new Error('Plan no disponible.')
      if (plan.length !== count) throw new QueueError(
        'No hay una secuencia de ' + count + ' variantes compatibles. Prueba con menos imágenes o genera un lote Express con otros fondos.')
      // Comprobar y normalizar cada PNG antes de reservar. Nunca cargar N originales a la vez.
      setProgress({ current: 0, total: count })
      for (const [index, row] of plan.entries()) {
        if (!mounted.current) throw new Error('Biblioteca cerrada.')
        try { await cloudImage(row) }
        catch { throw new QueueError('No se pudo verificar el PNG ' + (index + 1) + '. No se reservó ninguna variante.') }
        setProgress({ current: index + 1, total: count })
      }
      if (!mounted.current) throw new Error('Biblioteca cerrada.')
      return request(owner, { p_action: 'reserve', p_session: id, p_count: count, p_expected: plan.map(row => row.id) })
    }, 'Sesión preparada. La reserva dura 24 horas.')
    return ok ? id : undefined
  }

  return { data, busy, progress, error, toast, refresh, consume, prepare }
}
