import { cleanPng } from './clean'

export const OUTPUT_SIZE = 1080
export const QR_SIZE = Math.round(OUTPUT_SIZE * 0.55)

export function surface(width: number, height = width) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('El navegador no pudo crear el lienzo.')
  return context
}

export function luminance(r: number, g: number, b: number) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Incluso los archivos locales pasan por fetch. Una URL sin permiso CORS falla aquí. */
export async function loadImage(source: Blob | string): Promise<HTMLImageElement> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  let blob: Blob
  try {
    const response = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!response.ok) throw new Error('No se pudo cargar la imagen.')
    blob = await response.blob()
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }

  const localURL = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = localURL
    await image.decode()
    return image
  } catch {
    throw new Error('El archivo no contiene una imagen válida.')
  } finally {
    URL.revokeObjectURL(localURL)
  }
}

export async function importImage(file: File, kind: 'background' | 'qr') {
  if (kind === 'qr') {
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer())
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => byte === signature[i])) {
      throw new Error('El QR debe ser un archivo PNG.')
    }
  }
  const image = await loadImage(file)
  const min = kind === 'qr' ? 300 : OUTPUT_SIZE
  if (Math.min(image.naturalWidth, image.naturalHeight) < min) {
    throw new Error(`${file.name} necesita al menos ${min} px en su lado menor.`)
  }
  return image
}

/** Recorte central sin estirar. Se mide la zona completa antes de superponer el QR. */
export function compose(background: HTMLImageElement, preparedQr: HTMLCanvasElement) {
  const ctx = surface(OUTPUT_SIZE)
  const { naturalWidth: w, naturalHeight: h } = background
  const side = Math.min(w, h)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(background, (w - side) / 2, (h - side) / 2, side, side, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE)

  const position = (OUTPUT_SIZE - QR_SIZE) / 2
  const { data } = ctx.getImageData(position, position, QR_SIZE, QR_SIZE)
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    sum += luminance(data[i], data[i + 1], data[i + 2])
  }

  const stamp = surface(QR_SIZE)
  stamp.imageSmoothingEnabled = false
  stamp.drawImage(preparedQr, 0, 0, QR_SIZE, QR_SIZE)
  if (sum / (QR_SIZE * QR_SIZE) < 128) {
    const pixels = stamp.getImageData(0, 0, QR_SIZE, QR_SIZE)
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255 - pixels.data[i]
    }
    stamp.putImageData(pixels, 0, 0)
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.drawImage(stamp.canvas, position, position)
  return ctx.canvas
}

export function exportPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(cleanPng(blob))
      else reject(new Error('El navegador no pudo exportar el PNG.'))
    }, 'image/png')
  })
}
