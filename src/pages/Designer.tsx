import { memo, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Bookmark, Check, ChevronDown, Download, ImagePlus, Link2, LoaderCircle, QrCode, RefreshCw, Upload, X } from 'lucide-react'
import { useDropzone } from 'react-dropzone'
import jsQR from 'jsqr'
import { useBlobUrl } from '../components/Preview'
import { SavedQrPicker, type QrLibrary } from '../components/SavedQrPicker'
import { exportPng, importImage, surface } from '../lib/canvas'
import { cleanPng } from '../lib/clean'
import { savePng } from '../lib/download'
import { DEFAULT_DESIGN, STYLES, contrastRatio, drawDesign, extractUrl, validateUrl, type DesignOptions, type QrStyle } from '../lib/qr-design'
import { savedLinks, saveLink, STYLE_LABELS } from '../lib/designer-store'
import type { DesignerJob } from '../types/batch'
import './designer.css'

type Props = {
  library: QrLibrary
  ownerId: string
  busy: boolean
  start: (qr: File, design?: DesignerJob) => void
  children: ReactNode
}
type Imported = { file: File; url?: string; problem?: string }
type Output = { file: File; checks: boolean[]; risky: boolean }
type Request = { url: string; style: QrStyle; options: DesignOptions; original?: File }
const sizes = [512, 250, 200]

// Pequeñas muestras ilustrativas. El código de la vista previa se dibuja con el motor real.
const StyleSample = memo(function StyleSample({ style }: { style: QrStyle }) {
  const id = useId()
  const dots = style === 'dots'
  const rounded = style === 'rounded' || style === 'combo' || dots
  const gradient = style === 'gradient' || style === 'combo'
  const points = []
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      if ((y < 8 && (x < 8 || x > 12)) || (x < 8 && y > 12) || (x * 13 + y * 7 + x * y) % 17 < 8) continue
      points.push(style === 'diamond'
        ? <path key={y*21+x} d={`M${x+.5} ${y}l.5 .5 -.5 .5 -.5 -.5z`} />
        : <rect key={y*21+x} x={x} y={y} width={dots ? .86 : 1} height={dots ? .86 : 1} rx={dots ? .43 : rounded ? .26 : 0} />)
    }
  }
  return <svg viewBox="-2 -2 25 25" aria-hidden="true" fill={gradient ? 'url(#' + id + ')' : '#292523'}>
    {gradient && <defs>
      <linearGradient id={id} x2="100%" y2="95%">
        <stop stopColor={rounded ? '#9c2f66' : '#273765'} />
        <stop offset="100%" stopColor={rounded ? '#c64a1a' : '#037a79'} />
      </linearGradient>
    </defs>}
    {points}
    {[[0,0],[14,0],[0,14]].map(([x,y]) => <g key={x+'-'+y} transform={`translate(${x} ${y})`}>
      <rect width="7" height="7" rx={rounded ? 2 : 0} />
      <rect x="1" y="1" width="5" height="5" fill="white" rx={rounded ? 1.35 : 0} />
      <rect x="2" y="2" width="3" height="3" rx={dots ? 1.5 : rounded ? .7 : 0} />
    </g>)}
  </svg>
})

async function render(request: Request): Promise<Output> {
  const { url, options, style, original } = request
  if (original) {
    // Con imagen fija el lote siempre recibe el archivo original. Solo la descarga se normaliza.
    const image = await importImage(original, 'qr')
    const checks = sizes.map(size => {
      const scale = size / Math.max(image.width, image.height)
      const ctx = surface(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
      const { width, height } = ctx.canvas
      ctx.fillStyle = '#fff'
      ctx.fillRect(0,0,width,height)
      ctx.drawImage(image,0,0,width,height)
      return !!jsQR(ctx.getImageData(0,0,width,height).data,width,height)
    })
    const ctx = surface(image.width,image.height)
    ctx.drawImage(image,0,0)
    const file = new File([await exportPng(ctx.canvas)], 'qr-original.png', { type:'image/png' })
    return { file, checks, risky:checks.includes(false) }
  }
  const result = await drawDesign(url, style, options)
  const png = await cleanPng(await result.canvas.convertToBlob({ type:'image/png' }))
  const file = new File([png], 'qr-' + style + '.png', { type:'image/png' })
  return { file, checks:[result.scan512, result.scan250, result.scan200], risky:result.readability === 'risky' }
}

function usePreview(url: string, style: QrStyle, options: DesignOptions, original?: File) {
  const request = useMemo(() => ({ url, style, options, original }), [url, style, options, original])
  const [state, setState] = useState<{ request: Request; output?: Output; error?: string }>()
  useEffect(() => {
    if (!url && !original) return
    let active = true
    const timer = setTimeout(() => {
      render(request).then(output => {
        if (active) setState({ request, output })
      }).catch(error => {
        if (active) setState({ request, error:error instanceof Error ? error.message : 'No se pudo dibujar el QR.' })
      })
    }, 160)
    return () => { active = false; clearTimeout(timer) }
  }, [request, url, original])
  // No se puede descargar ni iniciar un lote con la respuesta de una edición anterior.
  return state?.request === request ? state : undefined
}

function Appearance({ value, style, change }: { value: DesignOptions; style: QrStyle; change: (options: DesignOptions) => void }) {
  const logo = useBlobUrl(value.logo)
  const ratio = contrastRatio(value, style === 'gradient' || style === 'combo')
  const colors = [['foreground','Código'], ['background','Fondo'], ['accent','Gradiente']] as const
  return <details className="designer-custom">
    <summary>
      <span className="designer-swatches" aria-hidden="true">
        {colors.map(([key]) => <i key={key} style={{backgroundColor:value[key]}} />)}
      </span>
      Colores, esquinas y centro <ChevronDown size={17} aria-hidden="true"/>
    </summary>
    <div className="designer-colors">
      {colors.map(([key,label]) => <label key={key}>{label}
        <span>
          <input type="color" aria-label={'Color de ' + label.toLowerCase()} value={value[key]}
            onChange={e => change({ ...value, [key]: e.target.value })} />
          {value[key].toUpperCase()}
        </span>
      </label>)}
    </div>
    <p className={ratio < 4.5 ? 'import-error' : 'designer-help'}>
      Contraste de {STYLE_LABELS[style]} · {(Math.floor(ratio*100)/100).toLocaleString('es-PE')}:1 · Mínimo 4.5:1
    </p>
    <label className="designer-field">Forma de las tres esquinas
      <select value={value.eye} onChange={e => change({ ...value, eye:e.target.value as DesignOptions['eye'] })}>
        <option value="auto">Según el estilo</option>
        <option value="square">Cuadrada</option>
        <option value="round">Redonda</option>
        <option value="dot">Punto</option>
      </select>
    </label>
    <div className="designer-center">
      <span>Centro opcional</span>
      {value.logo ? <div className="designer-logo">
        <img src={logo} alt="" /><span className="truncate">{value.logo.name}</span>
        <button type="button" aria-label="Quitar logo" onClick={() => change({ ...value, logo:undefined })}><X size={18}/></button>
      </div> : <div>
        <input type="text" value={value.emoji ?? ''} maxLength={24} aria-label="Emoji" placeholder="Emoji"
          onChange={e => change({ ...value, emoji:e.target.value || undefined })} />
        <label className="designer-secondary">
          <input className="sr-only" type="file" aria-label="Logo" accept="image/jpeg,image/png,image/webp"
            onChange={e => {
              const file = e.target.files?.[0]
              if (file) change({ ...value, logo:file, emoji:undefined })
            }} />
          <ImagePlus size={17} aria-hidden="true" />Subir logo
        </label>
      </div>}
    </div>
    <button type="button" className="designer-reset" onClick={() => change(DEFAULT_DESIGN)}>Restablecer aspecto</button>
  </details>
}

export default function Designer({ ownerId, busy, start, children, library }: Props) {
  const [mode, setMode] = useState<'link'|'image'>('link')
  const [link, setLink] = useState('')
  const [name, setName] = useState<string>()
  const [photo, setPhoto] = useState<Imported>()
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState('')
  const [style, setStyle] = useState<QrStyle>('classic')
  const [options, setOptions] = useState(DEFAULT_DESIGN)
  const [rotate, setRotate] = useState(true)
  const [sharing, setSharing] = useState(false)
  const [notice, setNotice] = useState('')
  const [links, setLinks] = useState(() => savedLinks(ownerId))
  useEffect(() => {
    const refresh = () => setLinks(savedLinks(ownerId))
    refresh()
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [ownerId, busy])
  const imageMode = mode === 'image'
  const fixed = imageMode && !rotate
  const disabled = busy || sharing || reading
  const input = imageMode ? photo?.url ?? '' : link.trim()
  let url = '', validation = ''
  if (input) {
    try { url = validateUrl(input) } catch (error) {
      validation = error instanceof Error ? error.message : 'Revisa el enlace.'
    }
  }
  const current = links.find(one => one.url === url)
  const friendly = (name ?? current?.name)?.trim() || (url ? new URL(url).hostname : '')
  const preview = usePreview(url,style,options,fixed ? photo?.file : undefined)
  const output = preview?.output
  const src = useBlobUrl(output?.file)
  const file = fixed ? photo?.file : output?.file
  const pending = !!(url || (fixed && photo)) && !preview

  function reset() {
    setNotice('')
    setProblem('')
  }

  async function loadQr(file?:File, saved=false) {
      reset()
      setName(undefined)
      setPhoto(undefined)
      if (!file) { setProblem('Elige una imagen QR en PNG.'); return }
      setReading(true)
      try {
        await importImage(file,'qr')
        if (!saved) await library.save(file)
        try {
          const decoded = await extractUrl(file)
          setPhoto({ file, url:validateUrl(decoded) })
        } catch {
          setPhoto({ file, problem:'No se encontró un enlace válido. Desactiva «Rotar estilos» para usar la imagen original.' })
        }
      } catch (error) {
        setProblem(error instanceof Error ? error.message : 'No se pudo abrir la imagen.')
      } finally { setReading(false) }
  }
  const drop = useDropzone({
    accept:{ 'image/png':['.png'] }, maxFiles:1, multiple:false, disabled, useFsAccessApi:false,
    onDrop: (files,rejected) => loadQr(rejected.length ? undefined : files[0]),
  })

  function remember(used: QrStyle[]) {
    if (!url) return
    try {
      saveLink(ownerId, friendly, url, used)
      setLinks(savedLinks(ownerId))
      setNotice('Enlace guardado en este dispositivo.')
    } catch { setNotice('No se pudo guardar el enlace en este dispositivo.') }
  }
  async function download() {
    if (!output || disabled) return
    setSharing(true)
    reset()
    try {
      if (await savePng(output.file) !== 'cancelled') remember(fixed ? [] : [style])
    } catch { setNotice('No se pudo descargar el QR. Inténtalo de nuevo.') }
    finally { setSharing(false) }
  }
  function generate() {
    if (!file || disabled) return
    remember(fixed || rotate ? [] : [style])
    if (fixed) start(file)
    else if (url) start(file, { url, name:friendly, style, options, rotate })
  }

  return <section className="designer" aria-labelledby="designer-title">
    <div className="studio-heading">
      <h1 id="designer-title">Diseñador QR</h1>
      <p>Crea un QR para descargarlo o úsalo en tus próximas 20 imágenes.</p>
    </div>
    <div className="designer-grid">
      <fieldset className="designer-editor" disabled={disabled}>
        <legend className="sr-only">Contenido y estilo del QR</legend>
        <div className="designer-tabs" role="group" aria-label="Origen del QR">
          {([['link','Desde enlace',Link2],['image','Desde imagen',ImagePlus]] as const).map(([key,title,Icon]) =>
            <button type="button" key={key} aria-pressed={mode === key}
              onClick={() => { setMode(key); setName(undefined); reset() }}>
              <Icon size={18} aria-hidden="true" />{title}
            </button>)}
        </div>
        {imageMode ? <>
          <div {...drop.getRootProps({ className:'designer-drop', role:'button', 'aria-label':'Seleccionar imagen QR',
            'aria-disabled':disabled, 'data-dragging':drop.isDragActive })}>
            <input {...drop.getInputProps({ 'aria-label':'Archivo QR para diseñar' })}/>
            {reading ? <LoaderCircle size={22} className="motion-safe:animate-spin"/> : <Upload size={22} />}
            <div>
              <strong>{reading ? 'Leyendo imagen…' : photo ? 'Cambiar imagen' : 'Subir QR en PNG'}</strong>
              <p className="truncate">{photo?.file.name ?? 'Mínimo 300 × 300 px'}</p>
            </div>
          </div>
          <SavedQrPicker library={library} disabled={disabled} choose={file=>loadQr(file,true)}/>
          {problem && <p className="import-error" role="alert">{problem}</p>}
          {photo?.problem && !fixed && <p role="alert" className="import-error">{photo.problem}</p>}
          {url && <p className="designer-detected"><Link2 size={16} aria-hidden="true"/>{url}</p>}
        </> : <label className="designer-field">Enlace
          <input type="url" inputMode="url" placeholder="https://t.me/tu_canal" autoComplete="off" autoCapitalize="none" spellCheck={false}
            value={link} aria-invalid={!!validation} onChange={e => { setLink(e.target.value); setName(undefined); reset() }} />
        </label>}
        {validation && <p className="import-error" role="alert">{validation}</p>}
        {links.length > 0 && <label className="designer-field">Enlaces guardados
          <select value="" onChange={e => {
            const saved = links.find(one => one.url === e.target.value)
            if (!saved) return
            setMode('link'); setName(saved.name); setLink(saved.url); reset()
          }}>
            <option disabled value="">Elegir un enlace de este dispositivo</option>
            {links.map(one => <option key={one.url} value={one.url}>{one.name} · {one.url}</option>)}
          </select>
        </label>}
        {url && <>
          <div className="designer-save">
            <input type="text" aria-label="Nombre" autoComplete="off" placeholder="Nombre del enlace (opcional)"
              maxLength={80} value={name ?? current?.name ?? ''} onChange={e => { setName(e.target.value); reset() }} />
            <button className="designer-secondary" type="button" onClick={() => remember([])}>
              <Bookmark size={16} aria-hidden="true"/>Guardar enlace
            </button>
          </div>
          {current && current.styles.length>0 && <p className="designer-help">
            Estilos usados · {current.styles.map(key => STYLE_LABELS[key]).join(', ')}
          </p>}
        </>}
        {notice && <p className="designer-help" role="status">{notice}</p>}
        <div className="designer-rotation">
          <div>
            <h2>Rotar estilos</h2>
            <p>{rotate ? 'El lote combinará distintos estilos. Elige uno para la descarga individual.'
              : fixed ? 'Las 20 imágenes usarán tu PNG original, sin rediseñarlo.'
                : 'Las 20 imágenes usarán el estilo que elijas.'}</p>
          </div>
          <button type="button" role="switch" aria-label="Rotar estilos" aria-checked={rotate}
            onClick={() => { setRotate(!rotate); setNotice('') }}><span/></button>
        </div>
        {!fixed && <>
          <div className="designer-styles" role="group" aria-label="Estilo del QR">
            {STYLES.map(key => <button key={key} type="button" aria-pressed={key===style}
              onClick={() => { setStyle(key); setNotice('') }}>
              <StyleSample style={key} />
              {STYLE_LABELS[key]}
              {key === style && <span><Check size={13} strokeWidth={3} aria-hidden="true"/></span>}
            </button>)}
          </div>
          <Appearance value={options} style={style} change={next => { setOptions(next); setNotice('') }} />
        </>}
      </fieldset>
      <section className="designer-preview" aria-labelledby="designer-preview-title">
        <div className="designer-preview-head">
          <h2 id="designer-preview-title">Vista previa</h2>
          <span>{fixed ? 'Original' : STYLE_LABELS[style]}</span>
        </div>
        <div className="designer-canvas" aria-busy={pending}>
          {src ? <img alt="Vista previa del QR" src={src} /> : pending ?
            <LoaderCircle size={32} className="motion-safe:animate-spin" aria-label="Preparando el QR" />
            : <><QrCode size={54} strokeWidth={1.45} aria-hidden="true"/>
              <p>{preview?.error ? 'Revisa el diseño para continuar.' : imageMode ? 'Sube una imagen de tu QR.' : 'Pega tu enlace para ver el QR.'}</p></>}
        </div>
        {preview?.error && <p className="import-error" role="alert">{preview.error}</p>}
        {output && <div className="designer-checks" role="status">
          <p>{output.risky ? 'Lectura con riesgo. Prueba el QR antes de usarlo.' : 'Lectura verificada'}</p>
          <div>{sizes.map((size, i) => {
            const pass = output.checks[i]
            const Icon = pass ? Check : X
            return <span key={size} data-pass={pass}>
              <Icon size={15} aria-hidden="true"/>{size} px<span className="sr-only">{pass ? ' Legible' : ' Falló'}</span>
            </span>
          })}</div>
        </div>}
        <button type="button" className="designer-secondary" disabled={!output || disabled} onClick={download}>
          <Download size={18} aria-hidden="true"/> Descargar QR
        </button>
      </section>
    </div>
    <div className="designer-batch">
      {children}
      <button type="button" className="primary-button" disabled={!file || disabled} onClick={generate}>
        {busy ? <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden="true"/> : <RefreshCw size={18} aria-hidden="true"/>}
        Generar 20 imágenes
      </button>
    </div>
  </section>
}
