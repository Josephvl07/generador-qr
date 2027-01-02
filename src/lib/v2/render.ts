/** Lo único del motor que toca un lienzo: encuadrar la foto y guardar el resultado. */
import { compose, prepare, type Composition, type Scene } from './engine'
import { interest } from './placement'
import { CAMOUFLAGE, WIDTH, crop, fit, type Recipe, type Shot } from './recipe'

type Source = ImageBitmap | OffscreenCanvas

export function createCanvas(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Este navegador no admite OffscreenCanvas.')
  return ctx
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

/** Dibuja la foto con su encuadre y la analiza. Solo hay que repetirlo si cambia el encuadre. */
export function photograph(ctx: OffscreenCanvasRenderingContext2D, image: Source, { height, frame }: Pick<Recipe, 'height' | 'frame'>): Scene {
  const { sx, sy, sw, sh } = crop(image.width, image.height, height, frame)
  ctx.canvas.height = height
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, WIDTH, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(frame.mirror ? -1 : 1, 0, 0, 1, frame.mirror ? WIDTH : 0, 0)
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, WIDTH, height)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return prepare(ctx.getImageData(0, 0, WIDTH, height))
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
