import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Bookmark, BookmarkMinus, BookmarkPlus, Check,
  ChevronLeft, ChevronRight, Image as Photo, LoaderCircle, RefreshCw,
  RotateCcw, SquareCheckBig, Star, StarOff, Trash2, WifiOff, X } from 'lucide-react'
import { coverFiles, CoverError, setCoverFavorite, setCoverState, syncCovers, type Cover } from '../lib/covers'
import { useBlobUrl } from '../components/Preview'
import './portadas.css'

type Props = {
  ownerId: string
  covers: Cover[]
  loading: boolean
  error?: string
  refresh: () => Promise<void>
  busy: boolean
  onUseCovers?: () => void
  returnDesigner?: boolean
  onChooseCover?: (cover: Cover) => void
}

const pageSize = 24
const tabs = { all: 'Todas', selected: 'Elegidas', favorite: 'Favoritas', trash: 'Papelera' }
type Filter = keyof typeof tabs
type Confirmation = { target: 'trash' | 'removed'; rows: Cover[] }

// Una página puede cambiar mientras responde el servidor. Acabar solo la petición
// en curso y descartar las pendientes antes de comenzar las de la nueva página.
function useCoverFiles(owner: string, ids: string, online: boolean) {
  const cache = useRef(new Map<string, File>())
  const serial = useRef(Promise.resolve())
  const [files, setFiles] = useState<Map<string, File>>(new Map())
  const [failed, setFailed] = useState<Set<string>>(new Set())
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    const visible = ids ? ids.split(',') : []
    setFailed(new Set())
    serial.current = serial.current.then(async () => {
      if (cancelled) return
      const saved = cache.current
      const missing = visible.filter(id => !saved.has(id))
      for (let i = 0; i < missing.length; i += 4) {
        if (cancelled) return
        const group = missing.slice(i, i + 4)
        let received: Map<string, File>
        try { received = await coverFiles(owner, group) }
        catch { received = new Map() }
        if (cancelled) return
        for (const id of group) {
          const file = received.get(id)
          if (file) saved.set(id, file)
        }
        // Retener hasta dos páginas de archivos comprimidos, nunca la galería entera.
        for (const id of saved.keys()) {
          if (saved.size <= pageSize * 2) break
          if (!visible.includes(id)) saved.delete(id)
        }
        setFiles(new Map(saved))
        const unavailable = group.filter(id => !saved.has(id))
        if (unavailable.length) setFailed(old => new Set([...old, ...unavailable]))
      }
    })
    return () => { cancelled = true }
  }, [owner, ids, online, attempt])

  return { files, failed, retry: () => setAttempt(n => n + 1) }
}

function CoverPhoto({ file, failed }: { file?: File; failed: boolean }) {
  const src = useBlobUrl(file)
  if (src) return <img alt="" src={src} loading="lazy" decoding="async" />
  return failed ? <span className="cover-missing"><Photo size={19} />Sin vista previa</span>
    : <LoaderCircle className="motion-safe:animate-spin" size={20} aria-hidden="true" />
}

function Confirm({ request, cancel, confirm, locked }: {
  request: Confirmation
  cancel: () => void
  confirm: () => void
  locked: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const permanent = request.target === 'removed'
  const total = request.rows.length
  return <dialog ref={dialog} className="cover-dialog" aria-labelledby="cover-confirm-title"
    aria-describedby="cover-confirm-message" onCancel={event => { event.preventDefault(); cancel() }}>
    <h2 id="cover-confirm-title">{permanent ? '¿Eliminar definitivamente' : '¿Enviar a la papelera'} {total} {total === 1 ? 'portada' : 'portadas'}?</h2>
    <p className="cover-ids">{request.rows.slice(0, 12).map(row => '#' + row.position).join(', ')}
      {total > 12 && ' y ' + (total - 12) + ' más'}</p>
    <p id="cover-confirm-message">{permanent
      ? 'Se eliminarán solo de este generador. No podrás restaurarlas.'
      : 'Podrás restaurarlas desde la papelera. Volverán sin selección ni estrella.'} Los originales de AfterliveHub se conservan.</p>
    <div>
      <button type="button" onClick={cancel}>Cancelar</button>
      <button type="button" className="cover-danger" disabled={locked} onClick={confirm}>
        {permanent ? 'Confirmar eliminación' : 'Confirmar envío'}
      </button>
    </div>
  </dialog>
}

export default function Portadas(props: Props) {
  return <Gallery key={props.ownerId} {...props} />
}

function Gallery({ ownerId, covers, loading, error, refresh, busy, onUseCovers, onChooseCover, returnDesigner }: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(0)
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [jump, setJump] = useState('')
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const [saving, setSaving] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [question, setQuestion] = useState<Confirmation>()
  const top = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  const paused = loading || saving
  const locked = paused || busy || !online
  const inTrash = filter === 'trash'

  useEffect(() => {
    const connection = () => setOnline(navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    return () => {
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4200)
    return () => window.clearTimeout(timer)
  }, [notice])

  const lists = useMemo(() => {
    const ordered = covers.filter(row => row.state !== 'removed').sort((a, b) => a.position - b.position)
    return {
      all: ordered.filter(row => row.state === 'available' || row.state === 'selected'),
      selected: ordered.filter(row => row.state === 'selected'),
      favorite: ordered.filter(row => row.state === 'selected' && row.favorite),
      trash: ordered.filter(row => row.state === 'trash'),
    }
  }, [covers])
  const list = lists[filter]
  const pages = Math.max(1, Math.ceil(list.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = list.slice(current * pageSize, (current + 1) * pageSize)
  const { files, failed, retry } = useCoverFiles(ownerId, visible.map(row => row.id).join(','), online)
  const markedRows = list.filter(row => marked.has(row.id))
  const count = markedRows.length
  const onlySelected = count > 0 && markedRows.every(row => row.state === 'selected')
  const onPage = visible.filter(row => marked.has(row.id)).length
  const wholePage = onPage === visible.length

  function toggle(rows: Cover[], add: boolean) {
    setMarked(previous => {
      const next = new Set(previous)
      for (const row of rows) {
        if (add) next.add(row.id)
        else next.delete(row.id)
      }
      return next
    })
  }

  function navigate(next: number, position?: number) {
    setPage(next)
    setJump('')
    setFailure('')
    requestAnimationFrame(() => {
      const card = grid.current?.querySelector<HTMLButtonElement>('[data-position="' + position + '"]')
      if (card) {
        card.focus({ preventScroll: true })
        card.scrollIntoView({ block: 'center' })
      } else top.current?.scrollIntoView({ block: 'start' })
    })
  }

  async function update(target?: Cover['state'] | 'favorite' | 'unfavorite', rows: Cover[] = []) {
    if (active.current || paused || !online || (target && busy)) return
    active.current = true
    setSaving(true)
    setFailure('')
    setNotice('')
    setQuestion(undefined)
    let saved = false
    try {
      if (target) {
        if (target === 'favorite' || target === 'unfavorite') {
          const favorite = target === 'favorite'
          const ids = rows.filter(row => row.state === 'selected' && Boolean(row.favorite) !== favorite).map(row => row.id)
          if (!ids.length) return
          await setCoverFavorite(ownerId, ids, favorite)
        } else {
          const ids = rows.filter(row => target === 'removed' ? inTrash && row.state === 'trash'
            : target !== row.state).map(row => row.id)
          if (!ids.length) return
          await setCoverState(ownerId, ids, target)
        }
        saved = true
        setMarked(new Set())
      } else await syncCovers(ownerId,true)
      await refresh()
      const message = target === 'removed' ? 'Eliminadas del generador' : target === 'trash' ? 'Enviadas a la papelera'
        : target === 'favorite' || target === 'unfavorite' ? 'Favoritas actualizadas'
        : target === 'available' && inTrash ? 'Restauradas' : target ? 'Selección guardada' : 'Galería actualizada'
      setNotice(message + '.')
    } catch (reason) {
      // Al marcar varias páginas, una parte de las actualizaciones puede haberse confirmado.
      if (target && !saved) await refresh().catch(() => {})
      setFailure(reason instanceof CoverError ? reason.message : saved
        ? 'El cambio se guardó. Actualiza la galería para verlo.'
        : 'No se pudo completar la operación. Comprueba tu conexión y vuelve a intentarlo.')
      top.current?.scrollIntoView({ block: 'start' })
    } finally {
      setSaving(false)
      active.current = false
    }
  }

  return <main className="studio-inner covers">
    <div className="cover-links">
      <a href={returnDesigner?'#disenador':'#generador'} onClick={onUseCovers}><ArrowLeft size={17} />{returnDesigner ? 'Volver al diseñador' : onUseCovers ? 'Usar en el generador' : 'Volver al generador'}</a>
      <button type="button" onClick={() => { retry(); void update() }} disabled={paused || !online}>
        <RefreshCw size={16} className={paused ? 'motion-safe:animate-spin' : ''} />Actualizar
      </button>
    </div>
    <div className="studio-heading">
      <h1>Portadas de afterlive</h1>
      {onChooseCover && !inTrash && <p><strong>Usar portada</strong> abre una foto sin cambiar tu selección.</p>}
      {filter === 'all' && <p>Marca varias y pulsa <strong>Añadir a mi selección</strong>. En Elegidas puedes guardar favoritas.</p>}
      {filter === 'selected' && <p>Marca portadas y pulsa <strong>Añadir a favoritas</strong>. Si salen de Elegidas, pierden la estrella.</p>}
      {filter === 'favorite' && <p>Quitar la estrella conserva la portada en Elegidas. Sacarla de tu selección o enviarla a la papelera borra la estrella.</p>}
      {inTrash && <p>Puedes restaurar estas portadas o eliminarlas definitivamente del generador.</p>}
      <p>Los originales de AfterliveHub se conservan.</p>
    </div>
    {!online && <p className="cover-offline" role="status"><WifiOff size={17} />Sin conexión. Puedes ver portadas guardadas o volver al generador. Para guardar cambios, vuelve a conectarte.</p>}
    {busy && <p role="status">Podrás guardar los cambios cuando termine la generación.</p>}
    {error && <p role="alert" className="import-error">{error}</p>}
    <div className="cover-tools" ref={top}>
      <div role="group" aria-label="Filtrar portadas" className="cover-tabs">
        {(Object.keys(tabs) as Filter[]).map(value => <button key={value} type="button"
          aria-pressed={value === filter} aria-label={tabs[value]} disabled={saving}
          onClick={() => {
            if (filter === value) return
            setMarked(new Set())
            setFilter(value)
            setPage(0)
            setJump('')
            setFailure('')
          }}>{tabs[value]} <span>{lists[value].length}</span></button>)}
      </div>
      <form onSubmit={event => {
        event.preventDefault()
        const number = Number(jump.trim().replace(/^#/, ''))
        const index = list.findIndex(row => row.position === number)
        if (index < 0) setFailure('Ese número no está en «' + tabs[filter] + '». Revisa el número o cambia de filtro.')
        else navigate(Math.floor(index / pageSize), number)
      }}>
        <label>Ir a la portada<input aria-label="Número de portada" type="text" inputMode="numeric"
          placeholder="#123" required value={jump} disabled={!list.length || saving}
          onChange={event => setJump(event.target.value)} /></label>
        <button type="submit" disabled={!list.length || saving}>Ir</button>
      </form>
    </div>
    {failure && <p role="alert" className="import-error">{failure}</p>}
    {notice && <p role="status" className="cover-notice"><Check size={17} />{notice}</p>}
    {!list.length ? <div className="cover-empty" role="status">
      {loading ? <><LoaderCircle size={25} className="motion-safe:animate-spin" />Cargando portadas…</>
        : inTrash ? 'La papelera está vacía.' : filter === 'selected'
          ? 'Aún no hay elegidas. Marca portadas en Todas para crear tu selección.'
          : filter === 'favorite' ? 'Aún no hay favoritas. En Elegidas, marca las que prefieras y pulsa Añadir a favoritas.'
          : 'No hay portadas disponibles.'}
    </div> : <>
      <div className="cover-pager">
        <button type="button" disabled={saving} onClick={() => toggle(visible, !wholePage)}>
          <SquareCheckBig size={17} />{wholePage ? 'Desmarcar página' : 'Marcar página'}
        </button>
        <div>
          <button type="button" aria-label="Página anterior" disabled={saving || !current}
            onClick={() => navigate(current - 1)}><ChevronLeft size={19} /></button>
          <span aria-live="polite"><span>Página </span>{current + 1} de {pages}</span>
          <button type="button" aria-label="Página siguiente" disabled={saving || current === pages - 1}
            onClick={() => navigate(current + 1)}><ChevronRight size={19} /></button>
        </div>
      </div>
      {failed.size > 0 && online && <div className="cover-retry">
        No se pudieron cargar algunas portadas.
        <button type="button" onClick={retry}>Reintentar</button>
      </div>}
      <div className="cover-grid" ref={grid}>
        {visible.map(row => <div className="cover-cell" key={row.id}>
          <button className="cover-card" data-position={row.position}
            type="button" aria-label={'Marcar portada #' + row.position} aria-pressed={marked.has(row.id)}
            aria-describedby={row.state === 'selected' ? 'chosen-' + row.id : undefined}
            disabled={saving} onClick={() => toggle([row], !marked.has(row.id))}>
            <CoverPhoto file={files.get(row.id)} failed={failed.has(row.id)} />
            <span className="cover-check" aria-hidden="true">{marked.has(row.id) && <Check size={16} strokeWidth={3} />}</span>
            {row.state === 'selected' && row.favorite && <span className="cover-star" aria-hidden="true">
              <Star size={17} fill="currentColor" />
            </span>}
            <span className="cover-caption">#{row.position}
              {row.state === 'selected' && <span id={'chosen-' + row.id}>
                <Bookmark size={13} fill="currentColor" />Elegida{row.favorite && <span className="sr-only"> y favorita</span>}
              </span>}
            </span>
          </button>
          {onChooseCover && !inTrash && <button type="button" className="cover-use" disabled={paused || busy}
            aria-label={'Usar portada #' + row.position} onClick={() => onChooseCover(row)}>
            Usar portada <ArrowUpRight size={16} />
          </button>}
        </div>)}
      </div>
      {count > 0 && <section className="cover-actions" aria-label="Acciones para portadas marcadas">
        <div className="cover-marked">
          <span role="status">{count} {count === 1 ? 'marcada' : 'marcadas'}
            {count > onPage && <small> · {count - onPage} en otras páginas</small>}
          </span>
          <button type="button" disabled={saving} onClick={() => setMarked(new Set())}><X size={16} />Quitar marcas</button>
        </div>
        <div className="cover-buttons">
          {inTrash ? <>
            <button type="button" disabled={locked} onClick={() => void update('available', markedRows)}>
              <RotateCcw size={16} />Restaurar</button>
            <button type="button" disabled={locked} className="cover-danger"
              onClick={() => setQuestion({ target: 'removed', rows: markedRows })}>
              <Trash2 size={16} />Eliminar definitivamente</button>
          </> : <>
            {markedRows.some(row => row.state === 'available') &&
              <button type="button" className="cover-save" disabled={locked} onClick={() => void update('selected', markedRows)}>
                <BookmarkPlus size={16} />Añadir a mi selección</button>}
            {onlySelected && markedRows.some(row => !row.favorite) &&
              <button type="button" className="cover-save" disabled={locked} onClick={() => void update('favorite', markedRows)}>
                <Star size={16} />Añadir a favoritas</button>}
            {onlySelected && markedRows.some(row => row.favorite) &&
              <button type="button" disabled={locked} onClick={() => void update('unfavorite', markedRows)}>
                <StarOff size={16} />Quitar de favoritas</button>}
            {markedRows.some(row => row.state === 'selected') &&
              <button type="button" disabled={locked} onClick={() => void update('available', markedRows)}>
                <BookmarkMinus size={16} />Sacar de mi selección</button>}
            <button type="button" disabled={locked} className="cover-danger"
              onClick={() => setQuestion({ target: 'trash', rows: markedRows })}>
              <Trash2 size={16} />Enviar a papelera</button>
          </>}
        </div>
      </section>}
    </>}
    {question && <Confirm request={question} locked={locked} cancel={() => setQuestion(undefined)}
      confirm={() => void update(question.target, question.rows)} />}
  </main>
}
