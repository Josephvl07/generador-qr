import type { Session } from './session'
import type { Request, Response } from './session.worker'

/** La sesión vista desde la página: las mismas funciones, todas asíncronas. */
export type Engine = {
  [K in keyof Session]: (...args: Parameters<Session[K]>) => Promise<Awaited<ReturnType<Session[K]>>>
}

/** Usa la sesión que vive en un Worker. Las fotos se transfieren: no se duplican en memoria. */
export function connect(worker: Worker): Engine {
  const pending = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>()
  let last = 0
  worker.onmessage = ({ data: { id, value, error } }: MessageEvent<Response>) => {
    const request = pending.get(id)
    pending.delete(id)
    if (error) request?.reject(new Error(error))
    else request?.resolve(value as never)
  }
  worker.onerror = () => {
    for (const { reject } of pending.values()) reject(new Error('No se pudo iniciar el motor de imágenes. Recarga la página.'))
    pending.clear()
  }
  const call = (name: Request['call']) => (...args: unknown[]) => new Promise((resolve, reject) => {
    pending.set(++last, { resolve, reject })
    worker.postMessage({ id: last, call: name, args } satisfies Request, { transfer: args.filter(arg => arg instanceof ImageBitmap) })
  })
  return {
    read: call('read'), open: call('open'), suggest: call('suggest'), places: call('places'),
    original: call('original'), preview: call('preview'), output: call('output'),
  } as Engine
}
