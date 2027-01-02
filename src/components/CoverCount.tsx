import { Images } from 'lucide-react'

/** Cuántas portadas participan y el acceso a la galería. */
export function CoverCount({ count, reading, individual, favorites, selected }: {
  count: number; reading: boolean; individual?: number; favorites: boolean; selected: boolean
}) {
  const s = count === 1 ? '' : 's'
  return <div className="cover-count">
    <span>{reading && !count ? 'Cargando portadas…' : individual ? 'Portada #' + individual
      : count + ' portada' + s + (favorites ? ' favorita' + s : selected ? ' elegida' + s : ' disponible' + s)}</span>
    <a href="#portadas"><Images size={16} aria-hidden="true" />Elegir portadas</a>
  </div>
}
