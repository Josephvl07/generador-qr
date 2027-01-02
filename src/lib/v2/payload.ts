/** Lee el contenido de un QR importado. Solo se usan sus bytes: no se abre ni se guarda el enlace. */
import jsQR from 'jsqr'
import { READ_WIDTHS } from './grid'
import { halve, shrink, type Pixels } from './reader'
import { looks } from './verify'

/**
 * Primero, igual que se comprobó al crearla: así siempre se recupera el QR de una imagen de V2. Se deja
 * para el final el tamaño completo porque, si los módulos son muy grandes y de color claro, jsQR toma
 * su interior por fondo.
 */
function* attempts(pixels: Pixels) {
  const half = halve(pixels)
  for (const width of READ_WIDTHS) yield* looks(shrink(half, width))
  for (const width of [600, 300, 200]) yield* looks(shrink(half, width), undefined, 'attemptBoth')
  yield jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'attemptBoth' })
}

/** Bytes que hay que volver a codificar, o nada si la imagen no contiene un QR legible. */
export function readPayload(pixels: Pixels): Uint8Array | undefined {
  for (const found of attempts(pixels)) if (found) {
    // En japonés o con un juego de caracteres declarado, los bytes no son los del texto.
    const special = found.chunks.some(chunk => String(chunk.type) === 'kanji' || String(chunk.type) === 'eci')
    return special ? new TextEncoder().encode(found.data) : Uint8Array.from(found.binaryData)
  }
}
