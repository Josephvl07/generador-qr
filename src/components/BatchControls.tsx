import { Layers, Minus, Plus, RectangleVertical, Square } from 'lucide-react'
import { LEVELS, type Level, type Height } from '../lib/variants'
import type { BatchSettings } from '../types/batch'
import type { BatchState } from '../lib/useBatch'

const descriptions: Record<Level, string> = {
  Conservador: 'QR del 60 al 70 % del ancho, con opacidad completa.',
  Medio: 'QR del 45 al 60 % del ancho, con opacidad del 85 al 95 %.',
  Agresivo: 'La tinta se adapta a la luz y al color de cada zona de la foto.',
  Extreme: 'Mayor transparencia. Comprueba la lectura antes de publicar.',
}

type Props = {
  settings: BatchSettings
  change: (settings: BatchSettings) => void
  backgrounds: number
  disabled: boolean
  batch: BatchState
  generate: () => void
}

export function FormatOptions({ height, running, onChange }: {
  height: Height; running: boolean; onChange: (height: Height) => void
}) {
  return (
    <fieldset disabled={running} className="batch-options">
      <legend>Formato de salida</legend>
      <div className="format-options">
        {([1080, 1920] as const).map(size => {
          const Icon = size === 1080 ? Square : RectangleVertical
          return <button key={size} type="button" aria-pressed={height === size}
            onClick={() => onChange(size)}>
            <Icon size={24} strokeWidth={1.7} aria-hidden="true" />
            <span>{size === 1080 ? 'Cuadrado' : 'Vertical'}<small>1080 × {size} px</small></span>
          </button>
        })}
      </div>
    </fieldset>
  )
}

export function BatchControls({ settings, change, backgrounds, disabled, batch, generate }: Props) {
  const { level, height, count } = settings
  const { progress, running, ready } = batch
  const total = count * backgrounds
  return (
    <section className="batch-controls" aria-label="Configuración del lote">
      <FormatOptions height={height} running={running} onChange={size => change({ ...settings, height: size })} />
      <fieldset disabled={running} className="batch-options">
        <legend>Nivel de integración</legend>
        <div className="level-options">
          {(Object.keys(LEVELS) as Level[]).map(value => (
            <button type="button" key={value} aria-pressed={level === value}
              onClick={() => change({ ...settings, level: value })}>{value}</button>
          ))}
        </div>
        <p>{descriptions[level]}</p>
      </fieldset>
      <div className="count-control">
        <label htmlFor="count">Variantes por fondo<small>Entre 10 y 20</small></label>
        <div>
          <button type="button" aria-label="Restar una variante" disabled={running || count <= 10}
            onClick={() => change({ ...settings, count: count - 1 })}><Minus size={17} /></button>
          <select id="count" value={count} disabled={running}
            onChange={event => change({ ...settings, count: Number(event.target.value) })}>
            {Array.from({ length: 11 }, (_, i) => <option key={i + 10}>{i + 10}</option>)}
          </select>
          <button type="button" aria-label="Sumar una variante" disabled={running || count >= 20}
            onClick={() => change({ ...settings, count: count + 1 })}><Plus size={17} /></button>
        </div>
      </div>
      <button type="button" className="primary-button" disabled={disabled || !ready || running} onClick={generate}>
        <Layers size={20} aria-hidden="true" />
        {running ? 'Generando…' : 'Generar lote'}{total > 0 && ` · ${total} PNG`}
      </button>
      {batch.error && <p role="alert" className="import-error">{batch.error}</p>}
      {progress.total > 0 && !batch.error && (
        <div className="batch-progress">
          <div role="status">
            {running ? `Variante ${progress.current} de ${progress.total}`
              : `${progress.current} PNG guardados en ${(progress.elapsed / 1000).toFixed(1)} s`}
            <a href="#resultados">Ver lote</a>
          </div>
          <progress value={progress.current} max={progress.total} aria-label="Progreso del lote" />
        </div>
      )}
    </section>
  )
}
