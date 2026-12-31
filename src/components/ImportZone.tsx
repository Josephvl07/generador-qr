import { useState, type ReactNode } from 'react'
import { ImagePlus, LoaderCircle, QrCode } from 'lucide-react'
import { useDropzone } from 'react-dropzone'

const png = { 'image/png': ['.png'] }
const formats = {
  ...png,
  'image/jpeg': ['.jpeg', '.jpg', '.jfif'],
  'image/webp': ['.webp'],
  'image/avif': ['.avif'],
  'image/bmp': ['.bmp'],
  'image/gif': ['.gif'],
}

type ImportZoneProps = {
  kind: 'background' | 'qr' | 'reference'
  remaining: number
  onImport: (files: File[]) => Promise<void>
  busy: boolean
  disabled: boolean
  label?: string
  children?: ReactNode
}

export function ImportZone({ kind, remaining, onImport, busy, disabled, children, label }: ImportZoneProps) {
  const [error, setError] = useState('')
  const qr = kind === 'qr'
  const reference = kind === 'reference'
  const Icon = busy ? LoaderCircle : qr ? QrCode : ImagePlus
  const defaultLabel = qr ? 'Seleccionar QR' : reference ? 'Seleccionar referencia' : 'Seleccionar fondos'
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: qr ? png : formats,
    multiple: kind === 'background',
    maxFiles: remaining,
    disabled: disabled || busy || !remaining,
    useFsAccessApi: false,
    onError: () => setError('No se pudieron abrir los archivos.'),
    onDrop: async (files, rejected) => {
      setError('')
      if (rejected.length || files.length > remaining) {
        if (qr) setError('Selecciona un solo archivo PNG para el QR.')
        else if (reference) setError('Selecciona una sola imagen de referencia.')
        else if (files.length + rejected.length > remaining) setError('Puedes importar hasta 5 fondos en total.')
        else setError('Elige imágenes JPG, PNG, WebP, AVIF, BMP o GIF.')
        return
      }
      if (!files.length) return
      try {
        await onImport(files)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo abrir la imagen.')
      }
    },
  })

  return (
    <>
      {remaining > 0 && (
        <div {...getRootProps({
          role: 'button',
          'aria-label': label ?? defaultLabel,
          className: `import-zone ${isDragActive ? 'dragging' : ''} ${children ? 'filled' : ''}`,
          'aria-disabled': disabled || busy,
        })}>
          <input {...getInputProps({ 'aria-label': qr ? 'Archivo QR' : reference ? 'Archivo de referencia' : 'Archivos de fondo' })} />
          {children && !isDragActive && !busy ? children : (
            <>
              <Icon className={busy ? 'motion-safe:animate-spin' : ''} size={27} strokeWidth={1.7} aria-hidden="true" />
              <div>
                <p>{busy ? 'Cargando…' : isDragActive ? 'Suelta aquí' : reference ? <strong>Elegir referencia</strong> : (
                  <>Arrastra {qr ? 'tu QR' : 'tus fotos'} o <strong>selecciona {qr ? 'el archivo' : 'archivos'}</strong></>
                )}</p>
                <span>{qr ? 'PNG · Mínimo 300 × 300 px' : reference ? 'Guía el encuadre y los colores' : 'De 2 a 5 imágenes · Mínimo 1080 × 1080 px'}</span>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="import-error" role="alert">{error}</p>}
    </>
  )
}
