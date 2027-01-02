import { useEffect, useId, useRef } from 'react'
import { Check, X } from 'lucide-react'
import { WIDTH } from '../../lib/v2/recipe'
import type { Reading } from '../../lib/v2/verify'

export function Choice<T extends string>({ label, names, help, value, onChange }: {
  label: string; names: Record<T, string>; help: Record<T, string>; value: T; onChange: (value: T) => void
}) {
  return <fieldset className="batch-options">
    <legend>{label}</legend>
    <div className="level-options">{(Object.keys(names) as T[]).map(id =>
      <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{names[id]}</button>)}</div>
    <p>{help[value]}</p>
  </fieldset>
}

export function Slider({ label, value, min, max, step, show, onChange }: {
  label: string; value: number; min: number; max: number; step: number; show: string; onChange: (value: number) => void
}) {
  const id = useId()
  return <label className="v2-slider" htmlFor={id}>
    <span>{label}<output>{show}</output></span>
    <input id={id} type="range" aria-label={label} aria-valuetext={show} min={min} max={max} step={step} value={value}
      onChange={event => onChange(Number(event.target.value))} />
  </label>
}

/** La imagen al tamaño real de la prueba y qué pasa al leerla así. */
export function Sample({ reading, source, height }: { reading: Reading; source: HTMLCanvasElement | null; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null), { width, ok } = reading, tall = Math.round(height * width / WIDTH)
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    if (source) ctx.drawImage(source, 0, 0, width, tall)
  }, [source, width, tall, reading])
  const tests: [string, boolean][] = [['Algo movida', reading.blur], ['Con poca luz', reading.dim], ['Con ruido', reading.noise]]
  return <article className="v2-sample">
    <canvas ref={canvas} width={width} height={tall} style={{ width }} aria-hidden="true" />
    <div>
      <h3>A {width} píxeles de ancho</h3>
      <ul>{[['Tal cual', ok] as const, ...tests].map(([name, passed]) => <li key={name} data-ok={passed}>
        {passed ? <Check size={15} aria-hidden="true" /> : <X size={15} aria-hidden="true" />}{name}: {passed ? 'se lee' : 'no se lee'}</li>)}</ul>
    </div>
  </article>
}
