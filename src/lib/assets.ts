import type { Asset, AssetContext, BatchJob, HistoryRow } from '../types/batch'
import { cacheAsset, cached, localHistory } from './batch-store'
import { clientFor, check } from './cloud'
import { fileId, mergeHistory, usageFrom, type Stats } from './history'
import { cleanJpeg } from './clean'
import { afterlivePhotos } from './covers'
import { designContext } from './designer-store'

export const categories: Record<string,string> = {
  paisajes: 'Paisajes naturales', texturas: 'Texturas', urbano: 'Noches urbanas',
  cielos: 'Cielos y atardeceres', comida: 'Comida y bebida', plantas: 'Flores y plantas',
}
const knownFiles = new WeakMap<File, Asset>()
const bucket = 'backgrounds'

async function cacheOrFetch<T>(owner: string, key: string, load: () => Promise<T>, fallback?: T): Promise<T> {
  if (navigator.onLine) {
    try {
      const value = await load()
      await cacheAsset(owner, key, value).catch(() => {})
      return value
    } catch (error) {
      const status = (error as {status?:number}).status
      if (status && status >= 400 && status < 500) throw error
    }
  }
  const data = await cached<T>(owner, key) ?? fallback
  if (data === undefined) throw new Error('Este fondo todavía no está disponible en el dispositivo.')
  return data
}

async function pages<T>(read: (from:number, to:number) => PromiseLike<{data:T[] | null; error:unknown; status:number}>) {
  const list: T[] = []
  for (let from = 0; ; from += 500) {
    const result = await read(from, from + 499)
    check(result.error, result.status)
    if (!result.data?.length) return list
    list.push(...result.data)
    if (result.data.length < 500) return list
  }
}

export async function savedBackgrounds(owner: string): Promise<Asset[]> {
  return cacheOrFetch(owner, 'catalog', async () => {
    const client = await clientFor(owner)
    return pages((from,to) => client.from('backgrounds').select('asset_id,name,categoria')
      .eq('owner_id',owner).order('asset_id').range(from,to))
  }, [])
}

export async function saveBackground(owner: string, file: File, categoria: string) {
  if (!Object.hasOwn(categories, categoria)) throw new Error('Elige una categoría.')
  if (!navigator.onLine) throw new Error('Conéctate para guardar este fondo en tu biblioteca privada.')
  const client = await clientFor(owner)
  const asset_id = knownFiles.get(file)?.asset_id ?? await fileId(file)
  const image = await createImageBitmap(file)
  let blob: Blob
  try {
    const scale = Math.min(1, 1920 / Math.max(image.width, image.height))
    const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No se pudo preparar el fondo.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
    // Safari puede leer WebP sin disponer de un codificador WebP para Canvas.
    blob = await canvas.convertToBlob({type:'image/jpeg',quality:.92})
    if (blob.type !== 'image/jpeg') throw new Error('Este navegador no puede guardar fondos en JPEG.')
    blob = await cleanJpeg(blob)
  } finally { image.close() }
  const asset = { asset_id, name:file.name, categoria }
  const stored = await client.storage.from(bucket).upload(owner + '/' + asset_id + '.jpg', blob,
    { upsert:true, contentType:'image/jpeg' })
  check(stored.error)
  const saved = await client.from('backgrounds').upsert({owner_id:owner, ...asset},{onConflict:'owner_id,asset_id'})
  check(saved.error, saved.status)
  knownFiles.set(file,asset)
  const catalog = await cached<Asset[]>(owner,'catalog') ?? []
  await Promise.all([cacheAsset(owner,'catalog',[asset,...catalog.filter(a=>a.asset_id!==asset_id)]),
    cacheAsset(owner,asset_id,blob)])
}

async function privateFile(owner: string, asset: Asset) {
  const blob = await cached<Blob>(owner,asset.asset_id) ?? await cacheOrFetch(owner,asset.asset_id,async () => {
    const client = await clientFor(owner)
    const {data,error} = await client.storage.from(bucket).download(owner+'/'+asset.asset_id+'.jpg')
    check(error)
    if (!data) throw new Error('El fondo no está disponible.')
    return data
  })
  const file = new File([blob],asset.name,{type:blob.type})
  knownFiles.set(file,asset)
  return file
}

export async function savedFile(owner: string, id: string) {
  const asset = (await savedBackgrounds(owner)).find(a=>a.asset_id===id)
  if (!asset) throw new Error('No se encontró el fondo.')
  return privateFile(owner,asset)
}

export async function getUsage(owner: string): Promise<Stats[]> {
  return cacheOrFetch(owner,'usage',async () => {
    const client = await clientFor(owner)
    const rows = await pages((from,to)=>client.from('asset_usage')
      .select('asset_id,categoria,name,veces_usado,ultima_fecha')
      .eq('owner_id',owner).order('asset_id').range(from,to))
    return rows.map(row => ({ ...row, consecutive:0 }))
  }, [])
}

export async function prepareAssets(job: BatchJob): Promise<AssetContext> {
  const owner = job.ownerId
  const collection = job.express?.collection
  const [remote, local, catalog] = await Promise.all([
    cacheOrFetch<HistoryRow[]>(owner,'remoteHistory',async () => {
      const client = await clientFor(owner)
      return pages((from,to) => client.from('asset_history')
        .select('id,asset_id,categoria,created_at,batch_id,params_key,filename')
        .eq('owner_id',owner).order('created_at').order('id').range(from,to))
    }, []),
    localHistory(owner), collection === 'afterlive' || collection === 'landscape' ? [] : savedBackgrounds(owner),
  ])
  const history = mergeHistory(remote,local)
  const usage = usageFrom(history)
  const manual = await Promise.all(job.backgrounds.map(async file => {
    const asset_id = knownFiles.get(file)?.asset_id ?? await fileId(file)
    return catalog.find(a=>a.asset_id===asset_id) ?? {asset_id,name:file.name,categoria:'manual'}
  }))
  const photos: AssetContext['photos'] = []
  if (collection === 'afterlive') {
    photos.push(...await afterlivePhotos(owner,usage,job.count,job.express?.coverId,job.express?.onlyFavorites))
  } else if (job.express && collection !== 'landscape') {
    // Limitar descargas y memoria en móviles. Rotar primero los fondos menos recientes.
    const dates = new Map(usage.map(u=>[u.asset_id,Date.parse(u.ultima_fecha)]))
    const eligible = catalog.sort((a,b)=>(dates.get(a.asset_id)??0)-(dates.get(b.asset_id)??0)).slice(0,36)
    for (let i=0; i<eligible.length; i+=4) {
      const loaded = await Promise.allSettled(eligible.slice(i,i+4).map(async asset =>
        ({ ...asset, file:await privateFile(owner,asset) })))
      for (const item of loaded) if (item.status==='fulfilled') photos.push(item.value)
    }
  }
  const design = job.design ? await designContext(owner,job.design.url,job.express?.maxConsecutive) : undefined
  return {photos,manual,history,designContext:design}
}
