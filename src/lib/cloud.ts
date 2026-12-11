import type { Generation, LocalVariant } from '../types/batch'
import { expireSession, getSession } from './auth'
import { supabase } from './supabase'
import { finishLocal, localPng, localVariant } from './batch-store'

export type CloudRow = Generation & { owner_id: string; storage_path: string }
export type LibraryFilter = { date: string; level: string }

async function clientFor(ownerId: string) {
  const session = await getSession()
  if (!supabase || !session || session.user.id !== ownerId) {
    throw new Error('La sesión del propietario ya no está disponible.')
  }
  return supabase
}

function check(error: unknown, status?: number) {
  if (!error) return
  const failure = error as { status?: number; statusCode?: string }
  const code = status ?? failure.status ?? Number(failure.statusCode)
  if (code === 401) expireSession()
  throw Object.assign(new Error('No se pudo completar la operación en Supabase.'), { status: code, cause: error })
}

function miniature(path: string) {
  return path.replace(/([^/]+)\.png$/, 'miniaturas/$1.jpg')
}

function generation(item: LocalVariant): CloudRow {
  const { owner_id, id, created_at, background_name, level, scan_ok, low_diversity,
    min_hamming_distance, width, height, seed } = item
  const storage_path = [owner_id, created_at.slice(0, 7), item.filename].join('/')
  return { id, owner_id, created_at, background_name, level, scan_ok, low_diversity,
    min_hamming_distance, storage_path, width, height, seed }
}

async function upload(ownerId: string, id: string, signal: AbortSignal) {
  const item = await localVariant(ownerId, id)
  if (!item?.pending_upload) return item?.storage_path ?? null
  if (item.owner_id !== ownerId) throw new Error('Propietario incorrecto.')
  const row = generation(item)
  const client = await clientFor(ownerId)
  const storage = client.storage.from('images')
  const png = await localPng(ownerId, id)
  // IDs y rutas estables incluso si se pierde la respuesta después del commit.
  const files: [string, Blob][] = [[row.storage_path, png], [miniature(row.storage_path), item.thumbnail]]
  for (const [path, body] of files) {
    signal.throwIfAborted()
    const { error } = await storage.upload(path, body, { upsert: true, contentType: body.type })
    check(error)
  }
  signal.throwIfAborted()
  const { error, status } = await client.from('generations').upsert(row, { onConflict: 'id' }).abortSignal(signal)
  check(error, status)
  await finishLocal(ownerId, id, row.storage_path)
  return row.storage_path
}

function exclusive<T>(ownerId: string, task: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('qr-sync-' + ownerId, task) : task()
}

export function syncVariant(ownerId: string, id: string, signal: AbortSignal) {
  return exclusive(ownerId, async () => {
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted()
      try {
        return await upload(ownerId, id, signal)
      } catch (error) {
        const code = (error as {status?: number}).status
        if (attempt >= 3 || signal.aborted || !navigator.onLine ||
            (code && code < 500 && code !== 408 && code !== 429)) throw error
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    }
  })
}

export async function listPage(ownerId: string, filter: LibraryFilter, after?: CloudRow): Promise<CloudRow[]> {
  const client = await clientFor(ownerId)
  let query = client.from('generations').select('*').eq('owner_id', ownerId)
    .not('storage_path', 'is', null).order('created_at', { ascending: false })
    .order('id', { ascending: false }).limit(20)
  if (filter.level) query = query.eq('level', filter.level as Generation['level'])
  if (filter.date) {
    const start = new Date(filter.date + 'T00:00:00')
    const end = new Date(start)
    end.setDate(start.getDate() + 1)
    query = query.gte('created_at', start.toISOString()).lt('created_at', end.toISOString())
  }
  if (after) {
    const { created_at: date, id } = after
    query = query.or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${id})`)
  }
  const { data, error, status } = await query
  check(error, status)
  return (data ?? []).filter((row): row is CloudRow => !!row.storage_path)
}

export async function cloudImage(row: CloudRow, thumbnail = false): Promise<Blob> {
  const client = await clientFor(row.owner_id)
  const path = thumbnail ? miniature(row.storage_path) : row.storage_path
  const { data, error } = await client.storage.from('images').download(path)
  check(error)
  if (!data) throw new Error('Falta la imagen en Storage.')
  return data
}

export function deleteImage(row: CloudRow): Promise<void> {
  return exclusive(row.owner_id, async () => {
    const client = await clientFor(row.owner_id)
    const path = row.storage_path
    const storage = client.storage.from('images')
    const removed = await storage.remove([path, miniature(path)])
    check(removed.error)
    // Mantener la fila hasta que Storage confirme el borrado. Repetir es seguro.
    const result = await client.from('generations').delete()
      .eq('id', row.id).eq('owner_id', row.owner_id).select('id')
    check(result.error, result.status)
    await finishLocal(row.owner_id, row.id, null)
  })
}
