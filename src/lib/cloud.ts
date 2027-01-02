import type { Generation, LocalVariant } from '../types/batch'
import { expireSession, getSession } from './auth'
import { supabase } from './supabase'
import { finishLocal, localPng, localVariant, renamePending, reservation } from './batch-store'
import { MIN_DISTANCE, nearest } from './variants'
import { cleanJpeg, cleanPng } from './clean'

export type CloudRow = Generation & { owner_id: string; storage_path: string }
export type LibraryFilter = { date: string; level: string }

export async function clientFor(ownerId: string) {
  const session = await getSession()
  if (!supabase || !session || session.user.id !== ownerId) {
    throw new Error('La sesión del propietario ya no está disponible.')
  }
  return supabase
}

export function check(error: unknown, status?: number) {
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
    ...(item.qr_style && {qr_style:item.qr_style, qr_link:item.qr_link, qr_colors:item.qr_colors, qr_readability:item.qr_readability}),
    asset_id:item.asset_id, categoria:item.categoria, params_key:item.params_key, batch_id:item.batch_id,
    min_hamming_distance, storage_path, width, height, seed }
}

// La inserción con dos restricciones UNIQUE es también la comprobación atómica.
// Una respuesta perdida puede dejar una reserva legítima para el mismo UUID.
async function reserve(client: Awaited<ReturnType<typeof clientFor>>, item:LocalVariant, signal:AbortSignal) {
  for (let i=0; i<8; i++) {
    const row = { ...reservation(item), owner_id:item.owner_id }
    const attempt = await client.from('asset_history').insert(row).abortSignal(signal)
    if (!attempt.error) return
    if (attempt.error.code !== '23505') check(attempt.error,attempt.status)
    const existing = await client.from('asset_history').select('id,filename,asset_id,params_key,registered')
      .eq('owner_id',item.owner_id).eq('id',item.id).abortSignal(signal)
    check(existing.error,existing.status)
    const match = existing.data?.[0]
    if (match && match.filename === item.filename && match.params_key === row.params_key &&
        match.asset_id === row.asset_id) return match.registered
    if (match || !attempt.error.message.includes('filename')) check(attempt.error,409)
    const filename = crypto.randomUUID().slice(0,5) + '-' + Date.now() + '-' + item.seed + '.png'
    await renamePending(item,filename)
    item.filename = filename
  }
  throw new Error('No se pudo reservar un nombre único.')
}

async function upload(ownerId: string, id: string, signal: AbortSignal) {
  const item = await localVariant(ownerId, id)
  if (!item?.pending_upload) return item?.storage_path ?? null
  if (item.owner_id !== ownerId) throw new Error('Propietario incorrecto.')
  const client = await clientFor(ownerId)
  if (await reserve(client,item,signal)) {
    // Se perdió la confirmación. Nunca recrear archivos ya borrados desde otro dispositivo.
    const previous = await client.from('generations').select('storage_path')
      .eq('owner_id',ownerId).eq('id',item.id).abortSignal(signal)
    check(previous.error,previous.status)
    const path = previous.data?.[0]?.storage_path ?? null
    await finishLocal(ownerId,id,path)
    return path
  }
  const row = generation(item)
  const storage = client.storage.from('images')
  const png = await localPng(ownerId, id)
  // IDs y rutas estables incluso si se pierde la respuesta después del commit.
  const files: [string, Blob][] = [[row.storage_path, png], [miniature(row.storage_path), await cleanJpeg(item.thumbnail)]]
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

// El primer PNG se sube antes de que exista otro hash. Al cerrar el lote solo
// se completan sus dos campos de diversidad, sin volver a enviar los archivos.
export function completeFirst(ownerId: string, first: LocalVariant, items: LocalVariant[], signal: AbortSignal) {
  return exclusive(ownerId, async () => {
    const others = items.filter(v => v.batchId === first.batchId && v.id !== first.id)
    const bits = nearest(BigInt('0x' + first.hash), others.map(v => BigInt('0x' + v.hash)))
    if (bits === null || !first.storage_path) throw new Error('Faltan variantes para calcular la distancia.')
    const distance = { min_hamming_distance: bits, low_diversity: bits < MIN_DISTANCE }
    const client = await clientFor(ownerId)
    const { data, error, status } = await client.from('generations').update(distance)
      .eq('owner_id', ownerId).eq('id', first.id).eq('storage_path', first.storage_path)
      .select('id').abortSignal(signal)
    check(error, status)
    if (!data?.length) throw new Error('No se encontró la primera variante del lote en la nube.')
    await finishLocal(ownerId, first.id, first.storage_path, distance)
    return distance
  })
}

export async function listPage(ownerId: string, filter: LibraryFilter, after?: CloudRow): Promise<CloudRow[]> {
  const client = await clientFor(ownerId)
  let query = client.from('generations').select('*').eq('owner_id', ownerId)
    .not('storage_path', 'is', null).order('created_at', { ascending: false })
    .order('id', { ascending: false }).limit(20)
  // Los niveles de V2 no existen en la base de datos: se reconocen por el principio de su receta.
  if (filter.level.startsWith('v2.')) query = query.like('params_key', filter.level + '%')
  else if (filter.level) query = query.eq('level', filter.level as Generation['level'])
    .or('params_key.is.null,params_key.not.like.v2.*')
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
  // Los PNG históricos también se depuran antes de habilitar compartir o descargar.
  return thumbnail ? data : cleanPng(data)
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
