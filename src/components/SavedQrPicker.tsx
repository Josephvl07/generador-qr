import { useEffect, useRef, useState } from 'react'
import { ChevronRight, FolderHeart, Pencil, QrCode, Search, X } from 'lucide-react'
import { localQrList, qrFile, qrList, renameQr, retryQrUploads, storeQr, type SavedQr } from '../lib/saved-qr'
import { recoverPrevious } from '../lib/recover-qr'
import { useBlobUrl } from './Preview'
import './saved-qr.css'

export function useQrLibrary(owner:string) {
  const [rows,setRows] = useState<SavedQr[]>([])
  const [issue,setIssue] = useState('')
  const [progress,setProgress] = useState('')
  const launch = useRef<()=>void>(()=>{})
  const pending = rows.filter(r=>r.pending).length

  useEffect(()=>{
    let live=true
    const reload = ()=>void localQrList(owner).then(list=>{if(live) setRows(list)}).catch(()=>{})
    const retry = ()=>void retryQrUploads(owner).catch(()=>{})
    reload()
    retry()
    window.addEventListener('online',retry)
    window.addEventListener('qr:imports',reload)
    return ()=>{
      live=false
      window.removeEventListener('online',retry)
      window.removeEventListener('qr:imports',reload)
    }
  },[owner])

  useEffect(()=>{
    const stop = new AbortController()
    let running = false
    function recover() {
      if (running || !navigator.onLine || stop.signal.aborted) return
      running = true
      void recoverPrevious(owner,stop.signal,setProgress).catch(()=>{
        if (!stop.signal.aborted) setProgress('La recuperación continuará al volver a abrir Mis QR con conexión.')
      }).finally(()=>{running=false})
    }
    launch.current = recover
    const timer = window.setTimeout(recover,3000)
    window.addEventListener('online',recover)
    return ()=>{ clearTimeout(timer); stop.abort(); window.removeEventListener('online',recover) }
  },[owner])

  async function save(file:File) {
    try { await storeQr(owner,file); setIssue('') }
    catch { setIssue('No se pudo guardar este QR. Conserva tu archivo y revisa el espacio libre.') }
  }

  async function load() {
    launch.current()
    if (navigator.onLine) void retryQrUploads(owner).catch(()=>{})
    try { setRows(await qrList(owner)); setIssue('') }
    catch { setIssue('Solo se muestran los QR disponibles en este dispositivo.') }
  }
  return {rows,save,load,progress,issue,pending}
}
export type QrLibrary = ReturnType<typeof useQrLibrary>

function Thumbnail({row}:{row:SavedQr}) {
  const [file,setFile] = useState<File>()
  const src = useBlobUrl(file)
  useEffect(()=>{
    let live=true
    void qrFile(row).then(blob=>{if (live) setFile(blob)}).catch(()=>{})
    return ()=>{live=false}
  },[row.digest,row.owner_id])
  return <span className="my-qr-image">{src ? <img src={src} alt=""/> : <QrCode size={28}/>}</span>
}

type Props = {library:QrLibrary; disabled:boolean; choose:(file:File)=>Promise<void>}
export function SavedQrPicker({library,disabled,choose}:Props) {
  const [open,setOpen] = useState(false)
  const [loading,setLoading] = useState(false)
  const [search,setSearch] = useState('')
  const [size,setSize] = useState(16)
  const [problem,setProblem] = useState('')
  const [renaming,setRenaming] = useState('')
  const [name,setName] = useState('')
  const [working,setWorking] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const {rows,issue,pending,progress} = library
  const matches = rows.filter(row=>row.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  function show() {
    setSearch(''); setRenaming(''); setProblem(''); setSize(16)
    setLoading(true); setOpen(true)
    dialog.current?.showModal()
    void library.load().finally(()=>setLoading(false))
  }
  async function apply(row:SavedQr,rename=false) {
    setWorking(true)
    setProblem('')
    try {
      if (rename) {
        await renameQr(row,name)
        setRenaming('')
      } else {
        await choose(await qrFile(row))
        dialog.current?.close()
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'No se pudo abrir el QR.')
    } finally {setWorking(false)}
  }
  return <div className="my-qr">
    <button type="button" className="my-qr-trigger" aria-label="Mis QR" disabled={disabled} onClick={show}>
      <FolderHeart size={19} aria-hidden="true"/>Mis QR
      <span>{pending ? 'Por sincronizar · '+pending : 'Elegir uno guardado'}</span><ChevronRight size={17}/>
    </button>
    {issue && <p className="my-qr-note">{issue}</p>}
    <dialog className="my-qr-dialog" ref={dialog} aria-label="Mis QR" onClose={()=>setOpen(false)}>
      {open && <>
        <div className="my-qr-title">
          <h2>Mis QR</h2>
          <button type="button" aria-label="Cerrar Mis QR" onClick={()=>dialog.current?.close()}><X size={20}/></button>
        </div>
        <p className="my-qr-note">Cada PNG que importas se guarda en tu cuenta privada. Los recuperados se reconstruyen a partir de tus imágenes anteriores.</p>
        {rows.length>5 && <label className="my-qr-search">
          <Search size={17}/><input type="search" placeholder="Buscar por nombre" aria-label="Buscar QR"
            value={search} onChange={e=>{setSearch(e.target.value);setSize(16)}}/>
        </label>}
        {progress && <p role="status" className="my-qr-note">{progress}</p>}
        {issue && <p className="my-qr-note">{issue}</p>}
        {problem && <p role="alert" className="import-error">{problem}</p>}
        {!matches.length && <p className="my-qr-empty">{loading ? 'Cargando…' : search ? 'No hay coincidencias.'
          : progress ? 'Aún no hay códigos disponibles.' : 'Importa un QR en PNG para guardarlo aquí.'}</p>}
        <div className="my-qr-list">
          {matches.slice(0,size).map(row=><div key={row.digest} className="my-qr-row">
            <Thumbnail row={row}/>
            {renaming===row.digest ? <form onSubmit={e=>{e.preventDefault();void apply(row,true)}}>
              <input value={name} onChange={e=>setName(e.target.value)} aria-label="Nombre del QR" required maxLength={255}/>
              <button disabled={!name.trim() || working}>Guardar nombre</button>
              <button type="button" onClick={()=>setRenaming('')}>Cancelar</button>
            </form> : <>
              <button type="button" aria-label={'Usar '+row.name} disabled={working} onClick={()=>void apply(row)}>
                <strong>{row.name}</strong>
                <small>{row.pending?'En este dispositivo · Pendiente':new Date(row.created_at).toLocaleDateString('es')} · {row.digest.slice(0,6)}</small>
                <span>Usar QR</span>
              </button>
              <button type="button" aria-label={'Cambiar nombre de '+row.name} disabled={row.pending || working}
                onClick={()=>{setRenaming(row.digest); setName(row.name);setProblem('')}}><Pencil size={16}/></button>
            </>}
          </div>)}
        </div>
        {matches.length>size && <button type="button" className="my-qr-more" onClick={()=>setSize(n=>n+16)}>Ver más QR</button>}
      </>}
    </dialog>
  </div>
}
