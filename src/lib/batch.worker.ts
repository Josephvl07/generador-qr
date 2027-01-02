import type { BatchJob, WorkerEvent } from '../types/batch'
import { generate } from './batch-engine'
import { composeBatch } from './v2/batch'

const emit = (event: WorkerEvent) => self.postMessage(event)

self.onmessage = ({ data }: MessageEvent<BatchJob>) => {
  if (data.count < 10) {
    emit({ type: 'error', message: 'Cada fondo requiere al menos 10 variantes.' })
    return
  }
  const work = data.v2 ? composeBatch(data, data.v2, emit) : generate(data, emit)
  work.catch(error => {
    const message = error?.name === 'QuotaExceededError'
      ? 'No hay espacio suficiente en el dispositivo. Las imágenes anteriores siguen guardadas.'
      : error instanceof Error ? error.message : 'No se pudo completar el lote.'
    emit({ type: 'error', message })
  })
}
emit({ type: 'ready' })
