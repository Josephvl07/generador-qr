/** Lee el contenido de un QR importado. Solo se usan sus bytes: no se abre ni se guarda el enlace. */
import jsQR from 'jsqr'
import { halve, shrink, type Luma, type Pixels } from './reader'

const decode = ({ data, width, height }: Pixels) => jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })

function reduced(image: Luma, target: number): Pixels {
  const { data, width, height } = shrink(image, target), out = new Uint8ClampedArray(data.length * 4).fill(255)
  for (let i = 0; i < data.length; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = data[i]
  return { data: out, width, height }
}

/**
 * Bytes que hay que volver a codificar, o nada si la imagen no contiene un QR legible. Se empieza en
 * pequeño: si los módulos son muy grandes y de color claro, jsQR toma su interior por fondo.
 */
export function readPayload(pixels: Pixels): Uint8Array | undefined {
  const half = halve(pixels)
  const found = decode(reduced(half, 600)) ?? decode(reduced(half, 300)) ?? decode(reduced(half, 200)) ?? decode(pixels)
  if (!found) return
  // En japonés o con un juego de caracteres declarado, los bytes no son los del texto.
  const special = found.chunks.some(chunk => String(chunk.type) === 'kanji' || String(chunk.type) === 'eci')
  return special ? new TextEncoder().encode(found.data) : Uint8Array.from(found.binaryData)
}
