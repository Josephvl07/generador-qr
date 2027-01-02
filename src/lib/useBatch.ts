import { useEffect, useRef, useState } from 'react'
import { localVariants } from './batch-store'
import { useUploads } from './useUploads'
import { prepareAssets } from './assets'
import { CoverError } from './covers'
import { saveLink } from './designer-store'
import type { BatchJob, LocalVariant, WorkerEvent } from '../types/batch'

type Inputs = Omit<BatchJob, 'ownerId' | 'seed' | 'batchId'>

export function useBatch(ownerId: string) {
  const worker = useRef<Worker | null>(null)
  const design = useRef<BatchJob['design']>(undefined)
  const [items, setItems] = useState<LocalVariant[]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const uploads = useUploads(ownerId, items, setItems, running)
  const [progress, setProgress] = useState({ current: 0, total: 0, elapsed: 0 })
  const [batchId, setBatchId] = useState('')

  useEffect(() => {
    let closed = false
    const fail = (message: string) => {
      if (closed) return
      setError(message)
      setRunning(false)
    }
    if (!window.Worker || !window.OffscreenCanvas || !window.indexedDB) {
      fail('Este navegador necesita Web Worker, OffscreenCanvas e IndexedDB para procesar lotes.')
      return
    }
    // Precargar el módulo al abrir la sesión para poder iniciar lotes sin conexión.
    const process = new Worker(new URL('./batch.worker.ts', import.meta.url), { type: 'module' })
    worker.current = process
    process.onerror = () => {
      setReady(false)
      fail('No se pudo iniciar el motor de imágenes. Recarga la página.')
    }
    process.onmessage = ({ data }: MessageEvent<WorkerEvent>) => {
      if (closed) return
      switch (data.type) {
        case 'ready':
          localVariants(ownerId).then(all => {
            if (closed) return
            setItems(all)
            setBatchId(all[0]?.batchId ?? '')
            setReady(true)
          }).catch(() => fail('No se pudo abrir el almacenamiento local.'))
          break
        case 'progress':
          if (design.current && data.item.qr_style) {
            const {name,url}=design.current
            try { saveLink(ownerId,name,url,[data.item.qr_style]) } catch { /* Sin almacenamiento de preferencias. */ }
          }
          if (data.item.index === 1) setBatchId(data.item.batchId)
          setItems(previous => [data.item, ...previous])
          setProgress({ current: data.item.index, total: data.total, elapsed: 0 })
          break
        case 'done':
          setProgress(previous => ({ ...previous, elapsed: data.elapsed }))
          setRunning(false)
          break
        case 'error': fail(data.message)
      }
    }
    return () => {
      closed = true
      process.terminate()
      worker.current = null
    }
  }, [ownerId])

  function start(inputs: Inputs) {
    if (!worker.current || !ready || running) return
    const job: BatchJob = {
      ...inputs, ownerId, batchId: crypto.randomUUID(),
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
    }
    setError('')
    design.current = inputs.design
    setProgress({ current: 0, total: inputs.count * (inputs.express ? 1 : inputs.backgrounds.length), elapsed: 0 })
    setRunning(true)
    const process = worker.current
    prepareAssets(job).then(assets => {
      if (worker.current === process) process.postMessage({ ...job, assets })
    }).catch(error => {
      if (worker.current !== process) return
      setRunning(false)
      setError(error instanceof CoverError ? error.message : 'No se pudo consultar el historial de fondos. Revisa la conexión y la configuración de Supabase.')
    })
  }
  /** Una imagen creada fuera del lote, ya guardada en el dispositivo. */
  function add(item: LocalVariant) {
    setItems(previous => [item, ...previous])
    setBatchId(item.batchId)
  }
  function remove(id: string) {
    const remaining = items.filter(item => item.id !== id)
    setItems(previous => previous.filter(item => item.id !== id))
    if (!remaining.some(item => item.batchId === batchId)) setBatchId(remaining[0]?.batchId ?? '')
  }
  return { ready, error, running, progress, items, start, batchId, setBatchId, uploads, add, remove }
}

export type BatchState = ReturnType<typeof useBatch>
