import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Cover } from '../lib/covers'
import { CoverCard, COVER_PAGE_SIZE as pageSize, useCoverFiles } from './CoverCard'
import './cover-picker.css'

const filters = { favorites:'Favoritas', selected:'Elegidas', all:'Biblioteca', batch:'Lote' }
type Filter = keyof typeof filters
type Props = {
  owner: string
  covers: Cover[]
  previous?: string[]
  loading: boolean
  error?: string
  cancel: () => void
  apply: (ids:string[]) => void
}

export function CoverPicker({ owner, covers, previous, loading, error, cancel, apply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const gallery = useRef<HTMLDivElement>(null)
  const [target,setTarget] = useState(String(previous?.length ?? 1))
  const [marked,setMarked] = useState(() => new Set(previous))
  const [search,setSearch] = useState('')
  const [page,setPage] = useState(0)
  const catalog = useMemo(() => {
    const all = covers.filter(row=>row.state==='selected' || row.state==='available')
    const selected = all.filter(row=>row.state==='selected')
    return { all, selected, favorites:selected.filter(row=>row.favorite) }
  },[covers])
  const [filter,setFilter] = useState<Filter>(() => previous ? 'batch' : catalog.selected.length ? 'selected' : 'all')
  const batch = catalog.all.filter(row=>marked.has(row.id))
  const lists = { ...catalog, batch }
  const query = search.trim().replace(/^#/,'')
  const list = query ? lists[filter].filter(row=>String(row.position)===query) : lists[filter]
  const pages = Math.max(1,Math.ceil(list.length/pageSize))
  const current = Math.min(page,pages-1)
  const visible = list.slice(current*pageSize,(current+1)*pageSize)
  const { files, failed, retry } = useCoverFiles(owner,visible.map(row=>row.id).join(','),navigator.onLine)
  const count = Number(target)
  const valid = Number.isInteger(count) && count>=1 && count<=20 && count<=catalog.all.length
  const ready = valid && count===batch.length && !loading && !error

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  },[])
  useEffect(() => { gallery.current?.scrollTo(0,0) },[filter,current,search])

  function toggle(id:string) {
    const next = new Set(marked)
    if (next.has(id)) next.delete(id)
    else if (valid && batch.length<count) next.add(id)
    setMarked(next)
  }

  return <dialog ref={dialog} className="covers cover-picker" aria-labelledby="picker-title"
    onCancel={event=>{event.preventDefault(); cancel()}}>
    <header>
      <h2 id="picker-title">Agregar portada</h2>
      <button type="button" onClick={cancel} aria-label="Cancelar"><X size={21}/></button>
    </header>
    <div className="cover-tools">
      <label>Cuántas portadas usar
        <input aria-label="Cuántas portadas usar" type="number" min="1" max="20" inputMode="numeric"
          value={target} onFocus={e=>e.target.select()} onChange={e=>setTarget(e.target.value)} />
      </label>
      <small>Elige de 1 a 20. Las 20 imágenes se repartirán entre ellas.</small>
    </div>
    <div className="cover-tabs" role="group" aria-label="Ver portadas de afterlive">
      {(Object.keys(filters) as Filter[]).map(key=><button type="button" key={key}
        aria-label={filters[key]} aria-pressed={filter===key}
        onClick={()=>{setFilter(key); setPage(0); setSearch('')}}>
        {filters[key]} <span>{lists[key].length}</span>
      </button>)}
    </div>
    <div className="cover-pager cover-tools">
      <input aria-label="Buscar por número de portada" placeholder="#123" type="search" inputMode="numeric"
        value={search} onChange={e=>{setSearch(e.target.value); setPage(0)}} />
      <div>
        <button type="button" aria-label="Página anterior" disabled={!current}
          onClick={()=>setPage(current-1)}><ChevronLeft size={17}/></button>
        <span aria-live="polite">{current+1} de {pages}</span>
        <button type="button" aria-label="Página siguiente" disabled={current+1>=pages}
          onClick={()=>setPage(current+1)}><ChevronRight size={17}/></button>
      </div>
    </div>
    <div className="picker-gallery" ref={gallery}>
      {error && <p className="import-error" role="alert">{error}</p>}
      {!!failed.size && <div className="cover-retry">Faltan imágenes.
        <button type="button" onClick={retry}>Reintentar</button>
      </div>}
      {!list.length && !error && <p className="cover-empty">{loading ? 'Cargando portadas…'
        : query ? 'No hay una portada con ese número aquí.'
        : filter==='batch' ? 'Marca portadas en cualquiera de las otras pestañas.'
        : 'No hay portadas en esta sección.'}</p>}
      <div className="cover-grid">
        {visible.map(row=><CoverCard key={row.id} row={row} file={files.get(row.id)}
          failed={failed.has(row.id)} active={marked.has(row.id)} toggle={()=>toggle(row.id)}
          disabled={!marked.has(row.id) && (!valid || batch.length>=count || failed.has(row.id))}/>)}
      </div>
    </div>
    <footer>
      <div role="status">
        {!valid ? !catalog.all.length ? 'Sin portadas' : 'Escribe de 1 a '+Math.min(20,catalog.all.length)
          : batch.length>count ? 'Desmarca '+(batch.length-count)+' en Lote'
          : batch.length+' de '+count+' en el lote'}
      </div>
      <button type="button" disabled={!ready} onClick={()=>apply(batch.map(row=>row.id))}>
        <Check size={17}/>Usar {!valid ? 'portadas' : count===1 ? '1 portada' : count+' portadas'}
      </button>
    </footer>
  </dialog>
}
