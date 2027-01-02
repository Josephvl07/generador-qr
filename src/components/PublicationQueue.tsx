import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, CircleCheck, Clock3, Download, Image as Photo, ListOrdered, LoaderCircle, PackageOpen, Share2 } from 'lucide-react'
import { cloudImage, type CloudRow } from '../lib/cloud'
import { canSharePng, downloadPng, isMobile, savePng } from '../lib/download'
import { levelName } from '../lib/v2/key'
import { usePublicationQueue, type QueueItem, type QueueSession, type QueueSnapshot } from '../lib/queue'
import { categoryName } from './BackgroundLibrary'
import { useBlobUrl } from './Preview'
import './publication-queue.css'

type Queue = ReturnType<typeof usePublicationQueue>
type Preview = (row: CloudRow) => void
const when = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' })
const category = (name: string | null | undefined) => categoryName(name || 'manual')

function QueuePhoto({ row }: { row: CloudRow }) {
  const holder = useRef<HTMLSpanElement>(null)
  const [blob, setBlob] = useState<Blob>()
  const url = useBlobUrl(blob)
  useEffect(() => {
    let active = true
    const load = () => cloudImage(row, true).then(image => {
      if (active) setBlob(image)
    }).catch(() => {})
    if (!window.IntersectionObserver) {
      load()
      return () => { active = false }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      load()
    }, { rootMargin: '100px' })
    observer.observe(holder.current!)
    return () => { active = false; observer.disconnect() }
  }, [row.id, row.storage_path])
  return <span ref={holder} className="queue-photo" aria-hidden="true">
    {url ? <img src={url} alt="" /> : <Photo size={18} />}
  </span>
}

function Consume({ id, sessionId, consume, busy }: Pick<Queue, 'consume' | 'busy'> & { id: string; sessionId?: string }) {
  const [label, setLabel] = useState('')
  return <form className="queue-consume" onSubmit={event => {
    event.preventDefault()
    if (!busy) void consume(id, label.trim(), sessionId)
  }}>
    <input type="text" aria-label={sessionId ? 'Etiqueta de sesión' : 'Etiqueta de uso'} autoComplete="off"
      value={label} maxLength={80} onChange={event => setLabel(event.target.value)} disabled={busy}
      placeholder="Dónde se usó (opcional)" />
    <button className="primary-button" disabled={busy}>
      <Check size={17} aria-hidden="true" />{sessionId ? 'Consumir en sesión' : 'Consumir'}
    </button>
  </form>
}

function Recommendation({ data, queue, preview }: { data: QueueSnapshot; queue: Queue; preview: Preview }) {
  const row = data.next
  return <section className="queue-next">
    <h3>Siguiente recomendada</h3>
    {row ? <>
      <div className="queue-current">
        <button type="button" aria-label={'Ampliar ' + row.background_name} onClick={() => preview(row)}>
          <QueuePhoto key={row.id} row={row} />
        </button>
        <div>
          <strong className="truncate" title={row.background_name}>{row.background_name}</strong>
          <p>{category(row.categoria)}</p>
          <div className="library-badges">
            <span>{levelName(row)}</span>
            <span className={row.scan_ok ? 'readable' : 'warning'}>{row.scan_ok ? 'Legible' : 'Falló'}</span>
            {row.low_diversity && <span className="warning">Baja diversidad</span>}
          </div>
        </div>
      </div>
      <Consume key={row.id} id={row.id} consume={queue.consume} busy={queue.busy} />
      {data.upcoming.length > 0 && <div className="queue-upcoming">
        <span>Después</span>
        {data.upcoming.map(item => <button key={item.id} type="button" onClick={() => preview(item)}
          title={category(item.categoria) + ' · ' + levelName(item)} aria-label={'Ampliar ' + item.background_name}>
          <QueuePhoto row={item} />
        </button>)}
      </div>}
    </> : <p className="queue-empty">{data.available
      ? 'No hay variantes compatibles. Genera un lote con portadas distintas.'
      : data.reserved ? 'Las variantes restantes están reservadas en tus sesiones.'
        : 'Tu cola está vacía. Genera otro lote para añadir variantes.'}</p>}
  </section>
}

function Activity({ data }: { data: QueueSnapshot }) {
  const peak = Math.max(1, ...data.days.map(day => day.count))
  return <section className="queue-activity">
    <h3>Consumo de los últimos 7 días</h3>
    <ol className="queue-chart">
      {data.days.map(({ date, count }, index) => (
        <li key={date} title={date + ' · ' + count}>
          <div>
            <strong>{count}</strong>
            <span style={{ height: (count * 80 / peak) + '%' }} />
          </div>
          <time dateTime={date}>{index === data.days.length - 1 ? 'Hoy' : weekday.format(new Date(date))}</time>
        </li>
      ))}
    </ol>
    <details className="queue-history">
      <summary>Últimos consumos <ChevronDown size={16} aria-hidden="true" /></summary>
      {data.recent.length ? <ol>{data.recent.map(event => <li key={event.generation_id}>
        <div>
          <strong className="truncate" title={event.background_name}>{event.background_name}</strong>
          <span>{category(event.categoria)} · {event.level}</span>
          {event.label && <p>{event.label}</p>}
        </div>
        <time dateTime={event.consumed_at}>{when.format(new Date(event.consumed_at))}</time>
      </li>)}</ol> : <p>Aquí verás las variantes que consumas.</p>}
    </details>
  </section>
}

// En móvil se prepara un archivo antes de cada gesto. En escritorio se envían de uno en uno.
function ExportFiles({ items, finish }: { items: QueueItem[]; finish: (sent: number) => void }) {
  const [{ index, attempt }, setPosition] = useState({ index: 0, attempt: 0 })
  const [file, setFile] = useState<File>()
  const [sharing, setSharing] = useState(false)
  const [failed, setFailed] = useState(false)
  const complete = useRef(finish)
  complete.current = finish
  useEffect(() => {
    let active = true
    if (index === items.length) { complete.current(index); return }
    const item = items[index]
    setFailed(false)
    setFile(undefined)
    cloudImage(item.row).then(blob => {
      if (!active) return
      const png = new File([blob], item.filename, { type: 'image/png' })
      if (isMobile() && canSharePng(png)) { setFile(png); return }
      downloadPng(png)
      window.setTimeout(() => { if (active) setPosition({ index: index + 1, attempt: 0 }) }, 275)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [items, index, attempt])

  async function share() {
    if (!file || sharing) return
    setSharing(true)
    setFailed(false)
    try {
      if (await savePng(file) !== 'cancelled') {
        setFile(undefined)
        setPosition({ index: index + 1, attempt: 0 })
      }
    } catch { setFailed(true) }
    finally { setSharing(false) }
  }

  return <div className="queue-export">
    {failed && <span role="alert">No se pudo guardar el PNG.</span>}
    {file ? <button type="button" className="primary-button" disabled={sharing} onClick={share}>
      <Share2 size={16} aria-hidden="true" />Guardar PNG {index + 1} de {items.length}
    </button> : failed ? <button type="button" className="library-link"
      onClick={() => setPosition({ index, attempt: attempt + 1 })}>Reintentar</button>
      : <span role="status">PNG enviados · {index} de {items.length}</span>}
    <button type="button" className="library-link" disabled={sharing} onClick={() => finish(index)}>Cancelar</button>
  </div>
}

function Session({ session, queue }: { session: QueueSession; queue: Queue }) {
  const [exporting, setExporting] = useState<QueueItem[]>()
  const [sent, setSent] = useState(0)
  const [first] = session.items
  const busy = queue.busy || !!exporting
  if (!first) return null
  return <section className="queue-session">
    <div className="queue-row">
      <h3>Sesión reservada · {session.items.length} {session.items.length === 1 ? 'pendiente' : 'pendientes'}</h3>
      <span><Clock3 size={15} aria-hidden="true" />Vence el <time dateTime={session.expires_at}>
        {when.format(new Date(session.expires_at))}
      </time></span>
    </div>
    <div className="queue-session-grid">
      <div className="queue-session-head">
        <div className="queue-current">
          <QueuePhoto key={first.row.id} row={first.row} />
          <div>
            <strong>{first.filename}</strong>
            <p>{category(first.row.categoria)} · {levelName(first.row)}</p>
            <div className="library-badges">
              <span className={first.row.scan_ok ? 'readable' : 'warning'}>{first.row.scan_ok ? 'Legible' : 'Falló'}</span>
              {first.row.low_diversity && <span className="warning">Baja diversidad</span>}
            </div>
          </div>
        </div>
        {first.eligible
          ? <Consume key={first.row.id} id={first.row.id} sessionId={session.id} busy={busy} consume={queue.consume} />
          : <p>Este fondo o su categoría se usaron hace poco. Continúa con la cola hasta que vuelva a ser compatible.</p>}
      </div>
      <div>
        {exporting ? <ExportFiles items={exporting} finish={count => {
          setSent(count)
          setExporting(undefined)
        }} /> : <div className="queue-row">
          <button className="library-secondary" type="button" disabled={busy} onClick={() => setExporting(session.items)}>
            <Download size={17} aria-hidden="true" />Descargar sesión
          </button>
          {sent > 0 && <span role="status">PNG enviados · {sent}</span>}
        </div>}
        <ol className="queue-files" aria-label="Archivos reservados">
          {session.items.map(item => <li key={item.row.id}>
            <button type="button" disabled={busy} onClick={() => setExporting([item])}
              aria-label={'Descargar ' + item.filename} title={item.filename}>
              <QueuePhoto row={item.row} />
              <span>{item.filename}</span>
              <Download size={16} aria-hidden="true" />
            </button>
          </li>)}
        </ol>
      </div>
    </div>
  </section>
}

function QueueSessions({ queue, data }: { queue: Queue; data: QueueSnapshot }) {
  const [size, setSize] = useState('10')
  const [selected, setSelected] = useState<string>()
  const session = data.sessions.find(one => one.id === selected) ?? data.sessions[0]
  const count = Number(size)
  const valid = Number.isInteger(count) && count >= 1 && count <= 50
  const { progress } = queue
  return <>
    <section className="queue-prepare">
      <div>
        <h3>Variantes por sesión</h3>
        <p>Reserva entre 1 y 50 variantes durante 24 horas. Se verifica cada PNG antes de reservarlo.</p>
      </div>
      <form onSubmit={async event => {
        event.preventDefault()
        if (!valid || queue.busy) return
        const id = await queue.prepare(count)
        if (id) setSelected(id)
      }}>
        <input type="number" inputMode="numeric" min={1} max={50} step={1} disabled={queue.busy}
          aria-label="Variantes por sesión" value={size} onChange={e => setSize(e.target.value)} required />
        <button type="submit" className="library-secondary" disabled={queue.busy || !valid || !data.available}>
          <PackageOpen size={17} aria-hidden="true" />Preparar sesión
        </button>
      </form>
      {progress && <div className="queue-progress" role="status">
        <progress value={progress.current} max={progress.total} aria-label="Verificando PNG" />
        Verificando PNG · {progress.current} de {progress.total}
      </div>}
    </section>
    {session && <>
      {data.sessions.length > 1 && <select aria-label="Sesiones reservadas" disabled={queue.busy}
        value={session.id} onChange={e => setSelected(e.target.value)}>
        {data.sessions.map((one, index) => <option key={one.id} value={one.id}>
          Sesión {index + 1} · {when.format(new Date(one.created_at))} · {one.items.length} pendientes
        </option>)}
      </select>}
      <Session key={session.id + session.items[0]?.row.id} session={session} queue={queue} />
    </>}
  </>
}

export function PublicationQueue({ ownerId, revision, preview }: { ownerId: string; revision: number; preview: Preview }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const queue = usePublicationQueue(ownerId, revision)
  const { data, error, toast, busy } = queue
  return <>
    <section className="publication-queue" aria-label="Cola de publicación">
      <button type="button" className="queue-toggle" aria-label="Cola de publicación"
        aria-expanded={open} aria-controls={panelId} aria-describedby={panelId + '-counts'} onClick={() => {
          if (!open && !busy) queue.refresh()
          setOpen(!open)
        }}>
        <ListOrdered size={20} aria-hidden="true" />Cola de publicación
        <span className="queue-counts" id={panelId + '-counts'}>{data ? <>
          <b>{data.available}</b> {data.available === 1 ? 'variante disponible' : 'variantes disponibles'} en cola,{' '}
          <b>{data.today}</b> {data.today === 1 ? 'consumida' : 'consumidas'} hoy
          {data.reserved > 0 && <> · {data.reserved} {data.reserved === 1 ? 'reservada' : 'reservadas'}</>}
        </> : error ? 'No disponible' : 'Consultando la cola…'}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <div className="queue-body">
          {data && <>
            <div className="queue-summary">
              <Recommendation data={data} queue={queue} preview={preview} />
              <Activity data={data} />
            </div>
            <p className="queue-rules">La cola prioriza el nivel que lleva más tiempo sin usarse y la variante más antigua disponible. Evita repetir los últimos 5 fondos. En las imágenes sin portada de afterlive, también las últimas 3 categorías.</p>
            <QueueSessions data={data} queue={queue} />
          </>}
          {!data && !error && <LoaderCircle size={20} className="animate-spin" aria-label="Cargando cola" />}
          {error && <div className="queue-row alert" role="alert">
            {error}
            <button type="button" className="library-link" disabled={busy} onClick={queue.refresh}>Actualizar cola</button>
          </div>}
        </div>}
      </div>
    </section>
    {toast && <div className="queue-toast" role="status">
      <CircleCheck size={19} aria-hidden="true" />{toast}
    </div>}
  </>
}
