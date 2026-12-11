// Herramienta de integración manual. Vite solo compila index.html para producción.
import { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { LocalVariant } from '../src/types/batch'
import { useAccess } from '../src/lib/auth'
import { useUploads } from '../src/lib/useUploads'
import { supabase } from '../src/lib/supabase'
import { localPng, localVariant, localVariants } from '../src/lib/batch-store'
import { nearest } from '../src/lib/variants'
import { cloudImage, deleteImage, listPage } from '../src/lib/cloud'
import { downloadPng, pngFile } from '../src/lib/download'
import { useBlobUrl } from '../src/components/Preview'

const originalFetch = window.fetch.bind(window)
let failedPath = '', attempts = 0
// Interrumpir exclusivamente el tercer PNG de esta prueba antes de que llegue a la red.
window.fetch = (request, init) => {
  const url = new URL(request instanceof Request ? request.url : String(request), location.href)
  if (failedPath && url.pathname === '/storage/v1/object/images/' + failedPath && init?.method === 'POST') {
    attempts++
    return Promise.reject(new TypeError('Simulación de desconexión'))
  }
  return originalFetch(request, init)
}
const marker = 'qr-test-real-v1'
const resume = new URLSearchParams(location.hash.slice(1)).get('revisar')
const name = (batch:string) => 'Prueba QR ' + batch.slice(0,8) + '.webp'
const pathFor = (v:LocalVariant) => [v.owner_id, v.created_at.slice(0,7), v.filename].join('/')
const thumb = (path:string) => path.replace(/([^/]+)\.png$/, 'miniaturas/$1.jpg')
const check = (ok:unknown, message:string) => { if (!ok) throw new Error(message) }
async function read<T>(request:PromiseLike<{ data:T; error:unknown }>) {
  const result = await request
  if (result.error) throw new Error('La API rechazó la petición. Comprueba la conexión y los permisos.')
  return result.data!
}
async function generateThree(ownerId:string, batchId:string): Promise<LocalVariant[]> {
  const background = new File([await (await fetch('/tests/fixtures/costa.webp')).blob()], name(batchId))
  const qr = new File([await (await fetch('/tests/fixtures/qr.png')).blob()], 'qr.png')
  const worker = new Worker(new URL('./three.worker.ts', import.meta.url), {type:'module'})
  try {
    return await new Promise((resolve,reject) => {
      const variants:LocalVariant[] = []
      worker.onerror = () => reject(Error('Falló el Worker'))
      worker.onmessage = ({data}) => {
        if (data.type === 'progress') variants.push(data.item)
        if (data.type === 'error') reject(Error(data.message))
        if (data.type === 'done') resolve(variants)
      }
      worker.postMessage({ backgrounds:[background], qr, seed:8675309, ownerId, batchId })
    })
  } finally { worker.terminate() }
}
async function exists(path:string) {
  const split = path.lastIndexOf('/')
  const filename = path.slice(split+1)
  const files = await read(supabase!.storage.from('images').list(path.slice(0,split), {search:filename}))
  return files.some(f => f.name === filename)
}
async function digest(blob:Blob) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())))
    .map(b => b.toString(16).padStart(2,'0')).join('')
}
function Tile({v}:{v:LocalVariant}) {
  const src = useBlobUrl(v.thumbnail)
  return <img src={src} alt={'Prueba ' + v.index}/>
}
function Test({owner}:{owner:string}) {
  const [items,setItems] = useState<LocalVariant[]>([])
  const [stage,setStage] = useState('inicio')
  const [log,setLog] = useState<string[]>([])
  const [error,setError] = useState('')
  const current = useRef(false)
  const uploads = useUploads(owner,items,setItems)
  const record = (text:string) => setLog(prev=>[...prev,text])
  const fail = (e:unknown) => setError(e instanceof Error ? e.message : 'Fallo de la verificación')
  const getRows = (ids:string[]) => read(supabase!.from('generations').select('*').eq('owner_id',owner).in('id',ids))
  useEffect(() => {
    const saved = sessionStorage.getItem(marker)
    if (!saved && resume && /^[a-f0-9]{8}$/.test(resume)) {
      setStage('revisión')
      localVariants(owner).then(all=>{
        const previous = all.filter(v=>v.batchId.startsWith(resume) && v.owner_id===owner &&
          v.background_name===name(v.batchId) && v.storage_path && v.level==='Medio')
          .sort((a,b)=>b.index-a.index)
        check(previous.length===3 && previous.every((v,i)=>v.index===3-i && v.batchId===previous[0].batchId),
          'Falta el lote de prueba solicitado.')
        record('Revisión de las mismas tres variantes de prueba.')
        setItems(previous)
        setStage('reintento')
      }).catch(fail)
      return
    }
    if (!saved) return
    const {ids,batch,lines} = JSON.parse(saved)
    setStage('reintento')
    Promise.all(ids.map((id:string)=>localVariant(owner,id))).then(variants=>{
      check(variants.length===3 && variants.every(v=>v?.batchId===batch && v?.background_name===name(batch)),
        'Los archivos de prueba de esta pestaña ya no están disponibles.')
      setLog([...lines,'Recarga verificada. IndexedDB conservó las tres variantes.'])
      setItems(variants)
    }).catch(fail)
  },[owner])
  async function start() {
    setStage('generando')
    const variants = await generateThree(owner,crypto.randomUUID())
    check(variants.length===3,'El lote no devolvió tres variantes.')
    record('Worker · 3 PNG de nivel Medio, 1080 × 1080.')
    failedPath = pathFor(variants[2])
    setItems([...variants].reverse())
    setStage('subiendo')
  }
  async function checkFailure() {
    const third=items[0]
    const v=await localVariant(owner,third.id)
    check(attempts===3 && v?.pending_upload && !await exists(failedPath) && !(await getRows([third.id])).length,
      'No se pudo confirmar el fallo simulado y su estado pendiente. Intentos ' + attempts)
    const lines=[...log,'Fallo simulado · 3 intentos del tercer PNG, pending_upload=true, sin fila ni objeto.']
    sessionStorage.setItem(marker,JSON.stringify({batch:third.batchId,ids:items.map(v=>v.id),lines}))
    location.reload()
  }
  async function verify() {
    const ids=items.map(v=>v.id)
    const rows=await getRows(ids)
    check(rows.length===3,'Se esperaban tres filas en generations.')
    const page=await listPage(owner,{date:'',level:'Medio'})
    for (const v of items) {
      const row=rows.find(r=>r.id===v.id)
      const path=pathFor(v)
      check(row && page.some(r=>r.id===v.id) && row.storage_path===path &&
        Date.parse(row.created_at)===Date.parse(v.created_at) && row.owner_id===owner &&
        row.background_name===name(v.batchId) && row.level==='Medio' && row.width===1080 && row.height===1080 &&
        row.seed===v.seed && row.scan_ok===v.scan_ok && row.low_diversity===v.low_diversity &&
        row.min_hamming_distance===v.min_hamming_distance && row.min_hamming_distance!==null,
        'No coinciden los campos de la variante ' + v.index)
      check(await exists(path) && await exists(thumb(path)),'Falta un archivo en Storage.')
      const local=await localVariant(owner,v.id)
      check(local?.pending_upload===false && local.storage_path===path,'El indicador pendiente sigue activo.')
      const others = items.filter(other => v.index===1 ? other.index>1 : other.index<v.index)
      check(v.min_hamming_distance===nearest(BigInt('0x'+v.hash), others.map(other=>BigInt('0x'+other.hash))),
        'La distancia no coincide con los hashes del lote.')
      record('Variante ' + v.index + ' · ' + path.slice(owner.length+1) + ' · Hamming ' + v.min_hamming_distance + ' · lectura ' + (v.scan_ok?'sí':'no'))
    }
    record('Listadas 3 filas con sus campos, 3 originales y 3 miniaturas. pending_upload=false.')
    const one=page.find(row=>row.id===items[2].id)!
    const blob=await cloudImage(one)
    const hash=await digest(blob)
    check(hash===await digest(await localPng(owner,one.id)),'El PNG descargado difiere del local.')
    if (!resume) downloadPng(pngFile(one,blob))
    record('Descarga de la primera · SHA-256 idéntico ' + hash)
    sessionStorage.removeItem(marker)
    setStage('verificado')
  }
  async function removeSecond() {
    setStage('borrando')
    const second=items[1]
    const row=(await getRows([second.id]))[0]
    const path=pathFor(second)
    check(second.index===2 && row?.storage_path===path && row.background_name===name(second.batchId),
      'Borrado cancelado. No coincide el registro de prueba.')
    await deleteImage({...row,storage_path:path})
    const after=await getRows(items.map(v=>v.id))
    check(after.length===2 && !after.some(r=>r.id===second.id) && !await exists(path) && !await exists(thumb(path))
      && !await localVariant(owner,second.id),'No se pudo confirmar la eliminación completa.')
    record('Borrada la segunda variante. Ausente en Postgres, Storage (PNG y JPEG) e IndexedDB. Quedan dos.')
    setItems(prev=>prev.filter(v=>v.id!==second.id))
    setStage('terminado')
  }
  useEffect(()=>{
    if (current.current || uploads.busy || items.length!==3) return
    if (stage==='subiendo' && uploads.pending===1 && attempts===3) {
      current.current=true
      checkFailure().catch(fail)
    } else if (stage==='reintento' && !uploads.pending) {
      current.current=true
      verify().catch(fail)
    }
  },[stage,items,uploads.busy,uploads.pending])
  return <>
    <p>Se usarán únicamente la costa y el QR sintéticos. Se guardarán tres imágenes privadas. Se comprobará el tercer envío tras una recarga y se descargará el primer PNG.</p>
    {stage==='inicio' && <button onClick={()=>start().catch(fail)}>Generar tres variantes de prueba</button>}
    <section>{items.map(v=><Tile key={v.id} v={v}/>)}</section>
    <ol>{log.map(line=><li key={line}>{line}</li>)}</ol>
    {error ? <p role="alert">{error}</p> : <p role="status"><strong>{stage} · {uploads.pending} pendientes</strong></p>}
    {stage==='verificado' && <button onClick={()=>removeSecond().catch(fail)}>Borrar solo la segunda variante de prueba</button>}
    {!uploads.busy && uploads.pending>0 && <button onClick={uploads.retry}>Reintentar pendientes</button>}
  </>
}
function Screen() {
  const access=useAccess()
  return <><h1>Prueba de biblioteca privada</h1>
    {access.status==='owner' && !access.setup ? <Test owner={access.ownerId}/> :
      <p>{access.status==='checking'?'Validando acceso…':'Inicia sesión en el generador y vuelve a esta página.'}</p>}
    <p><a href="/#biblioteca">Abrir biblioteca</a></p></>
}
if (import.meta.env.DEV && ['127.0.0.1','localhost'].includes(location.hostname)) {
  createRoot(document.getElementById('root')!).render(<Screen/>)
}
