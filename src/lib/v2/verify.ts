/** Comprobación con un lector de verdad, jsQR, sobre la imagen ya terminada. */
import jsQR from 'jsqr'
import { READ_WIDTHS, type Scene } from './grid'
import { shrink, type Luma } from './reader'
import type { Patch } from './paint'

export type Reading = {
  width: number
  ok: boolean
  /** Pruebas de resistencia superadas. Se hacen solo si la imagen limpia se lee. */
  blur: boolean; dim: boolean; noise: boolean
}

/** La imagen terminada a media resolución: la de la foto con la zona del código actualizada. */
export function finished({ half }: Scene, patch: Patch): Luma {
  const data = half.data.slice(), { width, height, data: px } = patch, row = width * 4
  for (let y = 0; y < height; y += 2) {
    let o = (patch.y + y) / 2 * half.width + patch.x / 2
    for (let x = 0, i = y * row; x < width; x += 2, o++, i += 8) {
      const j = i + row
      data[o] = .05315 * (px[i] + px[i + 4] + px[j] + px[j + 4]) +
        .1788 * (px[i + 1] + px[i + 5] + px[j + 1] + px[j + 5]) +
        .01805 * (px[i + 2] + px[i + 6] + px[j + 2] + px[j + 6])
    }
  }
  return { ...half, data }
}

/**
 * Leer no basta: el contenido tiene que ser el mismo, byte a byte.
 *
 * jsQR calcula mal los bloques del borde cuando el tamaño no es múltiplo de 8. Completarlos evita
 * perder un código pegado abajo, pero a veces deja ver en el suelo algo que confunde con un ojo. Son
 * dos maneras de mirar la misma imagen, al mismo tamaño: basta con que una lea.
 */
function reads({ data, width, height }: Luma, payload: Uint8Array, change: (value: number, x: number, y: number) => number = value => value) {
  const whole = [Math.ceil(width / 8) * 8, Math.ceil(height / 8) * 8]
  const views = whole[0] === width && whole[1] === height ? [whole] : [whole, [width, height]]
  return views.some(([w, h]) => {
    const pixels = new Uint8ClampedArray(w * h * 4).fill(255)
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
      const cx = Math.min(x, width - 1), cy = Math.min(y, height - 1)
      pixels[p] = pixels[p + 1] = pixels[p + 2] = change(data[cy * width + cx], cx, cy)
    }
    const found = jsQR(pixels, w, h, { inversionAttempts: 'dontInvert' })?.binaryData
    return found?.length === payload.length && found.every((byte, i) => byte === payload[i])
  })
}

export function verify(scene: Scene, patch: Patch, payload: Uint8Array, stress = true): Reading[] {
  const image = finished(scene, patch)
  return READ_WIDTHS.map(target => {
    const luma = shrink(image, target), { data, width, height } = luma
    const ok = reads(luma, payload), tried = ok && stress
    const at = (x: number, y: number) => data[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))]
    return {
      width: target, ok,
      // Un desenfoque leve, como el de un móvil que se mueve.
      blur: tried && reads(luma, payload, (_, x, y) => (4 * at(x, y) + 2 * (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) +
        at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1)) / 16),
      // Pantalla con poco brillo y una luz que no llega igual a todas partes.
      dim: tried && reads(luma, payload, (value, x, y) => value * (.5 + .22 * (x / width + y / height)) + 6),
      // Ruido de cámara, siempre el mismo para que el resultado se repita.
      noise: tried && reads(luma, payload, (value, x, y) => {
        const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
        return value + (n - Math.floor(n) - .5) * 26
      }),
    }
  })
}
