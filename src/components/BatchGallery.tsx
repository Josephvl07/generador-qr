import { useEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import type { LocalVariant } from '../types/batch'
import type { BatchState } from '../lib/useBatch'
import { localPng } from '../lib/batch-store'
import { isMobile, savePng } from '../lib/download'
import { useBlobUrl } from './Preview'
import { STYLE_LABELS } from '../lib/designer-store'
import { STYLE_NAMES, levelName, unpack } from '../lib/v2/key'
import { AdjustButton, type Adjust } from './v2/AdjustButton'

function distance(item: LocalVariant) {
  return item.min_hamming_distance === null ? 'Primera imagen' : item.min_hamming_distance + ' bits'
}

function Tile({ item, simple, open }: { item: LocalVariant; simple: boolean; open: () => void }) {
  const url = useBlobUrl(item.thumbnail)
  return (
    <button className="variant-tile" type="button" onClick={open} aria-label={`Abrir variante ${item.index}`}>
      <img src={url} alt="" loading="lazy" width={item.width} height={item.height} />
      <span className="tile-meta">
        <span className="truncate">{item.qr_style ? STYLE_LABELS[item.qr_style] : simple ? 'Imagen ' + item.index : item.background_name}</span>
        <span className={item.scan_ok ? 'scan-pass' : 'scan-fail'}>{item.scan_ok ? '✓ Legible' : simple ? 'Revisar QR' : '✗ Falló'}</span>
      </span>
      {!simple && <span className="tile-badges">
        <span>{levelName(item)}</span>
        <span title="Distancia mínima frente a las variantes anteriores">{distance(item)}</span>
        {item.low_diversity && <span className="low">Baja diversidad</span>}
      </span>}
    </button>
  )
}

function TechnicalDetails({ item }: { item: LocalVariant }) {
  const recipe = unpack(item.params_key)
  return (
    <dl>
      <div><dt>Lectura a 250 / 200 px</dt><dd>{item.scan250 ? 'Sí' : 'No'} / {item.scan200 ? 'Sí' : 'No'}</dd></div>
      <div><dt>Distancia mínima</dt><dd>{distance(item)}</dd></div>
      <div><dt>Tamaño del QR</dt><dd>{item.qrSize} px · {(item.qrSize / item.width * 100).toFixed(1)} %</dd></div>
      {recipe ? <div><dt>Estilo</dt><dd>{STYLE_NAMES[recipe.style]}</dd></div>
        : <div><dt>Fusión · luminancia</dt><dd>{item.blend} · {item.luminance?.toFixed(1)}</dd></div>}
      <div><dt>Semilla</dt><dd>{item.seed}</dd></div>
      <div><dt>Formato</dt><dd>{item.width} × {item.height} px</dd></div>
    </dl>
  )
}

function Detail({ item, simple, ownerId, adjust, close }: {
  item: LocalVariant; simple: boolean; ownerId: string; adjust: Adjust; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [png, setPng] = useState<Blob>()
  const [error, setError] = useState(false)
  const url = useBlobUrl(png)
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    let active = true
    localPng(ownerId, item.id).then(blob => { if (active) setPng(blob) }).catch(() => setError(true))
    return () => { active = false; modal.close() }
  }, [item.id, ownerId])
  return (
    <dialog ref={dialog} aria-labelledby="variant-title" className="variant-detail" onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div>
        <div className="section-heading">
          <h2 id="variant-title">{simple ? 'Imagen' : 'Variante'} {item.index} · {levelName(item)}</h2>
          <button type="button" aria-label="Cerrar vista" onClick={close}><X size={22} /></button>
        </div>
        {error && <p role="alert">No se pudo recuperar el PNG local.</p>}
        {url && <img src={url} alt={`Variante de ${item.background_name}`} />}
        {simple ? <p className="auto-detail-info">{item.scan_ok
          ? 'QR legible' : 'Revisa el QR antes de compartir'} · {item.width} × {item.height} px</p> : <TechnicalDetails item={item} />}
        {url && <a className="download-button" href={url} download={item.filename} onClick={event => {
          if (!png || !isMobile()) return
          event.preventDefault()
          void savePng(new File([png], item.filename, { type: 'image/png' }))
        }}>
          <Download size={18} aria-hidden="true" />Descargar PNG
        </a>}
        <AdjustButton item={item} png={png} adjust={adjust} close={close} />
        {simple && <details>
          <summary>Detalles técnicos</summary>
          <TechnicalDetails item={item} />
        </details>}
      </div>
    </dialog>
  )
}

export function BatchGallery({ batch, ownerId, simple, adjust }: { batch: BatchState; ownerId: string; simple: boolean; adjust: Adjust }) {
  const [focused, setFocused] = useState<LocalVariant>()
  const groups = new Map<string, LocalVariant[]>()
  for (const item of batch.items) {
    if (!groups.has(item.batchId)) groups.set(item.batchId, [])
    groups.get(item.batchId)!.push(item)
  }
  const current = batch.running && !batch.progress.current ? [] : groups.get(batch.batchId) ?? []
  const unreadable = current.filter(item => !item.scan_ok).length
  if (!batch.items.length && !batch.running) return null
  return (
    <section id="resultados" className="gallery" aria-labelledby="gallery-title">
      <div className="section-heading">
        <h2 id="gallery-title">{simple ? 'Tus imágenes' : 'Lotes en este dispositivo'}</h2>
        {groups.size > 1 && <select aria-label="Lote guardado" disabled={batch.running}
          value={batch.batchId} onChange={e => batch.setBatchId(e.target.value)}>
          {[...groups].map(([id, items]) => (
            <option key={id} value={id}>
              {new Date(items[0].created_at).toLocaleString('es-PE')} · {items.length} PNG
            </option>
          ))}
        </select>}
      </div>
      <p className="source-hint">{simple
        ? 'Toca una imagen para verla y descargarla.' + (unreadable ? ' Revisa las que indiquen «Revisar QR».' : '')
        : `${current.length} imágenes · ${current.filter(v => v.scan_ok).length} legibles · ${current.filter(v => v.low_diversity).length} con baja diversidad`}</p>
      <div className="variant-grid">
        {current.map(item => <Tile key={item.id} item={item} simple={simple} open={() => setFocused(item)} />)}
      </div>
      {focused && <Detail item={focused} simple={simple} ownerId={ownerId} adjust={adjust} close={() => setFocused(undefined)} />}
    </section>
  )
}
