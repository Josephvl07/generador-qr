/**
 * Mantiene abiertos la foto y su encuadre mientras se retoca el diseño. La vista previa y la imagen
 * definitiva salen de la misma función y del mismo lienzo, a 1080 px de ancho.
 */
import type { Composition, Scene } from './engine'
import { createCanvas, lighten, photograph, render, survey } from './render'
import { WIDTH, frameFor, options, spotFor, type Recipe, type Shot } from './recipe'

export type Draft = Omit<Recipe, 'frame' | 'spot'>
export type Preview = Pick<Composition, 'readings' | 'report' | 'margin' | 'spot'> & { version: number; ms: number; image: ImageBitmap }
export type Output = Pick<Composition, 'readings'> & { png: Blob; pixels: string }

/** Huella de los píxeles. Sirve para comprobar que la vista previa y el PNG son la misma imagen. */
export async function fingerprint(pixels: Uint8ClampedArray<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function createSession() {
  const ctx = createCanvas(WIDTH, 1080)
  let photo: ImageBitmap | undefined, shot: Shot | undefined, scene: Scene | undefined, framed = ''
  function sceneFor(recipe: Pick<Recipe, 'height' | 'frame'>) {
    if (!photo) throw new Error('Elige una foto.')
    const key = JSON.stringify([recipe.height, recipe.frame])
    if (!scene || key !== framed) scene = photograph(ctx, photo, recipe)
    framed = key
    return scene
  }
  return {
    open(image: ImageBitmap) {
      photo?.close()
      photo = lighten(image)
      shot = survey(photo)
      scene = undefined
    },
    /** Propuesta automática. La misma semilla da siempre el mismo resultado. */
    suggest(seed: number, draft: Draft, length: number): Recipe {
      if (!shot) throw new Error('Elige una foto.')
      const frame = frameFor(seed, shot, draft.height), current = sceneFor({ ...draft, frame })
      return { ...draft, frame, spot: spotFor(seed, current, draft.level, length) }
    },
    /** Los mejores sitios para el encuadre actual, de mejor a peor. */
    places: (recipe: Recipe) => options(sceneFor(recipe), recipe.spot.side, recipe.level),
    /** La foto con su encuadre y sin el código, para comparar. */
    async original(recipe: Recipe) {
      const { photo } = sceneFor(recipe)
      return { image: await createImageBitmap(new ImageData(photo.data as Uint8ClampedArray<ArrayBuffer>, photo.width, photo.height)) }
    },
    async preview(recipe: Recipe, payload: Uint8Array, stress: boolean): Promise<Preview> {
      const start = performance.now(), { code, readings, report, margin, spot } = render(ctx, sceneFor(recipe), payload, recipe, stress)
      return { readings, report, margin, spot, version: code.version, ms: performance.now() - start, image: await createImageBitmap(ctx.canvas) }
    },
    async output(recipe: Recipe, payload: Uint8Array): Promise<Output> {
      const { readings } = render(ctx, sceneFor(recipe), payload, recipe)
      // Las dos copias se piden antes de esperar, para que salgan del mismo lienzo.
      const png = ctx.canvas.convertToBlob({ type: 'image/png' }), pixels = fingerprint(ctx.getImageData(0, 0, WIDTH, recipe.height).data)
      return { readings, pixels: await pixels, png: await png }
    },
  }
}
export type Session = ReturnType<typeof createSession>
