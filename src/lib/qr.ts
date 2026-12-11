import jsQR from 'jsqr'
import { luminance, surface } from './canvas'

const WHITE_THRESHOLD = 240
const PADDING = 0.09
export const SCAN_WIDTH = 250
const RETRY_OFFSETS = [25, 50, 75]
export const MAX_RETRY_DISTANCE = RETRY_OFFSETS[RETRY_OFFSETS.length - 1]

/** Normaliza un PNG con módulos oscuros. El margen se vuelve a crear tras el recorte. */
export function prepareQr(source: HTMLImageElement) {
  const { naturalWidth: width, naturalHeight: height } = source
  const ctx = surface(width, height)
  // El fondo transparente de un PNG puede contener píxeles RGB negros con alfa cero.
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, 0, 0)
  return normalizeQr(ctx.getImageData(0, 0, width, height), surface).canvas
}

export function normalizeQr<T extends CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D>(
  pixels: ImageData, create: (side: number) => T,
): T {
  const { width, height } = pixels
  const { data } = pixels
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const ink = luminance(data[i], data[i + 1], data[i + 2]) <= WHITE_THRESHOLD
      data[i] = data[i + 1] = data[i + 2] = ink ? 0 : 255
      if (!ink) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < 0) throw new Error('El PNG está vacío. Elige un QR con módulos visibles.')

  const w = right - left + 1
  const h = bottom - top + 1
  const side = Math.max(w, h)
  const padding = Math.round(side * PADDING)
  const prepared = create(side + padding * 2)
  const x = padding + Math.floor((side - w) / 2)
  const y = padding + Math.floor((side - h) / 2)
  prepared.fillStyle = '#fff'
  prepared.fillRect(x - padding, y - padding, w + 2 * padding, h + 2 * padding)
  prepared.putImageData(pixels, x - left, y - top, left, top, w, h)
  return prepared
}

export type ScanResult = { scan_ok: boolean; retryDistance: number | null }

/** Solo la lectura a 250 px decide el estado. Los reintentos miden la diferencia en px. */
export function verifyScan(image: HTMLCanvasElement): ScanResult {
  for (const offset of [0, ...RETRY_OFFSETS]) {
    const width = SCAN_WIDTH + offset
    const height = Math.round(image.height * width / image.width)
    const ctx = surface(width, height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    const qr = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })
    if (qr) return { scan_ok: offset === 0, retryDistance: offset }
  }
  return { scan_ok: false, retryDistance: null }
}
