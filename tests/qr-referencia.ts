// Referencias independientes del motor V2 para sus pruebas: otro codificador y el localizador de jsQR.
import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'
import type { Luma } from '../src/lib/v2/reader'

/** El mismo contenido codificado por qrcode-generator, o nada si no cabe. */
export function createQr(payload: Uint8Array, version: number, ecl: 'L' | 'M' | 'Q' | 'H') {
  const previous = qrcode.stringToBytes
  try {
    qrcode.stringToBytes = () => Array.from(payload)
    const code = qrcode(version as TypeNumber, ecl)
    code.addData('x', 'Byte')
    code.make()
    const size = code.getModuleCount(), dark = new Uint8Array(size * size)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) dark[y * size + x] = +code.isDark(y, x)
    // La máscara está en los bits de formato, en la fila 8 y las columnas 2 a 4, combinada con 101.
    const mask = (dark[8 * size + 2] << 2 | dark[8 * size + 3] << 1 | dark[8 * size + 4]) ^ 5
    return { size, dark, mask }
  } catch { return } finally { qrcode.stringToBytes = previous }
}

/** Dónde encuentra jsQR los tres ojos. */
export function locate({ data, width, height }: Luma) {
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let i = 0; i < data.length; i++) pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = data[i]
  return jsQR(pixels, width, height, { inversionAttempts: 'dontInvert' })?.location
}
