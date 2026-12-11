import { useEffect, useRef, useState } from 'react'
import { Download, X } from 'lucide-react'
import type { LocalVariant } from '../types/batch'
import type { BatchState } from '../lib/useBatch'
import { localPng } from '../lib/batch-store'
import { isMobile, savePng } from '../lib/download'
import { useBlobUrl } from './Preview'

function distance(item: LocalVariant) {
  return item.min_hamming_distance === null ? 'Primera imagen' : item.min_hamming_distance + ' bits'
}

function Tile({ item, open }: { item: LocalVariant; open: () => void }) {
  const url = useBlobUrl(item.thumbnail)
  return (
    <button className="variant-tile" type="button" onClick={open} aria-label={`Abrir variante ${item.index}`}>
      <img src={url} alt="" loading="lazy" width={item.width} height={item.height} />
      <span className="tile-meta">
        <span className="truncate">{item.background_name}</span>
        <span className={item.scan_ok ? 'scan-pass' : 'scan-fail'}>{item.scan_ok ? '✓ Legible' : '✗ Falló'}</span>
      </span>
      <span className="tile-badges">
        <span>{item.level}</span>
        <span title="Distancia mínima frente a las variantes anteriores">{distance(item)}</span>
        {item.low_diversity && <span className="low">Baja diversidad</span>}
      </span>
    </button>
  )
}

function Detail({ item, ownerId, close }: { item: LocalVariant; ownerId: string; close: () => void }) {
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
          <h2 id="variant-title">Variante {item.index} · {item.level}</h2>
          <button type="button" aria-label="Cerrar vista" onClick={close}><X size={22} /></button>
        </div>
        {error && <p role="alert">No se pudo recuperar el PNG local.</p>}
        {url && <img src={url} alt={`Variante de ${item.background_name}`} />}
        <dl>
          <div><dt>Lectura a 250 / 200 px</dt><dd>{item.scan250 ? 'Sí' : 'No'} / {item.scan200 ? 'Sí' : 'No'}</dd></div>
          <div><dt>Distancia mínima</dt><dd>{distance(item)}</dd></div>
          <div><dt>Tamaño del QR</dt><dd>{item.qrSize} px · {(item.qrSize / item.width * 100).toFixed(1)} %</dd></div>
          <div><dt>Fusión · luminancia</dt><dd>{item.blend} · {item.luminance.toFixed(1)}</dd></div>
          <div><dt>Semilla</dt><dd>{item.seed}</dd></div>
          <div><dt>Formato</dt><dd>{item.width} × {item.height} px</dd></div>
        </dl>
        {url && <a className="download-button" href={url} download={item.filename} onClick={event => {
          if (!png || !isMobile()) return
          event.preventDefault()
          void savePng(new File([png], item.filename, { type: 'image/png' }))
        }}>
          <Download size={18} aria-hidden="true" />Descargar PNG
        </a>}
      </div>
    </dialog>
  )
}

export function BatchGallery({ batch, ownerId }: { batch: BatchState; ownerId: string }) {
  const [focused, setFocused] = useState<LocalVariant>()
  const groups = new Map<string, LocalVariant[]>()
  for (const item of batch.items) {
    if (!groups.has(item.batchId)) groups.set(item.batchId, [])
    groups.get(item.batchId)!.push(item)
  }
  const current = groups.get(batch.batchId) ?? []
  if (!batch.items.length && !batch.running) return null
  return (
    <section id="resultados" className="gallery" aria-labelledby="gallery-title">
      <div className="section-heading">
        <h2 id="gallery-title">Lotes en este dispositivo</h2>
        {groups.size > 1 && <select aria-label="Lote guardado" disabled={batch.running}
          value={batch.batchId} onChange={e => batch.setBatchId(e.target.value)}>
          {[...groups].map(([id, items]) => (
            <option key={id} value={id}>
              {new Date(items[0].created_at).toLocaleString('es-PE')} · {items.length} PNG
            </option>
          ))}
        </select>}
      </div>
      <p className="source-hint">{current.length} imágenes · {current.filter(v => v.scan_ok).length} legibles · {current.filter(v => v.low_diversity).length} con baja diversidad</p>
      <div className="variant-grid">
        {current.map(item => <Tile key={item.id} item={item} open={() => setFocused(item)} />)}
      </div>
      {focused && <Detail item={focused} ownerId={ownerId} close={() => setFocused(undefined)} />}
    </section>
  )
}
