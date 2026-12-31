import { useState } from 'react'
import { Check, RotateCcw, Zap } from 'lucide-react'

const defaults = { maxConsecutive: 1, poolSize: 5 }
type Preferences = typeof defaults
const fields = [
  {
    id: 'maxConsecutive',
    title: 'Tandas consecutivas',
    hint: 'Cuántos lotes seguidos pueden usar la misma foto antes de dejarla descansar un lote.',
    max: 10,
  },
  {
    id: 'poolSize',
    title: 'Fondos candidatos',
    hint: 'La app elige entre los fondos que mejor combinan con tu QR. Un número alto da más variedad.',
    max: 20,
  },
] as const

function loadPreferences(key: string) {
  const values = { ...defaults }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    for (const { id, max } of fields) {
      const value = saved?.[id]
      if (Number.isInteger(value) && value >= 1 && value <= max) values[id] = value
    }
  } catch { /* Las preferencias también funcionan si se bloquea el almacenamiento. */ }
  return values
}

export function useExpressSettings(ownerId: string) {
  const key = 'generador-qr:express:' + ownerId
  const [values, setValues] = useState(() => loadPreferences(key))
  const [status, setStatus] = useState('')
  function change(next: Preferences) {
    setValues(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setStatus('Cambios guardados en este dispositivo.')
    } catch { setStatus('Los cambios solo se conservarán hasta cerrar esta página.') }
  }
  return { values, change, status }
}

export function Ajustes({ values, change, status, children }: ReturnType<typeof useExpressSettings> & {children?:React.ReactNode}) {
  return <main className="studio-inner preferences">
    <div className="studio-heading">
      <h1>Ajustes</h1>
      <p>Las preferencias se aplicarán al próximo lote en este dispositivo.</p>
    </div>
    <section className="preferences-panel" aria-labelledby="express-heading">
      <h2 className="express-title" id="express-heading"><Zap size={20} aria-hidden="true" />Fondos automáticos</h2>
      {fields.map(({ id, max, title, hint }) => <div key={id} className="preference">
        <div>
          <label htmlFor={id}>{title}</label>
          <p id={id + '-hint'}>{hint}</p>
        </div>
        <select id={id} value={values[id]} aria-describedby={id + '-hint'}
          onChange={e => change({ ...values, [id]: Number(e.target.value) })}>
          {Array.from({ length: max }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
        </select>
      </div>)}
      <div className="preference-footer">
        <button type="button" className="asset-link" onClick={() => change(defaults)}>
          <RotateCcw size={16} aria-hidden="true" />Restablecer ajustes
        </button>
        <p role="status">{status && <Check size={16} aria-hidden="true" />}{status}</p>
      </div>
    </section>
    {children}
  </main>
}
