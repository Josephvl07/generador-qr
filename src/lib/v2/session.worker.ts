import { createSession, type Session } from './session'

/** Cada petición nombra una función de la sesión. Las respuestas llevan el mismo número. */
export type Request = { id: number; call: keyof Session; args: unknown[] }
export type Response = { id: number; value?: unknown; error?: string }

const session = createSession()
async function answer({ id, call, args }: Request) {
  try {
    const value = await (session[call] as (...args: unknown[]) => unknown)(...args)
    const image = value && typeof value === 'object' && 'image' in value ? [value.image as ImageBitmap] : []
    self.postMessage({ id, value } satisfies Response, { transfer: image })
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : 'No se pudo componer la imagen.' } satisfies Response)
  }
}
// De una en una y en orden. Todas usan el mismo lienzo: si se moviera el código mientras se guarda,
// el PNG podría llevar una composición distinta de la que se aprobó.
let turn = Promise.resolve()
self.onmessage = ({ data }: MessageEvent<Request>) => { turn = turn.then(() => answer(data)) }
