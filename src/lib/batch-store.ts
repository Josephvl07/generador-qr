import type { LocalVariant } from '../types/batch'

// Separar miniaturas y originales evita cargar decenas de PNG al abrir la galería.
export function openLibrary(ownerId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('generador-qr-' + ownerId, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('variants', { keyPath: 'id' })
      request.result.createObjectStore('png')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export function saveVariant(db: IDBDatabase, item: LocalVariant, png: Blob): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['variants', 'png'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('No se pudo guardar el PNG.'))
    tx.objectStore('variants').add(item)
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

export async function localPng(ownerId: string, id: string) {
  const png = await read<Blob | undefined>(ownerId, 'png', s => s.get(id))
  if (!png) throw new Error('No se encontró el PNG en este dispositivo.')
  return png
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
