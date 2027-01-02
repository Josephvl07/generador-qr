/** Lo único del motor que toca un lienzo: abrir y encuadrar la foto, componerla y guardar el resultado. */
import jsQR from 'jsqr'
import { cleanJpeg, cleanPng } from '../clean'
import { dHash } from '../variants'
import { compose, prepare, type Composition, type Scene } from './engine'
import { READ_WIDTHS } from './grid'
import { interest } from './placement'
import { CAMOUFLAGE, WIDTH, crop, fit, thumbnail, type Recipe, type Shot } from './recipe'
import { matches } from './verify'

type Source = ImageBitmap | OffscreenCanvas

export function createCanvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Este navegador no admite OffscreenCanvas.')
  return ctx
}

/** Los píxeles de una imagen sobre blanco, por si es transparente. */
export function flatten(image: ImageBitmap) {
  const { width, height } = image, ctx = createCanvas(width, height)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(image, 0, 0)
  image.close()
  return ctx.getImageData(0, 0, width, height)
}

/**
 * Reduce una foto de móvil a lo que aprovecha una imagen de 1080 × 1920 con algo de aumento. Abierta
 * ocupa cuatro bytes por píxel: una de 48 megapíxeles serían 190 MB y así se queda en 31.
 */
export function lighten(image: ImageBitmap) {
  const scale = Math.max(WIDTH / image.width, 1920 / image.height) * 1.25
  if (scale > .9) return image
  const ctx = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale))
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
  image.close()
  return ctx.canvas.transferToImageBitmap()
}

/** Mira la foto entera, en pequeño, para saber qué parte conviene conservar. */
export function survey(image: Source): Shot {
  const { width, height } = image, scale = 72 / Math.min(width, height), w = Math.round(width * scale), h = Math.round(height * scale)
  const ctx = createCanvas(w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, w, h)
  return { width, height, aim: interest(ctx.getImageData(0, 0, w, h)) }
}

/** Dibuja la foto con su encuadre en un lienzo de cualquier tamaño y devuelve sus píxeles. */
export function drawFrame(ctx: OffscreenCanvasRenderingContext2D, image: Source, { height, frame }: Pick<Recipe, 'height' | 'frame'>) {
  const { sx, sy, sw, sh } = crop(image.width, image.height, height, frame), { width, height: tall } = ctx.canvas
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, tall)
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(frame.mirror ? -1 : 1, 0, 0, 1, frame.mirror ? width : 0, 0)
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, tall)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return ctx.getImageData(0, 0, width, tall)
}

/** La foto a tamaño final y lo que hace falta saber de ella. Solo hay que repetirlo si cambia el encuadre. */
export function photograph(ctx: OffscreenCanvasRenderingContext2D, image: Source, framing: Pick<Recipe, 'height' | 'frame'>): Scene {
  ctx.canvas.height = framing.height
  return prepare(drawFrame(ctx, image, framing))
}

/**
 * Compone la receta y la deja en el lienzo. La vista previa enseña este lienzo y la descarga guarda
 * este mismo lienzo.
 */
export function render(ctx: OffscreenCanvasRenderingContext2D, scene: Scene, payload: Uint8Array, recipe: Recipe, stress = true): Composition {
  const look = { style: recipe.style, margin: CAMOUFLAGE[recipe.level], round: recipe.round }
  const result = compose(scene, payload, fit(recipe.spot, recipe.height), look, stress)
  const { x, y, width, height, data } = result.patch
  ctx.putImageData(new ImageData(scene.photo.data as Uint8ClampedArray<ArrayBuffer>, WIDTH, recipe.height), 0, 0)
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), x, y)
  return result
}

/** Segunda opinión, ajena al motor: reduce la imagen el propio navegador y la lee jsQR sin ninguna ayuda. */
export function scans({ canvas }: OffscreenCanvasRenderingContext2D, payload: Uint8Array) {
  return READ_WIDTHS.every(width => {
    const height = Math.round(canvas.height * width / canvas.width), ctx = createCanvas(width, height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, width, height)
    return matches(jsQR(ctx.getImageData(0, 0, width, height).data, width, height), payload)
  })
}

export type Files = { png: Blob; thumbnail: Blob; hash: bigint }

/** El PNG, su miniatura y su huella de diversidad. Se piden antes de esperar para que salgan del mismo lienzo. */
export async function files(ctx: OffscreenCanvasRenderingContext2D): Promise<Files> {
  const { canvas } = ctx, { width, height } = canvas, small = createCanvas(320, Math.round(320 * height / width))
  small.imageSmoothingQuality = 'high'
  small.drawImage(canvas, 0, 0, small.canvas.width, small.canvas.height)
  const hash = dHash(thumbnail(ctx.getImageData(0, 0, width, height)))
  const [png, jpeg] = await Promise.all([
    canvas.convertToBlob({ type: 'image/png' }), small.canvas.convertToBlob({ type: 'image/jpeg', quality: .87 }),
  ])
  return { hash, png: await cleanPng(png), thumbnail: await cleanJpeg(jpeg) }
}
