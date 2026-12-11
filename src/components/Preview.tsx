import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Download, X } from 'lucide-react'
import { OUTPUT_SIZE } from '../lib/canvas'
import { isMobile, savePng } from '../lib/download'
import { MAX_RETRY_DISTANCE, SCAN_WIDTH, type ScanResult } from '../lib/qr'
import landscape from '../assets/atardecer.webp'

export function useBlobUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>()
  useLayoutEffect(() => {
    const next = blob ? URL.createObjectURL(blob) : undefined
    setUrl(next)
    return () => { if (next) URL.revokeObjectURL(next) }
  }, [blob])
  return url
}

export type Output = {
  png: Blob
  scan: ScanResult
  name: string
}

function Readability({ scan }: { scan: ScanResult }) {
  const { scan_ok, retryDistance } = scan
  const Icon = scan_ok ? Check : X
  return (
    <div className="scan-feedback" role="status">
      <span className={scan_ok ? 'scan-pass' : 'scan-fail'}>
        <Icon size={16} strokeWidth={2.7} aria-hidden="true" />
        {scan_ok ? 'Legible' : 'Falló'}
      </span>
      <span>Lectura a {SCAN_WIDTH} px</span>
      <span className="scan-distance">
        {retryDistance === 0 ? 'Sin reintentos · 0 px' : retryDistance === null
          ? `Sin lectura hasta ${SCAN_WIDTH + MAX_RETRY_DISTANCE} px (+${MAX_RETRY_DISTANCE} px)`
          : `Reintento a ${SCAN_WIDTH + retryDistance} px (+${retryDistance} px)`}
      </span>
    </div>
  )
}

export function Preview({ background, output }: { background?: File; output?: Output }) {
  const url = useBlobUrl(output?.png ?? background)
  const [downloaded, setDownloaded] = useState<string>()
  const preview = useRef<HTMLElement>(null)

  useEffect(() => {
    if (output) preview.current?.scrollIntoView({ block: 'nearest' })
  }, [output])

  return (
    <section className="preview" aria-labelledby="preview-heading" ref={preview}>
      <div className="section-heading">
        <h2 id="preview-heading">Vista previa</h2>
        <span className="format-label">PNG · {OUTPUT_SIZE} × {OUTPUT_SIZE} px</span>
      </div>
      <div className={`preview-square ${background ? '' : 'empty'}`}>
        {background && url
          ? <img className="size-full object-cover" src={url} alt={output ? 'Composición de prueba con QR' : 'Fondo seleccionado'} />
          : <div className="empty-content">
            <div className="example-stack" aria-hidden="true">
              <img alt="" src={landscape} />
              <img alt="" src="/marca.svg" />
            </div>
            <p>Tu imagen aparecerá aquí</p>
          </div>}
      </div>
      {output && url && (
        <>
          <Readability scan={output.scan} />
          <a className="download-button" href={url} download={output.name}
            onClick={event => {
              if (!isMobile()) { setDownloaded(output.name); return }
              event.preventDefault()
              void savePng(new File([output.png], output.name, { type: 'image/png' }))
                .then(result => { if (result === 'downloaded') setDownloaded(output.name) })
            }}>
            <Download size={19} aria-hidden="true" /> Descargar PNG
          </a>
          {downloaded === output.name && <p className="download-ok" role="status">Descargada OK</p>}
        </>
      )}
    </section>
  )
}
