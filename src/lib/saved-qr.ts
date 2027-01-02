import { cacheAsset, cached, openLibrary } from './batch-store'
import { check, clientFor } from './cloud'
import type { Database } from '../types/database'

type Row = Database['public']['Tables']['qr_imports']['Row']
export type SavedQr = Row & {pending?: boolean}
const bucket = 'qr-imports'
const prefix = 'qr:item:'
const imageKey = (digest:string) => 'qr:file:' + digest
const path = (row:Row) => row.owner_id + '/' + row.digest + '.png'
const notify = () => window.dispatchEvent(new Event('qr:imports'))
const order = (a:Row,b:Row) => Date.parse(b.created_at)-Date.parse(a.created_at) || a.digest.localeCompare(b.digest)

async function fingerprint(file:Blob) {
  const value = await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  return Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function localQrList(owner:string):Promise<SavedQr[]> {
  const db = await openLibrary(owner)
  try {
    return await new Promise((resolve,reject)=>{
      const req = db.transaction('assets').objectStore('assets').getAll(IDBKeyRange.bound(prefix,prefix+'\uffff'))
      req.onsuccess = () => resolve(req.result.sort(order))
      req.onerror = () => reject(req.error)
    })
  } finally { db.close() }
}

async function cacheRows(owner:string, rows:SavedQr[], original?:Blob) {
  if (!rows.length) return
  const db = await openLibrary(owner)
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx = db.transaction('assets','readwrite')
      const store = tx.objectStore('assets')
      if (original) store.put(original,imageKey(rows[0].digest))
      for (const row of rows) store.put(row,prefix+row.digest)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function qrList(owner:string) {
  const local = await localQrList(owner)
  if (!navigator.onLine) return local
  const client = await clientFor(owner)
  const rows = new Map(local.map(row=>[row.digest,row]))
  const remote:Row[] = []
  for (let from=0;;from+=500) {
    const response = await client.from('qr_imports').select('owner_id,digest,name,created_at')
      .eq('owner_id',owner).order('digest').range(from,from+499)
    check(response.error,response.status)
    for (const row of response.data ?? []) {
      if (row.owner_id!==owner || !/^[0-9a-f]{64}$/.test(row.digest)) continue
      rows.set(row.digest,row)
      remote.push(row)
    }
    if ((response.data?.length ?? 0)<500) break
  }
  await cacheRows(owner,remote).catch(()=>{})
  return [...rows.values()].sort(order)
}

export async function qrFile(row:Row) {
  const owner = row.owner_id
  let blob = await cached<Blob>(owner,imageKey(row.digest))
  if (!blob) {
    if (!navigator.onLine) throw new Error('Conéctate para descargar este QR por primera vez.')
    const client = await clientFor(owner)
    const {data,error} = await client.storage.from(bucket).download(path(row))
    check(error)
    if (!data || await fingerprint(data)!==row.digest) throw new Error('No se pudo comprobar el archivo guardado.')
    blob = data
    await cacheAsset(owner,imageKey(row.digest),blob).catch(()=>{})
  }
  return new File([blob],row.name,{type:'image/png'})
}

async function send(row:SavedQr, file:Blob) {
  const {owner_id,digest,name,created_at} = row
  const client = await clientFor(owner_id)
  const upload = await client.storage.from(bucket).upload(path(row),file,{contentType:'image/png',upsert:false})
  // Un intento anterior puede haber terminado la carga antes de perder la conexión.
  const err = upload.error as {statusCode?: string; error?:string; status?:number} | null
  if (err && Number(err.statusCode ?? err.status)!==409 && err.error!=='Duplicate') check(err)
  const result = await client.from('qr_imports').insert({owner_id,digest,name,created_at})
  if (result.error?.code!=='23505') check(result.error,result.status)
  await cacheRows(owner_id,[{owner_id,digest,name,created_at}]).catch(()=>{})
  notify()
}

const inFlight = new Map<string,Promise<boolean>>()
function trySend(row:SavedQr, file:Blob) {
  if (!navigator.onLine) return Promise.resolve(false)
  const key = path(row)
  const current = inFlight.get(key)
  if (current) return current
  const work = send(row,file).then(()=>true,()=>false).finally(()=>inFlight.delete(key))
  inFlight.set(key,work)
  return work
}

export async function storeQr(owner:string,file:File) {
  const digest = await fingerprint(file)
  const existing = await cached<SavedQr>(owner,prefix+digest).catch(()=>undefined)
  if (existing && !existing.pending) {
    await cacheAsset(owner,imageKey(digest),file).catch(()=>{})
    return existing
  }
  const row = existing ?? {owner_id:owner, digest, name:file.name.trim().slice(0,255)||'QR.png',
    created_at:new Date().toISOString(), pending:true}
  try {
    await cacheRows(owner,[row],file)
  } catch {
    if (!await trySend(row,file)) throw new Error('No se pudo guardar el QR. Revisa el espacio libre y la conexión.')
    return {...row,pending:false}
  }
  notify()
  void trySend(row,file)
  return row
}

export async function retryQrUploads(owner:string) {
  if (!navigator.onLine) return
  for (const row of await localQrList(owner)) {
    if (!row.pending) continue
    const file = await cached<Blob>(owner,imageKey(row.digest))
    if (file) await trySend(row,file)
  }
}

export async function renameQr(row:SavedQr,name:string) {
  const next = name.trim()
  if (!next || next.length>255) throw new Error('Escribe un nombre de 1 a 255 caracteres.')
  if (!navigator.onLine || row.pending) throw new Error('Espera a que se sincronice el QR para cambiar su nombre.')
  const client = await clientFor(row.owner_id)
  const result = await client.from('qr_imports').update({name:next})
    .eq('owner_id',row.owner_id).eq('digest',row.digest).select('digest')
  check(result.error,result.status)
  if (!result.data?.length) throw new Error('No se pudo cambiar el nombre del QR.')
  await cacheRows(row.owner_id,[{...row,name:next}])
  notify()
}
