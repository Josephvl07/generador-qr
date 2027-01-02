/**
 * Mantiene abiertos la foto y su encuadre mientras se retoca el diseño. La vista previa y la imagen
 * definitiva salen de la misma función y del mismo lienzo, a 1080 px de ancho.
 */
import type { Composition, Scene } from './engine'
import { markOf } from './key'
import { readPayload } from './payload'
import { createCanvas, files, flatten, lighten, photograph, render, survey, type Files } from './render'
import { WIDTH, frameFor, options, smallestSide, spotFor, tidy, tidyFrame, type Recipe, type Shot } from './recipe'

export type Draft = Omit<Recipe, 'frame' | 'spot'>
/** Lo que guarda el QR del usuario, en bytes. `mark` lo distingue de otro y `side` es el menor tamaño que admite. */
export type Content = { bytes: Uint8Array; mark: string; side: number }
export type Preview = Pick<Composition, 'readings' | 'report' | 'margin' | 'spot'> & { version: number; ms: number; image: ImageBitmap }
export type Output = Pick<Composition, 'readings'> & Files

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
    /** El QR que se va a camuflar. Solo importan sus bytes: nunca se abre el enlace. */
    async read(image: ImageBitmap): Promise<Content> {
      const bytes = readPayload(flatten(image))
      if (!bytes) throw new Error('No se encontró un QR en esa imagen. Prueba con otra más grande.')
      return { bytes, mark: await markOf(bytes), side: Math.ceil(smallestSide(bytes.length) * 1e4) / 1e4 }
    },
    open(image: ImageBitmap) {
      photo?.close()
      photo = lighten(image)
      shot = survey(photo)
      scene = undefined
    },
    /** Propuesta automática. La misma semilla da siempre el mismo resultado. */
    suggest(seed: number, draft: Draft, length: number): Recipe {
      if (!shot) throw new Error('Elige una foto.')
      const frame = tidyFrame(frameFor(seed, shot, draft.height)), current = sceneFor({ ...draft, frame })
      return tidy({ ...draft, frame, spot: spotFor(seed, current, draft.level, length) })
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
      const { readings } = render(ctx, sceneFor(recipe), payload, recipe, false)
      return { readings, ...await files(ctx) }
    },
  }
}
export type Session = ReturnType<typeof createSession>
