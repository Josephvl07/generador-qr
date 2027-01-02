import type { AssetContext, BatchJob } from '../types/batch'
import type { CoverState, Database } from '../types/database'
import { cached, cachedAssetKeys, cacheAsset, openLibrary } from './batch-store'
import { clientFor, check } from './cloud'
import { cleanJpeg } from './clean'
import type { Stats } from './history'

export type Cover = Omit<Database['public']['Tables']['qr_covers']['Row'], 'owner_id'>
export class CoverError extends Error {}
const catalog = 'afterlive:index'
const fileKey = (id:string) => 'afterlive-' + id
const active = new Map<string,Promise<Cover[]>>()

export function eligible(rows: Cover[]) {
  const selected = rows.filter(row=>row.state === 'selected')
  return selected.length ? selected : rows.filter(row=>row.state === 'available')
}

async function forget(owner:string, ids:string[]) {
  if (!ids.length) return
  const db = await openLibrary(owner)
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx = db.transaction('assets','readwrite')
      const store = tx.objectStore('assets')
      for (const id of ids) store.delete(fileKey(id))
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

async function readIndex(owner:string):Promise<Cover[]> {
  if (!navigator.onLine) return await cached<Cover[]>(owner,catalog) ?? []
  const client = await clientFor(owner)
  const rows: Cover[] = []
  for (let from=0; ;from+=1000) {
    const result = await client.from('qr_covers').select('id,position,state,favorite').eq('owner_id',owner)
      .order('position').range(from,from+999)
    check(result.error,result.status)
    if (!result.data?.length) break
    rows.push(...result.data)
    if (result.data.length<1000) break
  }
  await forget(owner, rows.filter(row=>row.state === 'removed').map(row=>row.id))
  await cacheAsset(owner,catalog,rows).catch(()=>{})
  return rows
}

export function coverIndex(owner:string) {
  const current = active.get(owner)
  if (current) return current
  const request = readIndex(owner).finally(()=>active.delete(owner))
  active.set(owner,request)
  return request
}

// Reanudar el recorrido en el mismo punto si hay muchas altas o se pierde la conexión.
export async function syncCovers(owner:string, force=false) {
  if (!navigator.onLine) return false
  const key = 'afterlive:sync'
  const last = await cached<{ time:number; cursor?:string }>(owner,key)
  if (!force && last && !last.cursor && Date.now()-last.time < 6*3600_000) return false
  const client = await clientFor(owner)
  let changed = false, cursor = last?.cursor
  for (let page=0; page<6; page++) {
    const { data, error } = await client.functions.invoke<{added:number;cursor?:string}>('qr-covers',
      { body:{sync:true,cursor}, signal:AbortSignal.timeout(18000) })
    if (error || !data) {
      if (force) throw new CoverError('No se pudieron buscar portadas nuevas.')
      break
    }
    changed ||= data.added > 0
    cursor = data.cursor || undefined
    await cacheAsset(owner,key,{ time:Date.now(),cursor })
    if (!cursor) break
  }
  return changed
}

export async function setCoverState(owner:string, ids:string[], state:CoverState) {
  return editCovers(owner,ids,{state})
}

export async function setCoverFavorite(owner:string, ids:string[], favorite:boolean) {
  return editCovers(owner,ids,{favorite})
}

async function editCovers(owner:string, ids:string[], patch:{state?:CoverState; favorite?:boolean}) {
  const {state,favorite} = patch
  if (!navigator.onLine) throw new CoverError('Conéctate para cambiar las portadas en todos tus dispositivos.')
  const client = await clientFor(owner)
  await active.get(owner)
  for (let start=0; start<ids.length; start+=80) {
    const group = ids.slice(start,start+80)
    let query = client.from('qr_covers').update(patch).eq('owner_id',owner).in('id',group)
    if (favorite!==undefined) query = query.eq('state','selected')
    if (state==='removed') query = query.eq('state','trash')
    const result = await query.select('id')
    check(result.error,result.status)
    const changed = new Set(result.data?.map(row=>row.id))
    const previous = await cached<Cover[]>(owner,catalog)
    if (previous) await cacheAsset(owner,catalog,previous.map(row=>changed.has(row.id)
      ? {...row,...patch,favorite:state && state!=='selected' ? false : favorite ?? row.favorite} : row))
    if (state==='removed') await forget(owner,[...changed])
    if (changed.size!==group.length) throw new CoverError('La lista cambió en otro dispositivo. Actualiza las portadas.')
  }
}

type Download = {id:string; jpeg_base64:string}
export async function coverFiles(owner:string, ids:string[]):Promise<Map<string,File>> {
  const files = new Map<string,File>()
  await Promise.all(ids.map(async id=>{
    const file = await cached<File>(owner,fileKey(id))
    if (file) files.set(id,file)
  }))
  const missing = ids.filter(id=>!files.has(id))
  if (missing.length && navigator.onLine) {
    const client = await clientFor(owner)
    const {data,error} = await client.functions.invoke<{covers:Download[]}>('qr-covers',
      { body:{ ids:missing }, signal:AbortSignal.timeout(18000) })
    if (error || !Array.isArray(data?.covers)) throw new CoverError('No se pudieron cargar las portadas. Vuelve a intentarlo.')
    for (const entry of data.covers) {
      if (!missing.includes(entry.id)) continue
      try {
        const bytes = Uint8Array.from(atob(entry.jpeg_base64),c=>c.charCodeAt(0))
        const blob = await cleanJpeg(new Blob([bytes],{type:'image/jpeg'}))
        const file = new File([blob],'portada.jpg',{type:blob.type})
        files.set(entry.id,file)
        await cacheAsset(owner,fileKey(entry.id),file).catch(()=>{})
      } catch { /* Una miniatura dañada no debe impedir cargar el resto de la página. */ }
    }
  }
  return files
}

export async function afterlivePhotos(owner:string, usage:Stats[], count:number, options?:BatchJob['express']):Promise<AssetContext['photos']> {
  const index = await coverIndex(owner)
  const {coverId, coverIds, onlyFavorites} = options ?? {}
  const ids = coverId ? [coverId] : coverIds
  if (ids) {
    if (!ids.length || ids.length > Math.min(20,count) || new Set(ids).size !== ids.length)
      throw new CoverError('Revisa la cantidad de portadas distintas para este lote.')
    // Otra pestaña puede haber enviado una portada a la papelera.
    const available = new Map(index.filter(row=>row.state==='selected' || row.state==='available').map(row=>[row.id,row]))
    if (ids.some(id=>!available.has(id)))
      throw new CoverError(coverId ? 'La portada individual ya no está disponible. Elige otra.'
        : 'Una portada ya no está disponible. Pulsa «Agregar portada» para reemplazarla.')
    const picked: AssetContext['photos'] = []
    for (let i=0; i<ids.length; i+=4) {
      const group = ids.slice(i,i+4)
      const files = await coverFiles(owner,group)
      for (const id of group) {
        const row = available.get(id)!
        const file = files.get(id)
        if (!file) throw new CoverError('No se pudo cargar la portada #'+row.position+'. Revisa tu conexión o elige otra.')
        picked.push({file,asset_id:fileKey(id),categoria:'afterlive',name:'Portada #'+row.position})
      }
    }
    return picked
  }
  const rows = eligible(index).filter(row=>!onlyFavorites || row.favorite)
  if (onlyFavorites && !rows.length) throw new CoverError('Elige al menos una favorita o vuelve a tus portadas elegidas.')
  if (!rows.length) throw new CoverError(navigator.onLine
    ? 'No hay portadas disponibles. Abre «Elegir portadas» y pulsa «Actualizar» o restaura alguna desde la papelera.'
    : 'Conéctate una vez para cargar las portadas de afterlive. Mientras tanto, puedes generar con «Usar mis fotos» en Original.')
  const stats = new Map(usage.map(item=>[item.asset_id,item]))
  const local = navigator.onLine ? null : new Set(await cachedAssetKeys(owner,'afterlive-'))
  const queue = rows.filter(row=>!local || local.has(fileKey(row.id)))
    .map(row=>({row, stat:stats.get(fileKey(row.id)), tie:Math.random()}))
    .sort((a,b)=>(a.stat?.veces_usado??0)-(b.stat?.veces_usado??0) ||
      (a.stat?.ultima_fecha??'').localeCompare(b.stat?.ultima_fecha??'') || a.tie-b.tie)
  const photos:AssetContext['photos'] = []
  let failures = 0
  for (let index=0; index<queue.length && photos.length<count && failures<3;) {
    const batch = queue.slice(index,index+Math.min(4,count-photos.length))
    index+=batch.length
    const files = await coverFiles(owner,batch.map(item=>item.row.id))
    if (navigator.onLine) failures = files.size ? 0 : failures+1
    for (const {row} of batch) {
      const file = files.get(row.id)
      if (file) photos.push({file, asset_id:fileKey(row.id), categoria:'afterlive', name:'Portada #' + row.position})
    }
  }
  if (!photos.length) throw new CoverError('No se pudieron abrir las portadas de afterlive. Revisa la conexión y vuelve a intentarlo.')
  return photos
}
