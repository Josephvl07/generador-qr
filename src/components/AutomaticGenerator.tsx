import { Check, ChevronDown, Clapperboard, ImagePlus, Images, LayoutGrid, LoaderCircle, Mountain, QrCode, RefreshCw, ScanLine, SlidersHorizontal, Upload, X, Zap } from 'lucide-react'
import type { Collection } from '../types/batch'
import type { ReactNode } from 'react'
import type { BatchState } from '../lib/useBatch'
import { LEVELS, type Level, type Height } from '../lib/variants'
import sample from '../assets/muestra.svg'
import { FormatOptions } from './BatchControls'
import { ImportZone } from './ImportZone'
import { useBlobUrl } from './Preview'

export const AUTOMATIC_COUNT = 20

const examples: Record<Level, { caption: string; detail: string }> = {
  Conservador: { caption: 'Más visible', detail: 'El QR se ve grande y con más contraste para facilitar el escaneo.' },
  Medio: { caption: 'Equilibrado', detail: 'El QR se mezcla con el fondo sin perder demasiado contraste.' },
  Agresivo: { caption: 'Integrado', detail: 'La textura y el color de la foto se ven entre los módulos del QR.' },
  Extreme: { caption: 'Más sutil', detail: 'Menos contraste y más transparencia. Prueba la lectura con tu cámara antes de publicar.' },
}

type Props = {
  savedQr:ReactNode
  coverOptions:ReactNode
  individual?:number
  favorites:boolean
  collection: Collection
  chooseCollection: (value: Collection) => void
  coverCount: number
  selected: boolean
  reading: boolean
  preview?: string
  level: Level
  choose: (level: Level) => void
  height: Height
  resize: (height: Height) => void
  qr?: File
  loading: boolean
  busy: boolean
  addQr: (files: File[]) => Promise<void>
  removeQr: () => void
  repeat: () => void
  manual: () => void
  single: () => void
  batch: BatchState
  started: boolean
  hasReference: boolean
  children: ReactNode
}

export function AutomaticGenerator({ level, choose, height, resize, qr, loading, busy, addQr, savedQr,
  collection, chooseCollection, coverCount, selected, reading, preview, coverOptions, individual, favorites,
  removeQr, repeat, manual, single, batch, started, hasReference, children }: Props) {
  const url = useBlobUrl(qr)
  const { running, ready, progress } = batch
  const done = started && !running && !batch.error && progress.current === AUTOMATIC_COUNT
  return (
    <section className="automatic" aria-labelledby="auto-title">
      <div className="auto-heading">
        <h1 id="auto-title">Genera {AUTOMATIC_COUNT} imágenes <span>con tu QR</span></h1>
        <div className="collection-bar">
          <div className="collection-choices" role="group" aria-label="Fondos automáticos">
            {([['afterlive','afterlive',Clapperboard], ['landscape','Paisajes',Mountain], ['mixed','Variados',LayoutGrid]] as const)
              .map(([key,label,Icon])=><button type="button" key={key} disabled={busy}
                aria-pressed={collection===key} onClick={()=>chooseCollection(key)}>
                <Icon size={17} aria-hidden="true" />{label}
              </button>)}
          </div>
          <div className="collection-note">
            {collection==='afterlive' ? <>
              <span>{reading && !coverCount ? 'Cargando portadas…' : individual ? 'Portada #'+individual
                : coverCount + (coverCount===1 ? ' portada' : ' portadas') + (favorites ? (coverCount===1?' favorita':' favoritas') : selected ? (coverCount===1 ? ' elegida' : ' elegidas') : ' disponibles')}</span>
              <a href="#portadas"><Images size={16} aria-hidden="true" />Elegir portadas</a>
            </> : collection==='landscape' ? 'Solo paisajes, cielos y atardeceres.' : 'Fotos, fondos guardados y degradados.'}
          </div>
        </div>
      </div>
      {coverOptions}
      <div className="auto-workspace">
        <fieldset className="camouflage" disabled={busy}>
          <legend><span className="auto-step">1</span> Elige el camuflaje</legend>
          <div className="camouflage-options">
            {(Object.keys(LEVELS) as Level[]).map(value => (
              <button type="button" key={value} aria-label={value} aria-pressed={level === value}
                aria-describedby={'example-' + value} onClick={() => choose(value)}>
                <span className="camouflage-preview" aria-hidden="true"
                  style={preview && collection==='afterlive' ? {backgroundImage:'linear-gradient(#10081726,#10081755), url('+preview+')',backgroundPosition:'center 35%'} : undefined}>
                  <img src={sample} alt="" />
                  {level === value && <span><Check size={14} strokeWidth={3} /></span>}
                </span>
                <strong>{value}</strong>
                <small id={'example-' + value}>{examples[value].caption}</small>
              </button>
            ))}
          </div>
          <p className="auto-tip" aria-live="polite">{examples[level].detail}</p>
        </fieldset>

        <section className="auto-upload" aria-labelledby="auto-import">
          <div className="auto-label">
            <h2 id="auto-import"><span className="auto-step">2</span> Elige tu QR</h2>
            {!qr && savedQr}
            {qr && <button type="button" className="remove-qr" disabled={busy} onClick={removeQr}>
              <X size={15} aria-hidden="true" />Quitar QR
            </button>}
          </div>
          {!ready && !batch.error ? <div className="auto-ready" role="status">
            <LoaderCircle className="animate-spin" size={20} />Preparando el generador…
          </div> : <>
            <div className={qr ? 'auto-replace' : 'auto-drop'}>
              <ImportZone kind="qr" remaining={1} busy={loading} disabled={busy || !ready} onImport={addQr}
                label={qr ? 'Cambiar QR' : 'Subir QR y generar 20 imágenes'}>
                {qr ? <>
                  <img className="qr-thumb" alt="QR importado" src={url} />
                  <div className="min-w-0"><p className="truncate">{qr.name}</p>
                    {!running && <strong>Cambiar QR</strong>}
                  </div>
                </> : <>
                  <QrCode className="auto-qr-icon" size={40} strokeWidth={1.65} aria-hidden="true" />
                  <span className="auto-action"><Upload size={18} aria-hidden="true" />Subir QR y generar {AUTOMATIC_COUNT}</span>
                  <span className="auto-hint">PNG de 300 × 300 px o más</span>
                </>}
              </ImportZone>
            </div>
            {qr && savedQr}
            {qr && <>
              {started && !batch.error && <div className="auto-progress">
                <div role="status">
                  {running ? (progress.current ? `Creando imagen ${progress.current} de ${AUTOMATIC_COUNT}` : 'Eligiendo fondos…')
                    : `${progress.current} imágenes listas`}
                  {progress.current > 0 && <a href="#resultados">Ver imágenes</a>}
                </div>
                {running && <progress max={AUTOMATIC_COUNT} value={progress.current} aria-label="Progreso de generación" />}
              </div>}
              {!running && <button className="primary-button auto-repeat" type="button" disabled={busy || !ready} onClick={repeat}>
                {done ? <RefreshCw size={18} aria-hidden="true" /> : <Zap size={18} aria-hidden="true" />}
                {done ? 'Generar otras 20' : 'Generar 20 imágenes'}
              </button>}
            </>}
          </>}
          {batch.error && <p className="import-error" role="alert">{batch.error}</p>}
          <p className="auto-tip">{running ? 'Mantén la página abierta hasta que termine.'
            : done ? 'Puedes cambiar los fondos o el camuflaje y repetir con este QR.'
              : batch.uploads.online ? 'Tus QR y tus imágenes se guardan en tu cuenta privada.' : 'Las imágenes se guardarán aquí hasta que tengas conexión.'}</p>
        </section>
      </div>

      <div className="auto-extra">
        <details>
          <summary>
            <SlidersHorizontal size={17} aria-hidden="true" />Más opciones
            <span>{height === 1080 ? 'Cuadrado' : 'Vertical'}{hasReference && ' · Con referencia'}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="auto-formats">
            <FormatOptions height={height} running={busy} onChange={resize} />
            {children}
          </div>
        </details>
        <div className="other-modes">
          <button type="button" onClick={manual} disabled={busy}><ImagePlus size={17} aria-hidden="true" />Usar mis fotos</button>
          <button type="button" onClick={single} disabled={busy}><ScanLine size={17} aria-hidden="true" />Prueba individual</button>
        </div>
      </div>
    </section>
  )
}
