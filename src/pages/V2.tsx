import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, LoaderCircle, MapPin, QrCode, RefreshCw,
  Save, Shuffle, SlidersHorizontal, Upload, X, Zap } from 'lucide-react'
import { AUTOMATIC_COUNT } from '../components/AutomaticGenerator'
import { FormatOptions } from '../components/BatchControls'
import { useCoverFiles } from '../components/CoverCard'
import { ImportZone } from '../components/ImportZone'
import { useBlobUrl } from '../components/Preview'
import { Choice, Sample, Slider } from '../components/v2/Controls'
import { Stage } from '../components/v2/Stage'
import { arranged, useComposer, type Opened } from '../components/v2/useComposer'
import { openLibrary, saveVariant } from '../lib/batch-store'
import type { Cover } from '../lib/covers'
import type { BatchState } from '../lib/useBatch'
import { CAMOUFLAGE_NAMES, STYLE_NAMES, pack } from '../lib/v2/key'
import { variant } from '../lib/v2/library'
import { SIDE } from '../lib/v2/recipe'
import type { Draft } from '../lib/v2/session'
import { nearest } from '../lib/variants'
import type { BatchJob } from '../types/batch'
import './v2.css'

export type Look = NonNullable<BatchJob['v2']> & Pick<BatchJob, 'height'>
type Props = {
  ownerId: string
  /** La pestaña está a la vista. Mientras no lo esté, no descarga portadas. */
  active: boolean
  covers: Cover[]
  loadingCovers: boolean
  coverCount: ReactNode
  coverOptions: ReactNode
  savedQr: ReactNode
  qr?: File
  loadingQr: boolean
  busy: boolean
  addQr: (files: File[]) => Promise<void>
  removeQr: () => void
  batch: BatchState
  started: boolean
  generate: (look: Look) => void
  opened?: Opened
}

const START: Draft = { engine: 2, height: 1080, style: 'luz', level: 'equilibrado', round: .3 }
const LEVEL_HELP = {
  limite: 'El más camuflado. Usa el contraste justo para que se lea.',
  equilibrado: 'Se mezcla con la foto y también se lee con poca luz o si el móvil se mueve.',
  seguro: 'El código se nota más. Para imprimir o ver de lejos.',
}
const STYLE_HELP = {
  luz: 'La propia foto se aclara y se oscurece. No hay tinta encima.',
  relieve: 'Añade un canto de luz, como si estuviera grabado.',
  puntos: 'Trama de puntos. Necesita algo más de contraste.',
}
const number = new Intl.NumberFormat('es', { maximumFractionDigits: 1 })
const percent = (value: number) => Math.round(value * 100) + ' %'

/** El último aspecto elegido en este dispositivo. */
function remembered(key: string): Draft {
  try {
    const { height, style, level, round } = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      engine: 2, height: height === 1920 ? 1920 : 1080, round: round >= 0 && round <= .5 ? round : START.round,
      style: Object.hasOwn(STYLE_NAMES, style) ? style : START.style, level: Object.hasOwn(CAMOUFLAGE_NAMES, level) ? level : START.level,
    }
  } catch { return START }
}

export default function V2({ ownerId, active, covers, loadingCovers, coverCount, coverOptions, savedQr, qr, loadingQr, busy,
  addQr, removeQr, batch, started, generate, opened }: Props) {
  const { running, ready, progress, items } = batch
  const [chosen, setChosen] = useState('')
  const index = Math.max(0, covers.findIndex(row => row.id === chosen)), cover = covers.at(index)
  const turn = (step: number) => setChosen(covers[(index + step + covers.length) % covers.length].id)
  // La siguiente se descarga antes de pedirla.
  const wanted = active && cover ? [...new Set([cover.id, covers[(index + 1) % covers.length].id])].join(',') : ''
  const { files, failed, retry } = useCoverFiles(ownerId, wanted, batch.uploads.online)
  const id = cover?.id, file = id ? files.get(id) : undefined, name = cover && 'Portada #' + cover.position
  const photo = useMemo(() => file && name ? { id: 'afterlive-' + id, name, file } : undefined, [id, name, file])

  // Si el QR cambia en otra pestaña, se vuelve a componer al regresar a esta.
  const [seen, setSeen] = useState(qr)
  if (active && seen !== qr) setSeen(qr)
  const preference = 'generador-qr:v2:' + ownerId
  const composer = useComposer({ ready, qr: seen, photo, opened, initial: () => remembered(preference) })
  const { plan, content, shown, settled, error, qrError, restyle, adjust } = composer, { height, style, level, round } = plan
  useEffect(() => {
    try { localStorage.setItem(preference, JSON.stringify({ height, style, level, round })) } catch { /* Se recuerda solo en esta pestaña. */ }
  }, [preference, height, style, level, round])

  const [original, setOriginal] = useState(false), [inspecting, setInspecting] = useState(false)
  const [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('')
  /** Las imágenes que se guardan de una en una durante la misma visita forman un grupo. */
  const visit = useRef(crypto.randomUUID())
  const url = useBlobUrl(qr), recipe = arranged(plan) ? plan : undefined
  const readings = content && shown?.result?.readings, legible = !!readings?.every(({ ok }) => ok)
  const combination = (asset: string, key?: string | null) => asset + ':' + key
  const key = content && recipe && photo && combination(photo.id, pack(recipe, content.mark))
  const saved = !!key && (items.some(item => combination(item.asset_id ?? '', item.params_key) === key) ||
    (opened && content && key === combination(opened.photo, pack(opened.recipe, content.mark))))
  const done = started && !running && !batch.error && progress.current === AUTOMATIC_COUNT
  useEffect(() => {
    setSaveError('')
    setOriginal(false)
  }, [plan, content, photo])

  async function save() {
    if (!composer.engine || !settled || !shown?.content || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const { recipe, photo, content: { bytes, mark } } = shown
      const output = await composer.engine.output(recipe, bytes), group = items.filter(item => item.batchId === visit.current)
      const distance = nearest(output.hash, group.map(item => BigInt('0x' + item.hash)))
      const item = variant({ recipe, readings: output.readings, seed: composer.seed(), distance, retries: 0 }, output, {
        ownerId, batchId: visit.current, index: 1 + Math.max(0, ...group.map(item => item.index)), mark,
        asset: { asset_id: photo.id, name: photo.name, categoria: 'afterlive' },
      })
      const db = await openLibrary(ownerId)
      try { await saveVariant(db, item, output.png) } finally { db.close() }
      batch.add(item)
    } catch (error) {
      setSaveError((error as Error | null)?.name === 'ConstraintError' ? 'Esta misma imagen ya se creó antes. Mueve un poco el código para guardar otra.'
        : 'No se pudo guardar la imagen. Revisa el espacio libre y vuelve a intentarlo.')
    }
    setSaving(false)
  }

  const results = <button type="button" className="v2-link" onClick={() => document.getElementById('resultados')?.scrollIntoView({ behavior: 'smooth' })}>Ver imágenes</button>
  const missing = !ready && batch.error ? batch.error : loadingCovers && !cover ? 'Cargando portadas…' : !cover ? 'No hay portadas para mostrar. Pulsa «Elegir portadas».'
    : failed.has(cover.id) ? 'No se pudo cargar esta portada. Revisa tu conexión.' : !shown && !error ? 'Cargando portada…' : ''

  return <section className="automatic v2" aria-labelledby="v2-title">
    <div className="v2-work">
      <header>
        <div className="auto-heading">
          <h1 id="v2-title">Camufla tu QR <span>en la portada</span></h1>
          {coverCount}
        </div>
        {coverOptions}
      </header>

      <section className="v2-source" aria-labelledby="v2-qr">
        <div className="auto-label">
          <h2 id="v2-qr"><span className="auto-step">1</span> Elige tu QR</h2>
          {qr ? <button type="button" className="remove-qr" disabled={busy} onClick={removeQr}><X size={15} aria-hidden="true" />Quitar QR</button> : savedQr}
        </div>
        <div className={qr ? 'auto-replace' : 'auto-drop'}>
          <ImportZone kind="qr" remaining={1} busy={loadingQr} disabled={busy || !ready} onImport={addQr} label={qr ? 'Cambiar QR' : 'Subir QR'}>
            {qr ? <>
              <img className="qr-thumb" alt="QR importado" src={url} />
              <div className="min-w-0"><p className="truncate">{qr.name}</p><strong>Cambiar QR</strong></div>
            </> : <>
              <QrCode className="auto-qr-icon" size={40} strokeWidth={1.65} aria-hidden="true" />
              <span className="auto-action"><Upload size={18} aria-hidden="true" />Subir QR</span>
              <span className="auto-hint">PNG de 300 × 300 px o más</span>
            </>}
          </ImportZone>
        </div>
        {qr && savedQr}
        {qrError && <p className="import-error" role="alert">{qrError}</p>}
      </section>

      <section className="v2-view" aria-label="Vista previa">
        {cover && <div className="v2-cover">
          {covers.length > 1 && <button type="button" aria-label="Portada anterior" onClick={() => turn(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>}
          <p aria-live="polite">{name}{covers.length > 1 && <span> · {index + 1} de {covers.length}</span>}</p>
          {covers.length > 1 && <button type="button" aria-label="Portada siguiente" onClick={() => turn(1)}><ChevronRight size={20} aria-hidden="true" /></button>}
        </div>}
        <Stage composer={composer} original={original}>
          {missing ? <div className="v2-empty" role="status">
            {missing.endsWith('…') && <LoaderCircle className="motion-safe:animate-spin" size={22} aria-hidden="true" />}
            <p>{missing}</p>
            {cover && failed.has(cover.id) && <button type="button" className="asset-button" onClick={retry}>Reintentar</button>}
          </div> : !qr && <p className="v2-hint">Sube tu QR para verlo camuflado en esta portada.</p>}
        </Stage>
        {readings && <ul className="v2-reading" aria-label="Lectura del QR">{readings.map(({ width, ok }) =>
          <li key={width} className={ok ? 'scan-pass' : 'scan-fail'}>{ok ? <Check size={15} aria-hidden="true" /> : <X size={15} aria-hidden="true" />}
            {ok ? 'Se lee' : 'No se lee'} a {width} px</li>)}</ul>}
        {content && <div className="v2-actions">
          <button type="button" className="asset-button" onClick={() => void composer.propose()}><Shuffle size={16} aria-hidden="true" />Otra propuesta</button>
          <button type="button" className="asset-button" onClick={() => void composer.relocate()}><MapPin size={16} aria-hidden="true" />Cambiar de sitio</button>
          <button type="button" className="asset-button" aria-pressed={original} onClick={() => setOriginal(value => !value)}>
            {original ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}{original ? 'Ver con QR' : 'Ver sin QR'}</button>
        </div>}
        {content && <p className="auto-tip">Toca el código y arrástralo para moverlo. Tira de su esquina para cambiar el tamaño.</p>}
        {readings && !legible && settled && <p className="import-error" role="alert">Así no se lee bien. Pulsa «Cambiar de sitio», hazlo más grande o elige «Seguro».</p>}
        {error && <p className="import-error" role="alert">{error}</p>}
        {readings && <details className="v2-details" onToggle={event => setInspecting(event.currentTarget.open)}>
          <summary><QrCode size={17} aria-hidden="true" />Ver cómo se lee en pequeño<ChevronDown size={16} aria-hidden="true" /></summary>
          {inspecting && <div className="v2-samples" data-busy={!settled}>{readings.map(reading =>
            <Sample key={reading.width} reading={reading} source={composer.stage.current} height={height} />)}</div>}
        </details>}
      </section>

      <section className="v2-settings" aria-labelledby="v2-look">
        <div className="auto-label"><h2 id="v2-look"><span className="auto-step">2</span> Elige el aspecto</h2></div>
        <Choice label="Camuflaje" names={CAMOUFLAGE_NAMES} help={LEVEL_HELP} value={level} onChange={level => restyle({ level })} />
        <Choice label="Estilo" names={STYLE_NAMES} help={STYLE_HELP} value={style} onChange={style => restyle({ style })} />
        <FormatOptions height={height} running={false} onChange={height => restyle({ height })} />
        {recipe && content && <details className="v2-details">
          <summary><SlidersHorizontal size={17} aria-hidden="true" />Ajustes finos<ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="v2-fine">
            <Slider label="Tamaño del código" value={recipe.spot.side} min={content.side} max={SIDE.max} step={.005} show={percent(recipe.spot.side)} onChange={side => adjust({ spot: { side } })} />
            <Slider label="Giro" value={recipe.spot.angle} min={-15} max={15} step={.5} show={number.format(recipe.spot.angle) + '°'} onChange={angle => adjust({ spot: { angle } })} />
            <Slider label="Esquinas" value={round} min={0} max={.5} step={.05} show={round < .1 ? 'Rectas' : round > .4 ? 'Redondas' : 'Suaves'} onChange={round => restyle({ round })} />
            <Slider label="Acercar la portada" value={recipe.frame.zoom} min={1} max={1.6} step={.01} show={percent(recipe.frame.zoom)} onChange={zoom => adjust({ frame: { zoom } })} />
            <Slider label="Mover la portada a los lados" value={recipe.frame.x} min={-1} max={1} step={.02} show={String(Math.round(recipe.frame.x * 100))} onChange={x => adjust({ frame: { x } })} />
            <Slider label="Mover la portada arriba o abajo" value={recipe.frame.y} min={-1} max={1} step={.02} show={String(Math.round(recipe.frame.y * 100))} onChange={y => adjust({ frame: { y } })} />
          </div>
        </details>}
      </section>

      <section className="v2-make" aria-labelledby="v2-create">
        <div className="auto-label"><h2 id="v2-create"><span className="auto-step">3</span> Crea tus imágenes</h2></div>
        {started && !batch.error && <div className="auto-progress">
          <div role="status">{running ? (progress.current ? `Creando imagen ${progress.current} de ${AUTOMATIC_COUNT}` : 'Eligiendo portadas…') : `${progress.current} imágenes listas`}
            {progress.current > 0 && results}</div>
          {running && <progress max={AUTOMATIC_COUNT} value={progress.current} aria-label="Progreso de generación" />}
        </div>}
        {!(started && running) && <button type="button" className="primary-button auto-repeat" disabled={!content || busy || saving || !ready || !covers.length}
          onClick={() => content && generate({ payload: content.bytes, height, style, level, round })}>
          {done ? <RefreshCw size={18} aria-hidden="true" /> : <Zap size={18} aria-hidden="true" />}{done ? 'Generar otras 20' : 'Generar 20 imágenes'}
        </button>}
        <p className="auto-tip">{running ? 'Mantén la página abierta hasta que termine.'
          : 'Las 20 usan este aspecto. En cada portada se busca el mejor sitio para tu QR.'}</p>
        <button type="button" className="asset-button v2-save" disabled={!settled || !legible || saved || busy || saving} onClick={() => void save()}>
          {saving ? <LoaderCircle className="motion-safe:animate-spin" size={17} aria-hidden="true" /> : saved ? <Check size={17} aria-hidden="true" /> : <Save size={17} aria-hidden="true" />}
          {saving ? 'Guardando…' : saved ? 'Guardada en tu Biblioteca' : 'Guardar solo esta imagen'}
        </button>
        {saveError && <p className="import-error" role="alert">{saveError}</p>}
        {batch.error && started && <p className="import-error" role="alert">{batch.error}</p>}
      </section>
    </div>
  </section>
}
