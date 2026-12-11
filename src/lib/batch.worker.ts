import type { BatchJob, WorkerEvent } from '../types/batch'
import { generate } from './batch-engine'

const emit = (event: WorkerEvent) => self.postMessage(event)

self.onmessage = ({ data }: MessageEvent<BatchJob>) => {
  if (data.count < 10) {
    emit({ type: 'error', message: 'Cada fondo requiere al menos 10 variantes.' })
    return
  }
  generate(data, emit).catch(error => {
    const message = error?.name === 'QuotaExceededError'
      ? 'No hay espacio suficiente en el dispositivo. Las imágenes anteriores siguen guardadas.'
      : error instanceof Error ? error.message : 'No se pudo completar el lote.'
    emit({ type: 'error', message })
  })
}
emit({ type: 'ready' })
