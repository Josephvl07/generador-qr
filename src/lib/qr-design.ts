import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'

export const STYLES = ['classic', 'rounded', 'dots', 'diamond', 'gradient', 'combo'] as const
export type QrStyle = typeof STYLES[number]
export type DesignOptions = {
  foreground: string
  background: string
  accent: string
  eye: 'auto' | 'square' | 'round' | 'dot'
  emoji?: string
  logo?: File
}
export const DEFAULT_DESIGN: DesignOptions = {
  foreground: '#000000', background: '#ffffff', accent: '#7734bb', eye: 'auto',
}

export function validateUrl(value: string): string {
  // URL solo valida la sintaxis. Conservar mayúsculas, escapes, fragmento y barra final.
  if (/^https?:\/\/[^/?#]/i.test(value) && !/[\s\\\u0000-\u001f\u007f]/u.test(value) && URL.canParse(value)) {
    return value
  }
  throw new Error('Usa una URL válida que empiece por https:// o http://.')
}

type Context = OffscreenCanvasRenderingContext2D
function surface(width: number, height = width) {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('No se pudo crear el lienzo del QR.')
  return ctx
}

async function bitmap(file: File) {
  try { return await createImageBitmap(file) }
  catch { throw new Error('Elige un archivo de imagen válido.') }
}

function scan(source: ImageBitmap | OffscreenCanvas, size: number) {
  const scale = size / Math.max(source.width, source.height)
  const w = Math.max(1, Math.round(source.width * scale))
  const h = Math.max(1, Math.round(source.height * scale))
  const ctx = surface(w, h)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  ctx.canvas.width = 0
  return jsQR(data, w, h, { inversionAttempts: 'attemptBoth' })
}

export async function extractUrl(file: File): Promise<string> {
  const image = await bitmap(file)
  try {
    for (const size of [512, 1024, 250]) {
      const result = scan(image, size)
      if (result) return validateUrl(result.data)
    }
    throw new Error('No se pudo leer el QR. Prueba con una imagen más nítida.')
  } finally { image.close() }
}

function rgb(color: string) {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)) throw new Error('Elige un color sólido válido.')
  const hex = color.length === 4 ? color.slice(1).replace(/./g, '$&$&') : color.slice(1)
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
}

function lightness(channels: number[]) {
  const [r, g, b] = channels.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
  return .2126 * r + .7152 * g + .0722 * b
}

export function contrastRatio(options: DesignOptions, gradient: boolean) {
  const bg = lightness(rgb(options.background))
  const from = rgb(options.foreground)
  const to = gradient ? rgb(options.accent) : from
  // Dos colores claros sobre fondo oscuro también pueden perder contraste al mezclarse.
  const steps = gradient ? 255 : 1
  let minimum = Infinity
  for (let i = 0; i <= steps; i++) {
    const ink = lightness(from.map((x, k) => x + (to[k] - x) * (i / steps)))
    minimum = Math.min(minimum, (Math.max(ink, bg) + .05) / (Math.min(ink, bg) + .05))
  }
  return minimum
}

function matrix(url: string) {
  const bytes = new TextEncoder().encode(validateUrl(url))
  if (bytes.length > 1273) throw new Error('La URL es demasiado larga para un QR con corrección de nivel H.')
  const qr = qrcode(0, 'H')
  // En modo Byte la librería toma el byte inferior de cada carácter.
  qr.addData(String.fromCharCode(...bytes), 'Byte')
  qr.make()
  return qr
}

// Los patrones de alineación de 5×5 mantienen sus módulos cuadrados en todos los estilos.
function alignmentBands(size: number) {
  const version = (size - 17) / 4
  const bands = new Set<number>()
  if (version === 1) return bands
  const count = Math.floor(version / 7) + 2
  const step = version === 32 ? 26 : 2 * Math.ceil((size - 13) / (2 * count - 2))
  for (let i = 0; i < count; i++) {
    const center = i === 0 ? 6 : size - 7 - (count - i - 1) * step
    for (let j = -2; j <= 2; j++) bands.add(center + j)
  }
  return bands
}

function modules(ctx: Context, qr: ReturnType<typeof qrcode>, style: QrStyle) {
  const n = qr.getModuleCount()
  const bands = alignmentBands(n)
  ctx.beginPath()
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if ((y < 8 && (x < 8 || x >= n - 8)) || (y >= n - 8 && x < 8) || !qr.isDark(y, x)) continue
      if (x === 6 || y === 6 || (bands.has(x) && bands.has(y))) {
        ctx.rect(x, y, 1, 1)
      } else if (style === 'rounded' || style === 'combo') {
        ctx.roundRect(x, y, 1, 1, .32)
      } else if (style === 'dots') {
        ctx.roundRect(x + .04, y + .04, .92, .92, .46)
      } else if (style === 'diamond') {
        ctx.moveTo(x + .5, y - .09)
        ctx.lineTo(x + 1.09, y + .5)
        ctx.lineTo(x + .5, y + 1.09)
        ctx.lineTo(x - .09, y + .5)
        ctx.closePath()
      } else ctx.rect(x, y, 1, 1)
    }
  }
  ctx.fill()
}

function eyes(ctx: Context, n: number, style: QrStyle, eye: DesignOptions['eye']) {
  const auto = style === 'dots' ? 'dot' : style === 'rounded' || style === 'combo' ? 'round' : 'square'
  const shape = eye === 'auto' ? auto : eye
  const radius = shape === 'square' ? [0, 0, 0] : shape === 'round' ? [1.7, 1, .7] : [2.4, 1.6, 1.5]
  ctx.beginPath()
  for (const [x, y] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let i = 0; i < 3; i++) ctx.roundRect(x + i, y + i, 7 - 2 * i, 7 - 2 * i, radius[i])
  }
  ctx.fill('evenodd')
}

async function badge(ctx: Context, options: DesignOptions, size: number) {
  const { logo, emoji } = options
  if (!logo && !emoji?.trim()) return
  // El recuadro completo cubre como máximo el 18% del lado (3,24% del área).
  const side = size * .18
  const start = (ctx.canvas.width - side) / 2
  ctx.beginPath()
  ctx.roundRect(start, start, side, side, side * .2)
  ctx.fillStyle = options.background
  ctx.fill()
  ctx.clip()
  const center = ctx.canvas.width / 2
  const inner = side * .8
  if (logo) {
    const image = await bitmap(logo)
    try {
      const scale = inner / Math.max(image.width, image.height)
      const w = image.width * scale, h = image.height * scale
      ctx.drawImage(image, center - w / 2, center - h / 2, w, h)
    } finally { image.close() }
  } else {
    ctx.font = inner * .9 + 'px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = options.foreground
    ctx.fillText(emoji!, center, center, inner)
  }
}

export async function drawDesign(url: string, style: QrStyle, options: DesignOptions) {
  const gradient = style === 'gradient' || style === 'combo'
  if (contrastRatio(options, gradient) < 4.5) {
    throw new Error('Aumenta el contraste entre el QR y el fondo hasta al menos 4.5:1.')
  }
  const qr = matrix(url)
  const n = qr.getModuleCount()
  const quiet = Math.max(4, Math.round(n * .09))
  const cell = Math.ceil(1024 / (n + 2 * quiet))
  const side = cell * (n + 2 * quiet)
  // Un píxel transparente exterior. Zona silenciosa sólida y módulos en píxeles enteros.
  const ctx = surface(side + 2)
  ctx.fillStyle = options.background
  ctx.fillRect(1, 1, side, side)
  ctx.save()
  ctx.translate(1 + quiet * cell, 1 + quiet * cell)
  ctx.scale(cell, cell)
  // Las puntas de los rombos del borde tampoco invaden la zona silenciosa.
  ctx.beginPath()
  ctx.rect(0, 0, n, n)
  ctx.clip()
  if (gradient) {
    const fill = ctx.createLinearGradient(0, 0, n, n)
    fill.addColorStop(0, options.foreground)
    fill.addColorStop(1, options.accent)
    ctx.fillStyle = fill
  } else ctx.fillStyle = options.foreground
  modules(ctx, qr, style)
  eyes(ctx, n, style, options.eye)
  ctx.restore()
  ctx.save()
  await badge(ctx, options, n * cell)
  ctx.restore()
  const canvas = ctx.canvas
  const [scan512, scan250, scan200] = [512, 250, 200].map(size => scan(canvas, size)?.data === url)
  const readability = scan512 && scan250 && scan200 ? 'ok' as const : 'risky' as const
  return { canvas, scan512, scan250, scan200, readability }
}
