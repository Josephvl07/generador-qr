import { drawDesign, STYLES, type QrStyle } from './qr-design'
import type { AssetContext, DesignerJob, StylePreferences, StyleStat } from '../types/batch'

type Tested = {style:QrStyle; readability:'ok'|'risky'}
export function styleRotation<T extends Tested>(options:T[], prefs:StylePreferences, history:StyleStat[], resting:QrStyle[] = []) {
  const eligible = options.filter(item=>!prefs.excluded.includes(item.style))
  if (!eligible.length) throw new Error('Activa al menos un estilo de QR en Ajustes.')
  const ready = eligible.filter(item=>!resting.includes(item.style))
  // Si todos participaron en la última tanda, reanudar la rotación completa.
  const pool = (ready.length ? ready : eligible).map(item=>{
    const previous = history.find(entry=>entry.estilo===item.style)
    const weight = (prefs.favorites.includes(item.style)?2:1) * (item.readability==='ok'?1:.5)
    return {item,weight,uses:0,recent:Date.parse(previous?.ultima_fecha??'')||0,total:previous?.veces_usado??0}
  })
  // Reparto proporcional. A igual cuota se elige el que lleva más tiempo sin aparecer.
  let tick = Math.max(...pool.map(row=>row.recent))
  return () => {
    pool.sort((a,b)=>(a.uses+.5)/a.weight-(b.uses+.5)/b.weight ||
      a.recent-b.recent || a.total-b.total)
    const chosen=pool[0]
    chosen.uses++
    chosen.recent=++tick
    return chosen.item
  }
}

export async function prepareDesigns(job:DesignerJob, ctx:NonNullable<AssetContext['designContext']>) {
  const {options,url,rotate} = job
  const prefs = rotate ? ctx.prefs : {favorites:[],excluded:[]}
  const styles = rotate ? STYLES.filter(style=>!prefs.excluded.includes(style)) : [job.style]
  const designs = []
  for (const style of styles) {
    const rendered = await drawDesign(url,style,options)
    designs.push({style, url, ...rendered})
  }
  if (designs.length && !designs.some(value=>value.scan512))
    throw new Error('El QR no se lee a 512 px. Simplifica el diseño o el centro y vuelve a probar.')
  const next = styleRotation(designs.filter(item=>item.scan512), prefs,ctx.usage,rotate?ctx.resting:[])
  const {foreground,background,accent} = options
  return () => {
    const design = next()
    return { design, fields:{qr_link:ctx.link, qr_style:design.style, qr_readability:design.readability,
      qr_colors:{foreground,background,accent}} }
  }
}
