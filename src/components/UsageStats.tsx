import { useEffect, useState } from 'react'
import { ChartNoAxesColumn, ChevronDown } from 'lucide-react'
import { getUsage } from '../lib/assets'
import { categoryName } from './BackgroundLibrary'

type Ranking = { id: string; name: string; count: number }

function TopThree({ title, entries }: { title: string; entries: Ranking[] }) {
  const top = entries.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')).slice(0, 3)
  return <section>
    <h3>{title}</h3>
    <ol>{top.map(({ id, name, count }) => <li key={id}>
      <span className="truncate" title={name}>{name}</span>
      <span className="usage-scale" aria-hidden="true">
        <span style={{ width: (100 * count / top[0].count) + '%' }} />
      </span>
      <span>{count} {count === 1 ? 'uso' : 'usos'}</span>
    </li>)}</ol>
  </section>
}

export function UsageStats({ ownerId, revision }: { ownerId: string; revision: number }) {
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getUsage>>>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let closed = false
    setError(false)
    getUsage(ownerId).then(data => { if (!closed) setStats(data) })
      .catch(() => { if (!closed) setError(true) })
    return () => { closed = true }
  }, [ownerId, revision, retry])

  const totals = new Map<string, number>()
  const assets: Ranking[] = []
  for (const { categoria, asset_id, name, veces_usado } of stats ?? []) {
    if (veces_usado <= 0) continue
    totals.set(categoria, (totals.get(categoria) ?? 0) + veces_usado)
    assets.push({ id: asset_id, name: name || categoryName(categoria), count: veces_usado })
  }
  const categories = [...totals].map(([id, count]) => ({ id, count, name: categoryName(id) }))
  return <details className="usage-panel">
    <summary>
      <ChartNoAxesColumn size={19} aria-hidden="true" />Estadísticas de fondos
      {assets.length > 0 && <span>{assets.length} {assets.length === 1 ? 'fondo' : 'fondos'}</span>}
      <ChevronDown size={17} aria-hidden="true" />
    </summary>
    {error ? <div className="usage-message">
      No se pudieron consultar las estadísticas.
      <button className="asset-link" type="button" onClick={() => setRetry(value => value + 1)}>Reintentar</button>
    </div> : assets.length ? <div className="usage-breakdown">
      <TopThree title="Fondos más usados" entries={assets} />
      <TopThree title="Categorías más usadas" entries={categories} />
    </div> : <p className="usage-message">{stats ? 'Genera un lote para ver los fondos más usados.' : 'Cargando estadísticas…'}</p>}
  </details>
}
