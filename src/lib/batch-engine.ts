import type { Asset, BatchJob, LocalVariant, WorkerEvent } from '../types/batch'
import { localHistory, openLibrary, saveVariant } from './batch-store'
import { analyze, context, qrMasks, renderer } from './renderer'
import { LEVELS, mulberry32, selectVariant } from './variants'
import { pack } from './catalog'
import { chooseCandidate, procedural, scoreBackground } from './express'
import { fileId, mergeHistory, summary, usageFrom } from './history'
import { cleanJpeg, cleanPng } from './clean'

async function withBitmap<T>(file: File, use: (image: ImageBitmap) => T) {
  const bitmap = await createImageBitmap(file)
  try { return use(bitmap) } finally { bitmap.close() }
}

type Photo = Asset & { blob:Blob; preview:ImageBitmap }

async function loadPhotos(job: BatchJob) {
  const entries: (Asset & { file?: File; url?: string })[] = [...pack, ...job.assets?.photos ?? []]
  const photos: Photo[] = []
  // Conservar solo miniaturas decodificadas para puntuar el catálogo completo en móvil.
  for (let start=0; start<entries.length; start+=4) {
    const loaded = await Promise.allSettled(entries.slice(start,start+4).map(async photo => {
      let blob: Blob
      if (photo.file) blob = photo.file
      else {
        const response = await fetch(photo.url!)
        if (!response.ok) throw new Error('Fondo no disponible.')
        blob = await response.blob()
      }
      const preview = await createImageBitmap(blob, {resizeWidth:224, resizeQuality:'medium'})
      return { ...photo, blob, preview }
    }))
    for (const entry of loaded) if (entry.status === 'fulfilled') photos.push(entry.value)
  }
  return photos
}

export async function generate(job: BatchJob, emit: (event: WorkerEvent) => void) {
  const start = performance.now()
  const { backgrounds, level, height, count, batchId, express } = job
  if (!(level in LEVELS) || ![1080, 1920].includes(height) || !Number.isInteger(count) ||
      count < 1 || count > 20 || (!express && !backgrounds.length) || backgrounds.length > 5) {
    throw new Error('Revisa el nivel, el formato y la cantidad del lote.')
  }
  const total = express ? count : backgrounds.length * count
  const masks = await withBitmap(job.qr, qrMasks)
  const reference = job.reference ? await withBitmap(job.reference, analyze) : undefined
  const engine = renderer(height, level, masks, reference)
  const preview = context(320, Math.round(320 * height / 1080))
  preview.imageSmoothingQuality = 'high'
  const previous = mergeHistory(job.assets?.history ?? [],await localHistory(job.ownerId))
  const usage = usageFrom(previous)
  const filenames = new Set(previous.map(row=>row.filename))
  const combinations = new Set(previous.map(row=>row.asset_id + ':' + row.params_key))
  const hashes: bigint[] = []
  const used = new Set<number>()
  const counts = new Map<string,number>()
  const random = mulberry32(job.seed)
  const drawSeed = () => Math.floor(random()*4294967296)
  function nextSeed(assetId?:string) {
    for (;;) {
      const seed = drawSeed()
      if (used.has(seed) || (assetId && combinations.has(assetId+':'+summary(seed,level)))) continue
      used.add(seed)
      return seed
    }
  }

  const db = await openLibrary(job.ownerId)
  const photos: Photo[] = []
  async function variant(asset:Asset, image:ImageBitmap | OffscreenCanvas, seed:number, previewPhoto?:ImageBitmap) {
    const style = analyze(image)
    function retrySeed() {
      // Al cambiar la semilla también cambian el recorte y la posición del QR.
      for (let i=0; i<12; i++) {
        const candidate = nextSeed(asset.asset_id)
        if (!previewPhoto || scoreBackground(previewPhoto,level,height,candidate,reference)>0) return candidate
      }
      return seed
    }
    const choice = selectVariant(hashes, attempt =>
      engine.render(image, style, attempt ? retrySeed() : seed), engine.keep)
    const params_key = summary(choice.seed,level)
    const now = Date.now()
    const id = crypto.randomUUID()
    let filename = id.slice(0,5) + '-' + now + '-' + choice.seed + '.png'
    while (filenames.has(filename)) filename = crypto.randomUUID().slice(0,5) + filename.slice(5)
    preview.drawImage(engine.canvas, 0, 0, preview.canvas.width, preview.canvas.height)
    const [png, thumbnail] = await Promise.all([
      engine.canvas.convertToBlob({ type:'image/png' }).then(cleanPng),
      preview.canvas.convertToBlob({ type:'image/jpeg', quality:.87 }).then(cleanJpeg),
    ])
    const item: LocalVariant = {
      owner_id:job.ownerId, pending_upload:true,
      ...choice, hash:choice.hash.toString(16).padStart(16,'0'),
      id, created_at:new Date(now).toISOString(), batchId, index:hashes.length+1,
      level, width:1080, height, background_name:asset.name, storage_path:null, thumbnail, filename,
      asset_id:asset.asset_id, categoria:asset.categoria, params_key, batch_id:batchId,
    }
    await saveVariant(db,item,png)
    combinations.add(asset.asset_id+':'+params_key)
    filenames.add(filename)
    counts.set(asset.asset_id,1+(counts.get(asset.asset_id)??0))
    hashes.push(choice.hash)
    emit({ type:'progress', item, total })
  }

  try {
    if (express) {
      photos.push(...await loadPhotos(job))
      for (let i=0; i<count; i++) {
        const seed = nextSeed()
        const signature = summary(seed,level)
        const candidates = photos.map(({asset_id,categoria,name,preview}) => ({
          asset_id,categoria,name,
          score: combinations.has(asset_id+':'+signature) ? 0 : scoreBackground(preview,level,height,seed,reference),
        }))
        // Una acuarela nueva compite con las fotos en cada sorteo, también sin conexión.
        let source: OffscreenCanvas
        let proc: {asset_id:string; name:string; categoria:string; score:number}
        do {
          const pigment = drawSeed()
          source = procedural(pigment)
          proc = {asset_id:'proc-'+pigment, name:'Acuarela '+pigment.toString(36).toUpperCase(),
            categoria:'procedural', score:scoreBackground(source,level,height,seed,reference)}
        } while (proc.score <= 0 || combinations.has(proc.asset_id+':'+signature) ||
          counts.has(proc.asset_id) || usage.some(row=>row.asset_id===proc.asset_id))
        candidates.push(proc)
        const picked = chooseCandidate(candidates,usage,counts,express,random,Date.now()) ?? proc
        const photo = photos.find(p => p.asset_id===picked.asset_id)
        if (photo) {
          source.width = 0
          const image = await createImageBitmap(photo.blob)
          try { await variant(picked,image,seed,photo.preview) } finally { image.close() }
        } else {
          try { await variant(proc,source,seed) } finally { source.width = 0 }
        }
      }
    } else {
      for (const [index,file] of backgrounds.entries()) {
        const asset = job.assets?.manual[index] ?? {asset_id:await fileId(file),categoria:'manual',name:file.name}
        const bitmap = await createImageBitmap(file)
        try {
          for (let i=0; i<count; i++) await variant(asset,bitmap,nextSeed(asset.asset_id))
        } finally { bitmap.close() }
      }
    }
  } finally {
    for (const photo of photos) photo.preview.close()
    db.close()
  }
  emit({ type:'done', elapsed:performance.now()-start })
}
