/**
 * Tanda automática de V2. Reparte las portadas igual que el Original y busca en cada una un encuadre
 * distinto de los anteriores. Solo se guardan las imágenes que se leen a los dos tamaños.
 */
import type { Asset, BatchJob, WorkerEvent } from '../../types/batch'
import { afterlive, rotation } from '../batch-engine'
import { localHistory, openLibrary, saveVariant } from '../batch-store'
import { mergeHistory, usageFrom } from '../history'
import { MIN_DISTANCE, dHash, mulberry32, nearest } from '../variants'
import { markOf, pack } from './key'
import { variant, type Made } from './library'
import { WIDTH, frameFor, spotFor, thumbnail, tidy, tidyFrame, type Frame } from './recipe'
import { createCanvas, drawFrame, files, lighten, photograph, render, scans, survey } from './render'

/** Encuadres que se comparan en miniatura antes de componer. Cuesta mucho menos que componerlos. */
const SKETCHES = 24
/** Composiciones que se prueban por imagen hasta dar con una distinta y de lectura firme. */
const TRIES = 5

export async function composeBatch(job: BatchJob, { payload, ...look }: NonNullable<BatchJob['v2']>, emit: (event: WorkerEvent) => void) {
  const start = performance.now(), { height, count, batchId, ownerId, express } = job
  const previous = mergeHistory(job.assets?.history ?? [], await localHistory(ownerId))
  const usage = new Map(usageFrom(previous.filter(afterlive)).map(row => [row.asset_id, row]))
  const made = new Set(previous.map(row => row.asset_id + ':' + row.params_key)), mark = await markOf(payload)
  const photos = (job.assets?.photos ?? []).filter(afterlive), random = mulberry32(job.seed)
  const counts = new Map<string, number>(), hashes: bigint[] = []
  const ctx = createCanvas(WIDTH, height), small = createCanvas(72, height === 1920 ? 128 : 64)

  function compose(image: ImageBitmap, asset: Asset): Made | undefined {
    const shot = survey(image), repeated = counts.has(asset.asset_id)
    function sketch() {
      let best: { seed: number; frame: Frame; distance: number } | undefined
      for (let i = 0; i < SKETCHES; i++) {
        const seed = Math.floor(random() * 2 ** 32), frame = tidyFrame(frameFor(seed, shot, height, repeated))
        const distance = nearest(dHash(thumbnail(drawFrame(small, image, { height, frame }))), hashes) ?? 64
        if (!best || distance > best.distance) best = { seed, frame, distance }
        // El código cambia un poco la huella: se pide algo más que el mínimo.
        if (distance >= MIN_DISTANCE + 4) break
      }
      return best!
    }
    let best: Made | undefined, most = 0
    for (let retries = 0; retries < TRIES; retries++) {
      const { seed, frame } = sketch(), scene = photograph(ctx, image, { height, frame })
      const recipe = tidy({ engine: 2, ...look, height, frame, spot: spotFor(seed, scene, look.level, payload.length) })
      if (made.has(asset.asset_id + ':' + pack(recipe, mark))) continue
      const { readings } = render(ctx, scene, payload, recipe, false)
      if (!readings.every(reading => reading.ok)) continue
      const distance = nearest(dHash(thumbnail(ctx.getImageData(0, 0, WIDTH, height))), hashes)
      const different = distance === null || distance >= MIN_DISTANCE, firm = readings.every(reading => reading.firm) && scans(ctx, payload)
      const value = 1 + 200 * +different + 100 * +firm + (distance ?? 64)
      if (value > most) best = { recipe, readings, seed, distance, retries }
      most = Math.max(most, value)
      if (different && firm) return best
    }
    // Ninguna cumple las dos cosas. Se recupera en el lienzo la mejor: distinta antes que firme. Todas se leen.
    if (best) render(ctx, photograph(ctx, image, best.recipe), payload, best.recipe, false)
    return best && { ...best, retries: TRIES }
  }

  const db = await openLibrary(ownerId)
  let unreadable = 0
  try {
    while (hashes.length < count) {
      if (!photos.length) throw new Error(unreadable
        ? 'Con estos ajustes el QR no se lee en ninguna de esas portadas. Prueba con «Seguro» o elige otras.'
        : 'No hay portadas de afterlive disponibles. Revisa la conexión y vuelve a intentarlo.')
      const pool = rotation(photos, counts, usage, express?.maxConsecutive ?? Infinity), photo = pool[Math.floor(random() * pool.length)]
      let image: ImageBitmap
      try { image = lighten(await createImageBitmap(photo.file)) } catch {
        if (express?.coverIds) throw new Error('No se pudo abrir ' + photo.name + '. Elige otra portada.')
        photos.splice(photos.indexOf(photo), 1)
        continue
      }
      try {
        const result = compose(image, photo)
        if (!result) {
          unreadable++
          photos.splice(photos.indexOf(photo), 1)
          continue
        }
        const output = await files(ctx), item = variant(result, output, { ownerId, batchId, index: hashes.length + 1, asset: photo, mark })
        await saveVariant(db, item, output.png)
        made.add(photo.asset_id + ':' + item.params_key)
        counts.set(photo.asset_id, 1 + (counts.get(photo.asset_id) ?? 0))
        hashes.push(output.hash)
        emit({ type: 'progress', item, total: count })
      } finally { image.close() }
    }
  } finally { db.close() }
  emit({ type: 'done', elapsed: performance.now() - start })
}
