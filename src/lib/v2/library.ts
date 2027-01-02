/** Lo que se guarda de cada imagen de V2: los mismos datos que ya usan la galería, las subidas y la cola. */
import type { Asset, LocalVariant } from '../../types/batch'
import { MIN_DISTANCE } from '../variants'
import { STORED_LEVEL, pack } from './key'
import { WIDTH, type Recipe } from './recipe'
import type { Files } from './render'
import type { Reading } from './verify'

export type Made = {
  recipe: Recipe; readings: Reading[]; seed: number
  /** Diferencia con la imagen más parecida de su grupo, o nada si es la primera. */
  distance: number | null; retries: number
}
type Origin = { ownerId: string; batchId: string; index: number; asset: Asset; mark: string }

export function variant({ recipe, readings, seed, distance, retries }: Made, { hash, thumbnail }: Files, origin: Origin): LocalVariant {
  const id = crypto.randomUUID(), now = Date.now(), { spot, height } = recipe, { ownerId, batchId, index, asset, mark } = origin
  const [scan250, scan200] = readings.map(reading => reading.ok)
  return {
    id, owner_id: ownerId, created_at: new Date(now).toISOString(), filename: `${id.slice(0, 5)}-${now}-${seed}.png`, seed,
    batchId, batch_id: batchId, index, asset_id: asset.asset_id, categoria: asset.categoria, background_name: asset.name,
    level: STORED_LEVEL[recipe.level], params_key: pack(recipe, mark), width: WIDTH, height, thumbnail,
    pending_upload: true, storage_path: null, hash: hash.toString(16).padStart(16, '0'),
    scan250, scan200, scan_ok: scan250 && scan200, scanRetries: 0, diversityRetries: retries,
    min_hamming_distance: distance, low_diversity: distance !== null && distance < MIN_DISTANCE,
    qrSize: Math.round(spot.side * WIDTH), qrAngle: spot.angle, center: [Math.round(spot.x * WIDTH), Math.round(spot.y * height)],
  }
}
