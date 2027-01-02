import jsQR from 'jsqr'
import { luminance } from './canvas'
import { normalizeQr } from './qr'
import { adaptiveInk, blendFor, dHash, mulberry32, parameters, placement, SCAN_RETRIES } from './variants'
import type { Height, Level, Parameters } from './variants'

type Context = OffscreenCanvasRenderingContext2D
type Background = ImageBitmap | OffscreenCanvas
const radians = Math.PI / 180

export function context(w: number, h = w) {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Este navegador no admite OffscreenCanvas en el Worker.')
  return ctx
}

function sample(src: ImageBitmap | OffscreenCanvas, ctx: Context) {
  const { width, height } = ctx.canvas
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, width, height)
  return ctx.getImageData(0, 0, width, height).data
}

function decode(src: OffscreenCanvas, target: Context) {
  const { width, height } = target.canvas
  return jsQR(sample(src, target), width, height, { inversionAttempts: 'attemptBoth' })
}

// Conservamos únicamente las máscaras del PNG. No se modifica el contenido del código.
export function qrMasks(bitmap: ImageBitmap) {
  const raw = context(bitmap.width, bitmap.height)
  raw.fillStyle = 'white'
  raw.fillRect(0, 0, bitmap.width, bitmap.height)
  raw.drawImage(bitmap, 0, 0)
  const qr = normalizeQr(raw.getImageData(0, 0, bitmap.width, bitmap.height), context)
  const payload = (decode(qr.canvas, context(512)) ?? decode(qr.canvas, context(768))
    ?? decode(qr.canvas, context(320)))?.binaryData
  const n = qr.canvas.width
  const pixels = qr.getImageData(0, 0, n, n)
  const inverse = context(n)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i + 3] = pixels.data[i] === 0 ? pixels.data[i + 3] : 0
  }
  qr.putImageData(pixels, 0, 0)
  inverse.drawImage(qr.canvas, 0, 0)
  inverse.globalCompositeOperation = 'source-in'
  inverse.fillStyle = 'white'
  inverse.fillRect(0, 0, n, n)
  return { black: qr.canvas, white: inverse.canvas, payload }
}

// El color más frecuente y el centro de contraste guían el tono y el recorte.
export function analyze(image: Background) {
  const pixels = sample(image, context(32))
  const bins = new Map<number, number[]>()
  let primary = [0, 0, 0, 0]
  let cx = 0, cy = 0, weight = 0, total = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5)
    const bin = bins.get(key) ?? [0, 0, 0, 0]
    bin[0]++; bin[1] += r; bin[2] += g; bin[3] += b
    bins.set(key, bin)
    if (bin[0] > primary[0]) primary = bin
    total += luminance(r, g, b)
    const x = (i / 4) % 32, y = Math.floor(i / 128)
    const contrast = 1 + (x ? Math.abs(g - pixels[i - 3]) : 0) + (y ? Math.abs(g - pixels[i - 127]) : 0)
    cx += x * contrast; cy += y * contrast; weight += contrast
  }
  const rgb = primary.slice(1).map(v => Math.round(v / primary[0]))
  const palette = [...bins.values()].filter(bin => bin[0] >= 4)
    .map(bin => bin.slice(1).map(v => Math.round(v / bin[0])))
    .sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2]))
  return { color: `rgb(${rgb.join(',')})`,
    shadow: `rgb(${(palette[0] ?? rgb).join(',')})`,
    highlight: `rgb(${(palette.at(-1) ?? rgb).join(',')})`,
    cx: cx / weight / 15.5 - 1, cy: cy / weight / 15.5 - 1,
    light: total / 1024, ratio: image.width / image.height }
}

type Style = ReturnType<typeof analyze>
type Masks = ReturnType<typeof qrMasks>

// El selector de Express y la composición deben observar la misma zona de la foto.
export function frame(img: Background, p: Parameters, style: Style, h: Height, reference?: Style) {
  const w = 1080
  const a = p.angle * radians
  const c = Math.cos(a), s = Math.abs(Math.sin(a))
  const cropW = w * c + h * s, cropH = h * c + w * s
  const zoom = reference ? .75 * p.zoom + .25 * (1.03 + .07 * Math.min(1, Math.abs(reference.ratio - w / h))) : p.zoom
  const scale = Math.max(cropW / img.width, cropH / img.height) * zoom
  const sw = img.width * scale, sh = img.height * scale
  const focus = reference ?? style
  const biasAmount = reference ? .42 : .09
  const x = ((1 - biasAmount) * p.panX - biasAmount * focus.cx) * (sw - cropW) / 2
  const y = ((1 - biasAmount) * p.panY - biasAmount * focus.cy) * (sh - cropH) / 2
  const bias = reference ? Math.max(-.15, Math.min(.15, (reference.light - style.light) / 500)) : 0
  return { a, x, y, sw, sh, bias }
}

function backdrop(ctx: Context, img: Background, p: Parameters, style: Style, h: Height, reference?: Style) {
  const w = ctx.canvas.width
  const { a, x, y, sw, sh, bias } = frame(img, p, style, h, reference)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(a)
  ctx.scale(p.mirror ? -1 : 1, 1)
  ctx.filter = `hue-rotate(${p.hue * 360}deg) saturate(${1 + p.saturation}) brightness(${1 + p.lightness + bias})${p.blur ? ' blur(0.65px)' : ''}`
  ctx.drawImage(img, x - sw / 2, y - sh / 2, sw, sh)
  ctx.restore()
  ctx.save()
  if (reference) {
    ctx.fillStyle = reference.color
    ctx.globalAlpha = .12
    ctx.fillRect(0, 0, w, h)
  }
  const shade = ctx.createRadialGradient(w / 2, h / 2, w * .16, w / 2, h / 2, Math.hypot(w, h) / 2)
  shade.addColorStop(0, 'transparent')
  shade.addColorStop(1, 'black')
  ctx.globalAlpha = p.vignette
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, w, h)
  // Gradación local con luces y sombras reales de la foto en el borde de la viñeta.
  const grade = (x: number, y: number, color: string, alpha: number) => {
    const tint = ctx.createRadialGradient(x, y, 0, x, y, w * p.radius)
    tint.addColorStop(0, color)
    tint.addColorStop(1, 'transparent')
    ctx.globalAlpha = alpha
    ctx.fillStyle = tint
    ctx.fillRect(0, 0, w, h)
  }
  grade(p.lightX * w, p.lightY * h, style.highlight, p.glow ? .36 : .21)
  grade(p.shadowX * w, p.shadowY * h, style.shadow, p.glow ? .21 : .36)
  if (p.edge >= 0) {
    const vertical = p.edge % 2 === 1
    const t = Math.round((vertical ? w : h) * p.bandWidth)
    const band = ctx.createLinearGradient(0, 0, vertical ? 0 : w, vertical ? h : 0)
    const light = p.rim ? style.highlight : style.shadow
    const shade = p.rim ? style.shadow : style.highlight
    band.addColorStop(0, light)
    band.addColorStop(.08 + p.edgeAccent * .34, p.edgeDirection ? style.color : shade)
    band.addColorStop(.58 + p.edgeShade * .34, p.edgeDirection ? shade : style.color)
    band.addColorStop(1, light)
    ctx.fillStyle = band
    ctx.globalAlpha = .76
    ctx.fillRect(p.edge === 1 ? w - t : 0, p.edge === 2 ? h - t : 0, vertical ? t : w, vertical ? h : t)
  }
  ctx.restore()
}

/** El fondo del Diseñador es sólido para exportar. Al componer solo se imprime la tinta. */
function designInk(qr: OffscreenCanvas, white: boolean) {
  const ctx = context(qr.width)
  ctx.drawImage(qr, 0, 0)
  const pixels = ctx.getImageData(0, 0, qr.width, qr.height)
  const data = pixels.data
  // El primer píxel exterior es transparente. El segundo está dentro de la zona silenciosa.
  const start = (qr.width + 1) * 4
  const r = data[start], g = data[start + 1], b = data[start + 2]
  for (let i = 0; i < data.length; i += 4) {
    const distance = Math.max(Math.abs(data[i] - r), Math.abs(data[i+1] - g), Math.abs(data[i+2] - b))
    data[i + 3] *= Math.min(1, distance / 90)
    if (!data[i+3]) continue
    // Mantener el tono de la paleta al pasar de tinta sobre papel a tinta sobre la foto.
    const light = luminance(data[i], data[i + 1], data[i + 2])
    const factor = white ? Math.min(1, 45 / (255 - light)) : Math.min(1, 60 / light)
    for (let ch = i; ch < i + 3; ch++) {
      data[ch] = white ? 255 - (255 - data[ch]) * factor : data[ch] * factor
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return ctx.canvas
}

/** Conservar la textura de la foto. Solo suavizar sombras o luces que impiden distinguir los módulos. */
function adaptRegion(pixels: ImageData, light: number, white: boolean, retry: number) {
  const { width: n, data: d } = pixels
  const strength = retry / SCAN_RETRIES
  const target = white ? 44 : Math.max(112, Math.min(light, 185))
  const floor = Math.max(64, Math.min(92, light * 1.35))
  for (let row = 0, i = 0; row < n; row++) {
    for (let col = 0; col < n; col++, i += 4) {
      const local = luminance(d[i], d[i + 1], d[i + 2])
      const risk = white ? (local - 145) / 110 : (floor - local) / floor
      const mix = Math.max(.94 * strength ** 2, risk)
      if (mix <= 0) { d[i + 3] = 0; continue }
      // La transición redondeada empieza en la zona silenciosa y se disipa fuera del QR.
      const u = (col + .5) * 2 / n - 1, v = (row + .5) * 2 / n - 1
      const distance = Math.sqrt(Math.sqrt(u ** 4 + v ** 4))
      const t = Math.max(0, Math.min(1, (1 - distance) / .44))
      d[i + 3] *= mix * t * t * (3 - 2 * t)
      const exposure = white ? 57 : floor
      const shade = exposure + (target - exposure) * strength
      for (let ch = i; ch < i + 3; ch++) {
        d[ch] = shade + (d[ch] - local) * (.96 - .28 * strength)
      }
    }
  }
}

/** Fondo suavizado bajo los módulos, con transición gradual al paisaje en los bordes. */
function patch(base: OffscreenCanvas, dest: Context, tiny: Context, x: number, y: number, side: number, retry: number, adaptive: boolean) {
  const n = tiny.canvas.width
  const span = side * (adaptive ? 2 : 1.25)
  tiny.imageSmoothingQuality = 'high'
  tiny.clearRect(0, 0, n, n)
  tiny.drawImage(base, x - span / 2, y - span / 2, span, span, 0, 0, n, n)
  const pixels = tiny.getImageData(0, 0, n, n)
  const d = pixels.data
  let sum = 0, count = 0
  const border = adaptive ? n / 4 : n / 10
  for (let row = border; row < n - border; row++) {
    for (let col = border; col < n - border; col++) {
      const i = (row * n + col) * 4
      sum += luminance(d[i], d[i + 1], d[i + 2])
      count++
    }
  }
  const light = sum / count
  if (adaptive) {
    const white = light < 28
    adaptRegion(pixels, light, white, retry)
    tiny.putImageData(pixels, 0, 0)
    dest.drawImage(tiny.canvas, x - span / 2, y - span / 2, span, span)
    return { light, white }
  }
  const dark = light < 80
  const white = dark
  // El parche procede solo de la foto. Reducir su contraste deja limpia la zona silenciosa.
  const target = dark ? light * 1.30 : light > 170 ? 182 : Math.max(116, Math.min(light, 146))
  const factor = dark ? 1.30 : 1
  const contrast = .72 - retry * .21
  for (let row = 0, i = 0; row < n; row++) {
    for (let col = 0; col < n; col++, i += 4) {
      const edge = Math.min(row, col, n - row - 1, n - col - 1)
      const localLight = luminance(d[i], d[i + 1], d[i + 2])
      const delta = target + (localLight - light) * contrast * factor - localLight * factor
      for (let ch = 0; ch < 3; ch++) {
        const adjusted = d[i + ch] * factor + delta
        const neutral = adjusted + (target - adjusted) * (.04 + retry * .22)
        d[i + ch] = dark ? neutral * (1 - retry * .26) : neutral
      }
      d[i + 3] *= Math.min(1, edge / (n * .115))
    }
  }
  tiny.putImageData(pixels, 0, 0)
  dest.drawImage(tiny.canvas, x - span / 2, y - span / 2, span, span)
  return { light, white }
}

function grain(ctx: Context, tile: Context, seed: number) {
  const random = mulberry32(seed)
  const n = tile.canvas.width
  const pixels = tile.createImageData(n, n)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const value = 122 + random() * 12
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value
    pixels.data[i + 3] = 255
  }
  tile.putImageData(pixels, 0, 0)
  ctx.save()
  ctx.globalCompositeOperation = 'overlay'
  ctx.globalAlpha = .58
  ctx.fillStyle = ctx.createPattern(tile.canvas, 'repeat')!
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.restore()
}

export function renderer(height: Height, level: Level, masks?: Masks, reference?: Style) {
  const base = context(1080, height), out = context(1080, height), best = context(1080, height)
  const tile = context(191), local = context(60), thumb = context(9, 8)
  const adaptive = adaptiveInk(level)
  const inks = new WeakMap<OffscreenCanvas, { black?: OffscreenCanvas; white?: OffscreenCanvas }>()
  function ink(qr: OffscreenCanvas, white: boolean) {
    let pair = inks.get(qr)
    if (!pair) inks.set(qr, pair = {})
    return pair[white ? 'white' : 'black'] ??= designInk(qr, white)
  }
  const checks = [250, 200].map(w => context(w, Math.round(height * w / 1080)))
  const check = (target: Context, url?:string) => {
    const code = decode(out.canvas, target)
    if (url) return code?.data===url
    const expected = masks?.payload
    return !!code && !!expected && code.binaryData.length === expected.length &&
      expected.every((value, i) => code.binaryData[i] === value)
  }

  function render(img: Background, style: Style, seed: number, design?:{canvas:OffscreenCanvas;url:string}) {
    const p = parameters(seed, level)
    backdrop(base, img, p, style, height, reference)
    for (let retry = 0; ; retry++) {
      const { side, x, y, angle, opacity } = placement(p, level, height, retry)
      out.drawImage(base.canvas, 0, 0)
      const { light, white } = patch(base.canvas, out, local, x, y, side, retry, adaptive)
      const blend = design && !adaptive ? 'normal' : blendFor(level, light)
      out.save()
      out.translate(x, y)
      const rotation = angle * (1 - retry / SCAN_RETRIES)
      out.rotate(rotation)
      const qr = design
        ? (adaptive ? ink(design.canvas, white) : design.canvas)
        : (white ? masks?.white : masks?.black)
      if (!qr) throw new Error('Falta la imagen del QR.')
      const tint = adaptive && design && !white
      // Conservar luces suaves en fotos casi negras, sin introducir trazos blancos puros.
      if (adaptive && white) out.filter = 'brightness(' + (.53 + retry * .1) + ')'
      if (adaptive && blend !== 'normal') {
        // Primera pasada para integrar los colores locales y segunda para que no se pierdan
        // los ojos ni los módulos sobre reflejos blancos. La opacidad combinada no supera el límite.
        out.globalCompositeOperation = blend
        const first = opacity * (level === 'Extreme' ? .38 : .26)
        out.globalAlpha = first
        out.drawImage(qr, -side / 2, -side / 2, side, side)
        out.globalCompositeOperation = tint ? 'multiply' : 'source-over'
        out.globalAlpha = (opacity - first) / (1 - first)
      } else {
        out.globalCompositeOperation = tint ? 'multiply' : blend === 'normal' ? 'source-over' : blend
        out.globalAlpha = opacity
      }
      out.drawImage(qr, -side / 2, -side / 2, side, side)
      out.restore()
      grain(out, tile, p.grainSeed)
      const scan250 = check(checks[0],design?.url), scan200 = check(checks[1],design?.url)
      if (scan250 || scan200 || retry === SCAN_RETRIES) {
        return {
          seed, scan250, scan200, scan_ok: scan250 || scan200, scanRetries: retry,
          qrSize: side, qrAngle: rotation / radians, center: [x, y] as [number, number],
          blend: tint && blend === 'normal' ? 'multiply' as const : blend,
          luminance: light, opacity, hash: dHash(sample(out.canvas, thumb)),
        }
      }
    }
  }
  return { render, keep: () => best.drawImage(out.canvas, 0, 0), canvas: best.canvas }
}
