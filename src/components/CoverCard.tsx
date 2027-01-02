import { useEffect, useRef, useState } from 'react'
import { Bookmark, Check, Image as Photo, LoaderCircle, Star } from 'lucide-react'
import { coverFiles, type Cover } from '../lib/covers'
import { useBlobUrl } from './Preview'

export const COVER_PAGE_SIZE = 24

// Una página puede cambiar mientras responde el servidor. Acabar solo la petición
// en curso y descartar las pendientes antes de comenzar las de la nueva página.
export function useCoverFiles(owner: string, ids: string, online: boolean) {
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
          if (saved.size <= COVER_PAGE_SIZE * 2) break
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

export function CoverCard({ row, active, disabled, toggle, file, failed }: {
  row: Cover; active: boolean; disabled: boolean; toggle: () => void; file?: File; failed: boolean
}) {
  return <button className="cover-card" data-position={row.position}
    type="button" aria-label={'Marcar portada #' + row.position} aria-pressed={active}
    aria-describedby={row.state === 'selected' ? 'chosen-' + row.id : undefined}
    disabled={disabled} onClick={toggle}>
    <CoverPhoto file={file} failed={failed} />
    <span className="cover-check" aria-hidden="true">{active && <Check size={16} strokeWidth={3} />}</span>
    {row.state === 'selected' && row.favorite && <span className="cover-star" aria-hidden="true">
      <Star size={17} fill="currentColor" />
    </span>}
    <span className="cover-caption">#{row.position}
      {row.state === 'selected' && <span id={'chosen-' + row.id}>
        <Bookmark size={13} fill="currentColor" />Elegida{row.favorite && <span className="sr-only"> y favorita</span>}
      </span>}
    </span>
  </button>
}
