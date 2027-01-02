import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Download, Images, LoaderCircle, Share2, Trash2, X } from 'lucide-react'
import { useBlobUrl } from '../components/Preview'
import { UsageStats } from '../components/UsageStats'
import { StyleStats } from '../components/StylePanels'
import { STYLE_LABELS } from '../lib/designer-store'
import { PublicationQueue } from '../components/PublicationQueue'
import { categoryName } from '../components/BackgroundLibrary'
import { cloudImage, deleteImage, listPage, type CloudRow, type LibraryFilter } from '../lib/cloud'
import { canSharePng, downloadPng, isMobile, pngFile, savePng } from '../lib/download'
import { LEVELS } from '../lib/variants'
import { CAMOUFLAGE_NAMES, levelName } from '../lib/v2/key'
import { AdjustButton, type Adjust } from '../components/v2/AdjustButton'
import './biblioteca.css'

type LibraryProps = { ownerId: string; revision: number; onDeleted: (id: string) => void; adjust: Adjust }
const emptyFilter: LibraryFilter = { date: '', level: '' }
const shortDate = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', year: 'numeric' })
const fullDate = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short' })

function useGallery(ownerId: string, filter: LibraryFilter, revision: number) {
  const [rows, setRows] = useState<CloudRow[]>([])
  const [status, setStatus] = useState<'loading' | 'more' | 'done' | 'error'>('loading')
  const load = useRef<() => void>(() => {})
  const next = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let active = true
    let busy = false
    let after: CloudRow | undefined
    setRows([])
    load.current = async () => {
      if (busy || !active) return
      busy = true
      setStatus('loading')
      try {
        const page = await listPage(ownerId, filter, after)
        if (!active) return
        after = page.at(-1)
        setRows(previous => [...previous, ...page])
        setStatus(page.length === 20 ? 'more' : 'done')
      } catch {
        if (active) setStatus('error')
      } finally {
        busy = false
      }
    }
    load.current()
    return () => { active = false }
  }, [ownerId, filter, revision])

  useEffect(() => {
    if (status !== 'more' || !next.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) load.current()
    }, { rootMargin: '120px' })
    observer.observe(next.current)
    return () => observer.disconnect()
  }, [status, rows.length])
  return { rows, setRows, status, next, load }
}

function Badges({ row }: { row: CloudRow }) {
  return (
    <span className="library-badges">
      <span>{levelName(row)}</span>
      <span className={row.scan_ok ? 'readable' : 'warning'}>
        {row.scan_ok ? <Check size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />}
        {row.scan_ok ? 'Legible' : 'Falló'}
      </span>
      {row.low_diversity && <span className="warning">Baja diversidad</span>}
    </span>
  )
}

function Thumbnail({ row, open }: { row: CloudRow; open: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [nearby, setNearby] = useState(!('IntersectionObserver' in window))
  const [blob, setBlob] = useState<Blob>()
  const [failed, setFailed] = useState(false)
  const url = useBlobUrl(blob)

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { rootMargin: '360px' })
    observer.observe(button.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!nearby) { setBlob(undefined); return }
    let active = true
    setFailed(false)
    cloudImage(row, true).then(image => { if (active) setBlob(image) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [row, nearby])

  return (
    <button ref={button} type="button" className="library-item" onClick={open} aria-haspopup="dialog">
      <span className="library-thumb">
        {url ? <img alt="" src={url} loading="lazy" decoding="async" /> :
          failed ? 'Abrir original' : <Images size={26} aria-hidden="true" />}
      </span>
      <strong className="truncate" title={row.background_name}>{row.background_name}</strong>
      <time dateTime={row.created_at}>{shortDate.format(new Date(row.created_at))}</time>
      <Badges row={row} />
    </button>
  )
}

function Modal({ close, locked, children }: { close: () => void; locked: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby="library-dialog-title" className="library-dialog"
      onCancel={event => { event.preventDefault(); if (!locked) close() }}
      onClick={event => { if (!locked && event.target === event.currentTarget) close() }}>
      <div>{children}</div>
    </dialog>
  )
}

function Detail({ row, adjust, close, removed }: { row: CloudRow; adjust: Adjust; close: () => void; removed: () => void }) {
  const [file, setFile] = useState<File>()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const url = useBlobUrl(file)
  useEffect(() => {
    let active = true
    setFailed(false)
    cloudImage(row).then(blob => { if (active) setFile(pngFile(row, blob)) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [row, attempt])

  async function save() {
    if (!file || busy) return
    setBusy(true)
    setError('')
    try { await savePng(file) }
    catch { setError('No se pudo guardar el PNG. Vuelve a intentarlo.') }
    finally { setBusy(false) }
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      await deleteImage(row)
      removed()
    } catch {
      setError('No se pudo completar el borrado. Vuelve a intentarlo.')
      setBusy(false)
    }
  }
  return (
    <Modal close={close} locked={busy}>
      <div className="library-detail">
        <div className="library-full">
          {url ? <img src={url} alt={'Variante de ' + row.background_name} /> :
            failed ? <div role="alert">No se pudo abrir la imagen.
              <button type="button" className="library-link" onClick={() => setAttempt(attempt + 1)}>Reintentar</button>
            </div> : <LoaderCircle className="animate-spin" aria-label="Cargando PNG" />}
        </div>
        <section>
          <div className="library-detail-title">
            <h2 id="library-dialog-title">{row.background_name}</h2>
            <button type="button" className="library-close" aria-label="Cerrar vista" disabled={busy} onClick={close}>
              <X size={22} aria-hidden="true" />
            </button>
          </div>
          <Badges row={row} />
          <dl>
            <div><dt>Fecha</dt><dd>{fullDate.format(new Date(row.created_at))}</dd></div>
            {row.categoria && <div><dt>Categoría</dt><dd>{categoryName(row.categoria)}</dd></div>}
            {row.qr_style && <div><dt>Estilo QR</dt><dd>{STYLE_LABELS[row.qr_style]}</dd></div>}
            <div><dt>Formato</dt><dd>{row.width} × {row.height} px</dd></div>
            <div><dt>Distancia mínima</dt><dd>{row.min_hamming_distance === null ? 'Primera imagen' : row.min_hamming_distance + ' bits'}</dd></div>
            <div><dt>Semilla</dt><dd>{row.seed}</dd></div>
          </dl>
          {confirm ? (
            <div className="library-confirm">
              <p role="alert">¿Borrar esta imagen de la biblioteca? Esta acción no se puede deshacer.</p>
              <div className="library-actions">
                <button type="button" className="library-secondary" disabled={busy}
                  onClick={() => { setConfirm(false); setError('') }}>Cancelar</button>
                <button type="button" className="primary-button" disabled={busy} onClick={remove}>
                  {busy ? 'Borrando…' : 'Confirmar borrado'}
                </button>
              </div>
            </div>
          ) : (
            <div className="library-actions">
              <button type="button" className="primary-button" disabled={!file || busy} onClick={save}>
                <Download size={18} aria-hidden="true" />Descargar PNG
              </button>
              <button type="button" className="library-secondary library-remove" disabled={busy}
                onClick={() => { setConfirm(true); setError('') }}>
                <Trash2 size={17} aria-hidden="true" />Borrar
              </button>
              <AdjustButton item={row} png={file} adjust={adjust} disabled={busy} close={close} />
            </div>
          )}
          {error && <p className="alert" role="alert">{error}</p>}
        </section>
      </div>
    </Modal>
  )
}

function DownloadAll({ ownerId, filter, close }: { ownerId: string; filter: LibraryFilter; close: () => void }) {
  const [file, setFile] = useState<File>()
  const [count, setCount] = useState(0)
  const [done, setDone] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sharing, setSharing] = useState(false)
  const resume = useRef<(advance?: boolean) => void>(() => {})
  useEffect(() => {
    let active = true
    let page: CloudRow[] = []
    let index = 0
    let more = true
    const advance = () => { index++; setCount(value => value + 1) }
    // Solo se conserva una página de metadatos y se prepara un PNG a la vez.
    resume.current = async (shared = false) => {
      setFailed(false)
      if (shared) { advance(); setFile(undefined) }
      try {
        while (active) {
          if (index === page.length) {
            if (!more) { setDone(true); return }
            page = await listPage(ownerId, filter, page.at(-1))
            if (!active) return
            index = 0
            more = page.length === 20
            if (!page.length) { setDone(true); return }
          }
          const row = page[index]
          const blob = await cloudImage(row)
          if (!active) return
          const png = pngFile(row, blob)
          if (isMobile() && canSharePng(png)) {
            setFile(png)
            return // Cada llamada a navigator.share necesita un gesto nuevo.
          }
          downloadPng(png)
          advance()
          await new Promise(resolve => setTimeout(resolve, 250))
        }
      } catch { if (active) setFailed(true) }
    }
    resume.current()
    return () => { active = false }
  }, [ownerId, filter])

  async function share() {
    if (!file || sharing) return
    setSharing(true)
    setFailed(false)
    try {
      if (await savePng(file) !== 'cancelled') resume.current(true)
    } catch { setFailed(true) }
    finally { setSharing(false) }
  }
  return (
    <Modal close={close} locked={sharing}>
      <section className="library-bulk">
        <h2 id="library-dialog-title">Descargar todas</h2>
        <p>{file ? 'Guarda cada PNG desde el panel del teléfono. Después podrás abrir el siguiente.'
          : 'Cada PNG se descarga por separado. Permite las descargas múltiples si el navegador te lo pide.'}</p>
        <strong role="status">{done ? 'Proceso terminado' : 'PNG enviados'} · {count}</strong>
        {failed && <p className="alert" role="alert">No se pudo guardar la siguiente imagen.</p>}
        <div className="library-actions">
          {file && <button type="button" className="primary-button" disabled={sharing} onClick={share}>
            <Share2 size={18} aria-hidden="true" />Guardar PNG {count + 1}
          </button>}
          {failed && !file && <button type="button" className="primary-button" onClick={() => resume.current()}>Reintentar</button>}
          <button type="button" className="library-secondary" disabled={sharing} onClick={close}>
            {done ? 'Cerrar' : 'Cancelar'}
          </button>
        </div>
      </section>
    </Modal>
  )
}

export default function Biblioteca({ ownerId, revision, onDeleted, adjust }: LibraryProps) {
  const [filter, setFilter] = useState(emptyFilter)
  const [selected, setSelected] = useState<CloudRow>()
  const [downloading, setDownloading] = useState(false)
  const [deletions, setDeletions] = useState(0)
  const { rows, setRows, status, next, load } = useGallery(ownerId, filter, revision)
  const filtered = !!(filter.date || filter.level)
  return (
    <main className="studio-inner library">
      <div className="studio-heading library-heading">
        <div>
          <h1>Biblioteca</h1>
          <p>Tus imágenes en la nube, de la más reciente a la más antigua.</p>
        </div>
        <button type="button" className="primary-button" disabled={!rows.length} onClick={() => setDownloading(true)}>
          <Download size={18} aria-hidden="true" />Descargar todas
        </button>
      </div>
      <PublicationQueue ownerId={ownerId} revision={revision + deletions} preview={setSelected} />
      <UsageStats ownerId={ownerId} revision={revision} />
      <StyleStats owner={ownerId} revision={revision + deletions} />
      <div className="library-filters" role="group" aria-label="Filtros de la biblioteca">
        <label>Fecha
          <input type="date" value={filter.date} onChange={e => setFilter({ ...filter, date: e.target.value })} />
        </label>
        <label>Nivel
          <select value={filter.level} onChange={e => setFilter({ ...filter, level: e.target.value })}>
            <option value="">Todos los niveles</option>
            {Object.keys(LEVELS).map(level => <option key={level}>{level}</option>)}
            {Object.entries(CAMOUFLAGE_NAMES).map(([level, name]) => <option key={level} value={'v2.' + level[0]}>V2 · {name}</option>)}
          </select>
        </label>
        {filtered && <button type="button" className="library-link" onClick={() => setFilter(emptyFilter)}>
          <X size={16} aria-hidden="true" />Limpiar filtros
        </button>}
      </div>
      <div className="library-grid">
        {rows.map(row => <Thumbnail key={row.id} row={row} open={() => setSelected(row)} />)}
      </div>
      <div className="library-footer">
        {status === 'loading' && <p role="status"><LoaderCircle size={19} className="animate-spin" aria-hidden="true" />Cargando imágenes…</p>}
        {status === 'error' && <p role="alert">No se pudo cargar la biblioteca.</p>}
        {(status === 'more' || status === 'error') && <button type="button" ref={next} className="library-secondary"
          onClick={() => load.current()}>{status === 'error' ? 'Reintentar' : 'Cargar más'}</button>}
        {status === 'done' && !rows.length && <div className="library-empty" role="status">
          <Images size={34} aria-hidden="true" />
          <h2>{filtered ? 'Sin coincidencias' : 'Tu biblioteca está vacía'}</h2>
          <p>{filtered ? 'Prueba otra fecha o nivel.' : 'Las imágenes de tus lotes aparecerán aquí cuando se suban a la nube.'}</p>
        </div>}
      </div>
      {selected && <Detail row={selected} adjust={adjust} close={() => setSelected(undefined)} removed={() => {
        setRows(items => items.filter(item => item.id !== selected.id))
        setDeletions(value => value + 1)
        setSelected(undefined)
        onDeleted(selected.id)
      }} />}
      {downloading && <DownloadAll ownerId={ownerId} filter={filter} close={() => setDownloading(false)} />}
    </main>
  )
}
