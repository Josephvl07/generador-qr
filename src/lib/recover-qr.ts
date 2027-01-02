import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'
import { cacheAsset, cached } from './batch-store'
import { check, clientFor } from './cloud'
import { cleanPng } from './clean'
import { storeQr } from './saved-qr'
import { readPayload } from './v2/payload'
import { flatten } from './v2/render'

type Source = {id:string; batch_id?:string|null; created_at:string; storage_path:string; scan_ok:boolean}

function scan(source:ImageBitmap|OffscreenCanvas,width:number) {
  const height = Math.round(source.height*width/source.width)
  const target = new OffscreenCanvas(width,height)
  const ctx = target.getContext('2d')!
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(source,0,0,width,height)
  const qr = jsQR(ctx.getImageData(0,0,width,height).data,width,height,{inversionAttempts:'attemptBoth'})
  return qr?.binaryData
}

async function decode(blob:Blob) {
  const image = await createImageBitmap(blob)
  try {
    // En los PNG antiguos, el reescalado puede perder módulos finos. Probar también
    // la resolución original y escalas intermedias si fallan las lecturas habituales.
    const sizes = image.width > 600 ? [250,200,600,384,512,768,image.width] : [250,200,image.width]
    for (const size of sizes) {
      const data = scan(image,size)
      if (data?.length) return data
    }
  } finally { image.close() }
}

// Solo se reconstruyen los bytes leídos, sin visitar enlaces ni registrar el contenido en texto.
async function rebuild(bytes:number[], source:Pick<Source,'id'|'created_at'>) {
  const matrix = qrcode(0,'H')
  matrix.addData(String.fromCharCode(...bytes),'Byte')
  matrix.make()
  const n = matrix.getModuleCount()
  const unit = Math.ceil(1024/(n+8))
  const canvas = new OffscreenCanvas(unit*(n+8),unit*(n+8))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#000'
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    if (matrix.isDark(y,x)) ctx.fillRect((4+x)*unit,(4+y)*unit,unit,unit)
  }
  const check = scan(canvas,512) ?? scan(canvas,canvas.width)
  if (check?.length!==bytes.length || check.some((value,i)=>bytes[i]!==value)) return
  const png = await cleanPng(await canvas.convertToBlob({type:'image/png'}))
  return new File([png],'Recuperado '+source.created_at.slice(0,10)+' · '+source.id.slice(0,5)+'.png',{type:'image/png'})
}

/** El QR de una imagen de V2, otra vez en limpio, para volver a componerla. */
export async function cleanQr(png:Blob, source:Pick<Source,'id'|'created_at'>) {
  const bytes = readPayload(flatten(await createImageBitmap(png)))
  return bytes && rebuild(Array.from(bytes),source)
}

async function legacySources(owner:string) {
  const client = await clientFor(owner)
  const groups = new Map<string,Source[]>()
  for(let from=0;;from+=250) {
    const page = await client.from('generations').select('id,batch_id,storage_path,created_at,scan_ok,qr_legacy')
      .eq('qr_legacy',true).eq('owner_id',owner).order('id').range(from,from+249)
    check(page.error,page.status)
    for(const row of page.data ?? []) {
      if (!row.qr_legacy || !row.storage_path?.startsWith(owner+'/')) continue
      const key = row.batch_id || row.id
      const items = groups.get(key) ?? []
      items.push({...row,storage_path:row.storage_path})
      groups.set(key,items)
    }
    if ((page.data?.length ?? 0)<250) break
  }
  return groups
}

export async function recoverPrevious(owner:string,signal:AbortSignal,progress:(info:string)=>void) {
  const completed = 'qr:legacy:complete'
  if (!navigator.onLine || await cached(owner,completed)) return
  signal.throwIfAborted()
  const groups = await legacySources(owner)
  let count = 0, missed = 0
  for (const [group,items] of groups) {
    signal.throwIfAborted()
    count++
    const key = 'qr:recovered:'+group
    if (await cached(owner,key)) continue
    progress('Buscando QR anteriores · '+count+' de '+groups.size)
    // Un lote usaba un solo destino, aunque rotara de estilo.
    items.sort((a,b)=>Number(b.scan_ok)-Number(a.scan_ok))
    let found = false
    for (const row of items) {
      const small = row.storage_path.replace(/([^/]+)\.png$/,'miniaturas/$1.jpg')
      for (const path of [small,row.storage_path]) {
        signal.throwIfAborted()
        if (!navigator.onLine) throw new Error()
        const client = await clientFor(owner)
        const {data,error} = await client.storage.from('images').download(path)
        if (error || !data) continue
        const raw = await decode(data).catch(()=>undefined)
        if (!raw) continue
        const file = await rebuild(raw,row).catch(()=>undefined)
        if (!file) continue
        signal.throwIfAborted()
        await storeQr(owner,file)
        await cacheAsset(owner,key,true)
        found = true
        break
      }
      if (found) break
    }
    if (!found) missed++
  }
  if (!missed) await cacheAsset(owner,completed,true)
  progress(missed ? 'No se pudo leer el QR en '+missed+' de '+groups.size+' grupos antiguos. Puedes volver a importar sus PNG.' : '')
}
