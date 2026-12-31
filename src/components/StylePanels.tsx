import { useEffect, useState } from 'react'
import { ChevronDown, Palette, Star } from 'lucide-react'
import { STYLES, type QrStyle } from '../lib/qr-design'
import { linkId, savedLinks, setStylePrefs, STYLE_LABELS, stylePrefs, styleStats } from '../lib/designer-store'
import type { StylePreferences, StyleStat } from '../types/batch'

export function StylePreferencesPanel({owner}:{owner:string}) {
  const [prefs,set] = useState(()=>stylePrefs(owner))
  const [status,message] = useState('')
  function change(next:StylePreferences) {
    if (next.excluded.length===STYLES.length) {
      message('Deja al menos un estilo activo para la rotación.')
      return
    }
    try {
      setStylePrefs(owner,next)
      set(next)
      message('Estilos guardados en este dispositivo.')
    } catch { message('El navegador no permite guardar preferencias.') }
  }
  return <section className="preferences-panel style-settings">
    <h2 className="express-title"><Palette size={20}/>Estilos favoritos</h2>
    <p>En el Diseñador QR, la estrella da el doble de peso al estilo. Desmarca la casilla para excluirlo de la rotación.</p>
    {STYLES.map(style=>{
      const enabled=!prefs.excluded.includes(style)
      const favorite=prefs.favorites.includes(style)
      const name=STYLE_LABELS[style]
      return <div key={style} className="style-choice">
        <label><input type="checkbox" checked={enabled} onChange={()=>change({
          excluded: enabled ? [...prefs.excluded,style] : prefs.excluded.filter(s=>s!==style),
          favorites:prefs.favorites.filter(s=>s!==style),
        })}/>{name}</label>
        <button type="button" aria-label={'Estilo favorito '+name} aria-pressed={favorite} disabled={!enabled}
          onClick={()=>change({...prefs,favorites:favorite ? prefs.favorites.filter(s=>s!==style) : [...prefs.favorites,style]})}>
          {favorite && '×2'}<Star size={20} fill={favorite?'currentColor':'none'}/>
        </button>
      </div>
    })}
    <div className="preference-footer">
      <button className="asset-link" type="button" onClick={()=>change({favorites:[],excluded:[]})}>Restablecer estilos</button>
      <p role="status">{status}</p>
    </div>
  </section>
}

export function StyleStats({owner,revision}:{owner:string;revision:number}) {
  const [open,show]=useState(false)
  const [rows,setRows]=useState<StyleStat[]>()
  const [names,setNames]=useState(new Map<string,string>())
  const [error,warn]=useState(false)
  useEffect(()=>{
    if (!open) return
    let closed=false
    warn(false)
    const links=Promise.all(savedLinks(owner).map(async entry=>[await linkId(entry.url),entry.name] as const))
    Promise.all([styleStats(owner),links]).then(([items,labels])=>{
      if (!closed) {setRows(items);setNames(new Map(labels))}
    }).catch(()=>{if (!closed) warn(true)})
    return ()=>{closed=true}
  },[owner,revision,open])
  const totals=new Map<QrStyle,{count:number;scans:number}>()
  const links=new Map<string,number>()
  for(const row of rows??[]) {
    const entry=totals.get(row.estilo)??{count:0,scans:0}
    entry.count+=row.veces_usado
    entry.scans+=row.legibles
    totals.set(row.estilo,entry)
    links.set(row.enlace_asociado, (links.get(row.enlace_asociado)??0)+row.vivas)
  }
  return <details className="usage-panel" onToggle={e=>show(e.currentTarget.open)}>
    <summary><Palette size={19}/>Estadísticas del Diseñador QR<ChevronDown size={17}/></summary>
    {error || !rows?.length ? <p className="usage-message">{error ? 'No se pudieron cargar los estilos. Vuelve a abrir el panel.'
      : rows ? 'Cuando guardes tus diseños en la nube, verás los usos y las lecturas aquí.' : 'Consultando diseños…'}</p>
      : <div className="usage-breakdown design-stats">
        <section><h3>Estilos por porcentaje de lectura</h3>
          {[...totals.entries()].sort(([,a],[,b])=>b.scans/b.count-a.scans/a.count).map(([key,val])=>
            <div key={key}><span>{STYLE_LABELS[key]}</span><span>{val.count} usos · {Math.round(100*val.scans/val.count)} %</span></div>)}
        </section>
        <section><h3>Imágenes en Biblioteca por enlace</h3>
          {[...links.entries()].sort(([,a],[,b])=>b-a).map(([key,n])=>
            <div key={key}><span>{names.get(key)??'Enlace '+key.slice(0,8)}</span><span>{n} {n===1?'imagen':'imágenes'}</span></div>)}
        </section>
      </div>}
  </details>
}
