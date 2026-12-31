import { STYLES, validateUrl, type QrStyle } from './qr-design'
import { cacheAsset, cached, localVariants } from './batch-store'
import { check, clientFor } from './cloud'
import type { StylePreferences, StyleStat } from '../types/batch'

export const STYLE_LABELS:Record<QrStyle,string> = {
  classic:'Clásico', rounded:'Redondeado', dots:'Puntos', diamond:'Diamante', gradient:'Gradiente', combo:'Combo',
}
type LinkRecord = {name:string; url:string; styles:QrStyle[]}
const linkKey = (owner:string) => 'generador-qr:enlaces:'+owner
const prefsKey = (owner:string) => 'generador-qr:estilos:'+owner

export function savedLinks(owner:string):LinkRecord[] {
  try {
    const data = JSON.parse(localStorage.getItem(linkKey(owner)) ?? '[]')
    if (!Array.isArray(data)) return []
    return data.filter(row=>typeof row?.name==='string' && typeof row.url==='string' && Array.isArray(row.styles))
  } catch { return [] }
}
export function saveLink(owner:string, name:string, url:string, styles:QrStyle[]) {
  const address = validateUrl(url)
  const rows = savedLinks(owner)
  const current = rows.find(row=>row.url===address)
  const history = new Set([...(current?.styles ?? []), ...styles])
  const next = {name:name.trim().slice(0,80) || current?.name || new URL(address).hostname, url:address, styles:[...history]}
  localStorage.setItem(linkKey(owner),JSON.stringify([next,...rows.filter(row=>row.url!==address)]))
}

export async function linkId(url:string) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url))
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

export function stylePrefs(owner:string):StylePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(prefsKey(owner)) ?? '{}')
    return {favorites:STYLES.filter(s=>saved.favorites?.includes(s)), excluded:STYLES.filter(s=>saved.excluded?.includes(s))}
  } catch { return {favorites:[],excluded:[]} }
}
export function setStylePrefs(owner:string, prefs:StylePreferences) {
  localStorage.setItem(prefsKey(owner), JSON.stringify(prefs))
}

export async function styleStats(owner:string) {
  const key = 'qr:stats'
  const rows:StyleStat[] = []
  if (navigator.onLine) {
    try {
      const client = await clientFor(owner)
      for (let from=0; ;from+=500) {
        const result = await client.from('qr_styles')
          .select('enlace_asociado,estilo,veces_usado,legibles,vivas,ultima_fecha,readability')
          .eq('owner_id',owner).order('id').range(from,from+499)
        check(result.error,result.status)
        rows.push(...(result.data??[]))
        if (!result.data || result.data.length<500) break
      }
      await cacheAsset(owner,key,rows).catch(()=>{})
    } catch {
      const previous = await cached<StyleStat[]>(owner,key)
      if (!previous) throw new Error('No se pudieron cargar las estadísticas de estilos.')
      rows.splice(0,rows.length,...previous)
    }
  } else rows.push(...await cached<StyleStat[]>(owner,key) ?? [])
  return rows
}

export async function designContext(owner:string, url:string, consecutive=1) {
  const link = await linkId(url)
  const usage = (await styleStats(owner).catch(()=>[])).filter(row=>row.enlace_asociado===link)
  const local = (await localVariants(owner)).filter(item=>item.qr_link===link && item.qr_style)
  const recent = local.map(item=>({batch_id:item.batchId,qr_style:item.qr_style!,created_at:item.created_at}))
  if (navigator.onLine && usage.length) {
    try {
      const client = await clientFor(owner)
      const result = await client.from('generations').select('batch_id,qr_style,created_at')
        .eq('owner_id',owner).eq('qr_link',link).order('created_at',{ascending:false}).limit(20*consecutive)
      check(result.error,result.status)
      for (const row of result.data??[]) {
        if (row.batch_id && row.qr_style) recent.push({batch_id:row.batch_id,qr_style:row.qr_style,created_at:row.created_at})
      }
    } catch { /* Se puede calcular el descanso con los últimos lotes de este dispositivo. */ }
  }
  const batches = new Map<string,Set<QrStyle>>()
  for (const row of recent.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))) {
    if (!batches.has(row.batch_id) && batches.size===consecutive) break
    const set=batches.get(row.batch_id)??new Set<QrStyle>()
    set.add(row.qr_style)
    batches.set(row.batch_id,set)
  }
  const resting = STYLES.filter(style=>batches.size===consecutive && [...batches.values()].every(set=>set.has(style)))
  for (const item of local) {
    if (!item.pending_upload || item.qr_link!==link || !item.qr_style) continue
    const entry = usage.find(row=>row.estilo===item.qr_style)
    if (entry) {
      entry.veces_usado++
      if (item.created_at>entry.ultima_fecha) entry.ultima_fecha=item.created_at
    } else usage.push({enlace_asociado:link, estilo:item.qr_style, veces_usado:1, ultima_fecha:item.created_at,
      legibles:Number(item.scan_ok), vivas:1, readability:item.qr_readability??'risky'})
  }
  return {link, prefs:stylePrefs(owner), usage, resting}
}
