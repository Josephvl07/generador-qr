import type { HistoryRow, LocalVariant } from '../types/batch'
import { cleanPng } from './clean'

export function reservation(item:LocalVariant): HistoryRow {
  return {
    id:item.id, filename:item.filename, created_at:item.created_at,
    asset_id:item.asset_id ?? null, categoria:item.categoria ?? null,
    params_key:item.params_key ?? null, batch_id:item.batch_id ?? null,
  }
}

// Separar miniaturas y originales evita cargar decenas de PNG al abrir la galería.
export function openLibrary(ownerId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('generador-qr-' + ownerId, 2)
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) {
        request.result.createObjectStore('variants', { keyPath: 'id' })
        request.result.createObjectStore('png')
      }
      const history = request.result.createObjectStore('history', {keyPath:'id'})
      history.createIndex('filename','filename',{unique:true})
      history.createIndex('combination',['asset_id','params_key'],{unique:true})
      request.result.createObjectStore('assets')
      if (event.oldVersion === 1) {
        const cursor = request.transaction!.objectStore('variants').openCursor()
        cursor.onsuccess = () => {
          if (!cursor.result) return
          history.put(reservation(cursor.result.value))
          cursor.result.continue()
        }
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function saveVariant(db: IDBDatabase, item: LocalVariant, png: Blob): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['variants', 'png','history'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('No se pudo guardar el PNG.'))
    tx.objectStore('variants').add(item)
    tx.objectStore('history').add(reservation(item))
    tx.objectStore('png').add(png, item.id)
  })
}

async function read<T>(ownerId: string, store: string, query: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await openLibrary(ownerId)
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = query(db.transaction(store).objectStore(store))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}

export async function localVariants(ownerId: string) {
  const items = await read<LocalVariant[]>(ownerId, 'variants', s => s.getAll())
  return items.sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export function localHistory(ownerId:string) {
  return read<HistoryRow[]>(ownerId,'history',store=>store.getAll())
}

export function cached<T>(ownerId:string, key:string) {
  return read<T | undefined>(ownerId,'assets',store=>store.get(key))
}

export function cachedAssetKeys(ownerId:string, prefix:string) {
  return read<IDBValidKey[]>(ownerId,'assets',store=>store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff')))
}

export async function cacheAsset(ownerId:string, key:string, value:unknown) {
  const db = await openLibrary(ownerId)
  try {
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction('assets','readwrite')
      tx.objectStore('assets').put(value,key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function renamePending(item:LocalVariant, filename:string) {
  const db = await openLibrary(item.owner_id)
  try {
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction(['variants','history'],'readwrite')
      const next = { ...item, filename }
      tx.objectStore('history').put(reservation(next))
      tx.objectStore('variants').put(next)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export async function localPng(ownerId: string, id: string) {
  const png = await read<Blob | undefined>(ownerId, 'png', s => s.get(id))
  if (!png) throw new Error('No se encontró el PNG en este dispositivo.')
  // También protege las descargas y subidas pendientes de lotes previos.
  return cleanPng(png)
}

export function localVariant(ownerId: string, id: string) {
  return read<LocalVariant | undefined>(ownerId, 'variants', store => store.get(id))
}

// Leer y actualizar en la misma transacción para no restaurar una imagen borrada.
export async function finishLocal(ownerId: string, id: string, storagePath: string | null,
  distance?: Pick<LocalVariant, 'min_hamming_distance' | 'low_diversity'>) {
  const db = await openLibrary(ownerId)
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['variants', 'png'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('No se pudo actualizar la copia local.'))
      const variants = tx.objectStore('variants')
      if (!storagePath) {
        variants.delete(id)
        tx.objectStore('png').delete(id)
        return
      }
      const request = variants.get(id)
      request.onsuccess = () => {
        if (request.result) variants.put({ ...request.result, ...distance, storage_path: storagePath, pending_upload: false })
      }
    })
  } finally { db.close() }
}
