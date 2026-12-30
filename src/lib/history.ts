import type { Asset, HistoryRow } from '../types/batch'
import { parameters, type Level } from './variants'
import type { Usage } from './express'

/** Una foto importada con otro nombre conserva su identidad. */
export async function fileId(file: Blob) {
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return 'user-' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

// Cuantización conservadora: diferencias imperceptibles no crean combinaciones nuevas.
export function summary(seed: number, level: Level) {
  const p = parameters(seed, level)
  return [p.zoom, p.angle / 3, +p.mirror, p.panX, p.panY, p.hue, p.saturation, p.lightness]
    .map(x => Math.round(1000 * x).toString(36)).join('.')
}

export function mergeHistory(remote: HistoryRow[], local: HistoryRow[]) {
  const rows = new Map(remote.map(row => [row.id, row]))
  for (const item of local) rows.set(item.id, item)
  return [...rows.values()].sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
}

export type Stats = Usage & Pick<Asset, 'name'>

/** Una tanda cuenta una vez para el descanso, aunque repita fondo entre sus imágenes. */
export function usageFrom(rows: HistoryRow[], stats: Stats[] = []): Stats[] {
  const names = new Map(stats.map(s => [s.asset_id, s.name]))
  const byId = new Map<string, Stats>()
  const batches = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.batch_id || !r.asset_id || !r.categoria) continue
    const batch = batches.get(r.batch_id) ?? new Set<string>()
    batch.add(r.asset_id)
    batches.set(r.batch_id, batch)
    const metric = byId.get(r.asset_id) ?? {
      asset_id: r.asset_id, categoria: r.categoria, veces_usado: 0, ultima_fecha: r.created_at,
      name: names.get(r.asset_id) ?? r.asset_id, consecutive: 0,
    }
    metric.veces_usado++
    byId.set(r.asset_id, metric)
  }
  for (const metric of byId.values()) {
    for (const ids of batches.values()) {
      if (!ids.has(metric.asset_id)) break
      metric.consecutive++
    }
  }
  return [...byId.values()]
}
