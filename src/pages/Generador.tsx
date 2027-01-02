import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { Check, Clapperboard, CloudCheck, CloudOff, ImagePlus, Images, LoaderCircle, LogOut, ScanQrCode, Settings, ShieldCheck, X } from 'lucide-react'
import Biblioteca from './Biblioteca'
import Portadas from './Portadas'
import Designer from './Designer'
import V2, { type Look } from './V2'
import { Blend, Palette, Plus, QrCode, Square, Star } from 'lucide-react'
import { CoverCount } from '../components/CoverCount'
import { CoverPicker } from '../components/CoverPicker'
import { StylePreferencesPanel } from '../components/StylePanels'
import { SavedQrPicker, useQrLibrary } from '../components/SavedQrPicker'
import { coverFiles, coverIndex, syncCovers, eligible, type Cover } from '../lib/covers'
import { Ajustes, useExpressSettings } from './Ajustes'
import { AutomaticGenerator, AUTOMATIC_COUNT } from '../components/AutomaticGenerator'
import { LEVELS, type Height, type Level } from '../lib/variants'
import { MyBackgrounds, SaveBackground } from '../components/BackgroundLibrary'
import { ImportZone } from '../components/ImportZone'
import { Preview, useBlobUrl, type Output } from '../components/Preview'
import { signOut } from '../lib/auth'
import { compose, exportPng, importImage, loadImage } from '../lib/canvas'
import { prepareQr, verifyScan } from '../lib/qr'
import { BatchControls } from '../components/BatchControls'
import { BatchGallery } from '../components/BatchGallery'
import { useBatch } from '../lib/useBatch'
import type { BatchSettings, DesignerJob } from '../types/batch'
import { cleanQr } from '../lib/recover-qr'
import { STORED_LEVEL, unpack } from '../lib/v2/key'
import type { Opened } from '../components/v2/useComposer'
import type { Adjust } from '../components/v2/AdjustButton'
import './generador.css'
import './lotes.css'
import './express.css'
import './automatic.css'
import './versions.css'

type Background = { file: File; image: HTMLImageElement; id: string; savedCategory?: string }
type CoverChoice = { mode: 'all' | 'favorites' }
  | { mode: 'one'; cover: Pick<Cover,'id'|'position'> }
  | { mode: 'custom'; ids: string[] }
type Qr = { file: File; canvas?: HTMLCanvasElement }

function Thumbnail({ item, active, disabled, select, remove }: {
  item: Background
  active: boolean
  disabled: boolean
  select: () => void
  remove: () => void
}) {
  const url = useBlobUrl(item.file)
  return (
    <div className="thumbnail">
      <button type="button" className="choose-bg" onClick={select} disabled={disabled}
        aria-label={`Usar ${item.file.name}`} aria-pressed={active} title={item.file.name}>
        <img alt="" src={url} />
        {active && <Check size={15} strokeWidth={3} aria-hidden="true" />}
      </button>
      <button type="button" className="remove-bg" disabled={disabled} onClick={remove}
        aria-label={`Quitar ${item.file.name}`}><X size={14} aria-hidden="true" /></button>
    </div>
  )
}

export default function Generador({ email, ownerId, themeToggle }: {
  email: string; ownerId: string; themeToggle: ReactElement
}) {
  const batch = useBatch(ownerId)
  const qrLibrary = useQrLibrary(ownerId)
  const { uploads } = batch
  const [route, setRoute] = useState(location.hash)
  const library = route === '#biblioteca'
  const preferences = route === '#ajustes'
  const gallery = route === '#portadas'
  const designer = route === '#disenador'
  const v2 = route === '#v2'
  const [designerLoaded,setDesignerLoaded] = useState(designer)
  const [v2Loaded,setV2Loaded] = useState(v2)
  // Pestaña a la que se vuelve desde la galería de portadas y pestaña que lanzó el último lote.
  const [back,setBack] = useState('#generador')
  const [started,setStarted] = useState<'original' | 'disenador' | 'v2'>()
  const [opened,setOpened] = useState<Opened>()
  const [choice,setChoice] = useState<CoverChoice>({mode:'all'})
  const [picking,setPicking] = useState(false)
  const individual = choice.mode==='one' ? choice.cover : undefined
  const onlyFavorites = choice.mode==='favorites'
  const custom = choice.mode==='custom' ? choice.ids : undefined
  const [covers,setCovers] = useState<Cover[]>([])
  const [sample,setSample] = useState<File>()
  const favorites = covers.filter(row=>row.state==='selected' && row.favorite)
  const requested = individual ? [individual.id] : custom
  const candidates = requested ? covers.filter(row=>requested.includes(row.id) && (row.state==='selected' || row.state==='available'))
    : onlyFavorites ? favorites : eligible(covers)
  const sampleId = !gallery && !library && !preferences ? candidates[0]?.id : undefined
  useEffect(()=>{
    let closed = false
    setSample(undefined)
    if (sampleId) void coverFiles(ownerId,[sampleId]).then(files=>{
      if (!closed) setSample(files.get(sampleId))
    }).catch(()=>{})
    return ()=>{ closed=true }
  },[ownerId,sampleId])
  const sampleUrl = useBlobUrl(sample)
  const [reading,setReading] = useState(true)
  const [coverError,setCoverError] = useState<string>()
  const refresh = useCallback(async () => {
    setReading(true)
    try {
      setCovers(await coverIndex(ownerId))
      setCoverError(undefined)
    } catch {
      setCoverError('No se pudo cargar el catálogo de portadas. Revisa tu conexión.')
    } finally { setReading(false) }
  },[ownerId])
  // Releer el catálogo también al entrar y salir de la galería, por si cambió en otro dispositivo.
  useEffect(() => {
    let closed = false
    async function load() {
      await refresh()
      if (closed) return
      const changed = await syncCovers(ownerId).catch(()=>false)
      if (!closed && changed) await refresh()
    }
    void load()
    window.addEventListener('online',load)
    return () => { closed = true; window.removeEventListener('online',load) }
  },[gallery,ownerId,refresh])
  const expressSettings = useExpressSettings(ownerId)
  const [mode, setMode] = useState<'auto' | 'manual' | 'single'>('auto')
  const automatic = mode === 'auto'
  const single = mode === 'single'
  const [autoHeight, setAutoHeight] = useState<Height>(1080)
  const levelKey = 'generador-qr:camuflaje:' + ownerId
  const [autoLevel, setAutoLevel] = useState<Level>(() => {
    try {
      const value = localStorage.getItem(levelKey)
      if (value && Object.hasOwn(LEVELS, value)) return value as Level
    } catch { /* El navegador puede impedir guardar preferencias. */ }
    return 'Medio'
  })
  function chooseLevel(level: Level) {
    setAutoLevel(level)
    try { localStorage.setItem(levelKey, level) } catch { /* Mantenerlo en esta pestaña. */ }
  }
  const [revision, setRevision] = useState(0)
  const [savedRevision, setSavedRevision] = useState(0)
  useEffect(() => {
    const navigate = () => {
      setPicking(false)
      if (location.hash==='#disenador') setDesignerLoaded(true)
      if (location.hash==='#v2') setV2Loaded(true)
      if (location.hash==='#portadas') setBack(route==='#disenador' || route==='#v2' ? route : '#generador')
      setRoute(location.hash)
      if (location.hash !== '#resultados') window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [route])
  useEffect(() => {
    const timer = setTimeout(() => setRevision(uploads.revision), 850)
    return () => clearTimeout(timer)
  }, [uploads.revision])
  const [settings, setSettings] = useState<BatchSettings>({ level: 'Medio', height: 1080, count: 15 })
  const [reference, setReference] = useState<File>()
  const [loadingRef, setLoadingRef] = useState(false)
  const referenceUrl = useBlobUrl(reference)
  const [backgrounds, setBackgrounds] = useState<Background[]>([])
  const [selected, setSelected] = useState<Background>()
  const [qr, setQr] = useState<Qr>()
  const [output, setOutput] = useState<Output>()
  const [loadingBg, setLoadingBg] = useState(false)
  const [loadingQr, setLoadingQr] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<string>()
  const qrUrl = useBlobUrl(qr?.file)
  const locked = generating || batch.running
  const busy = locked || loadingBg || loadingQr || loadingRef
  const manualReady = backgrounds.length >= 2 && !!qr && !!selected
  const express = {...expressSettings.values,coverId:individual?.id,coverIds:custom,onlyFavorites}
  function startAutomatic(file: File, design?:DesignerJob) {
    if (!batch.ready || batch.running) return
    setStarted(designer ? 'disenador' : 'original')
    batch.start({ level: autoLevel, height: autoHeight, count: AUTOMATIC_COUNT,
      qr: file, design, reference:designer ? undefined : reference, backgrounds: [], express })
  }
  function startV2({height,...look}:Look) {
    if (!qr || busy || !batch.ready) return
    setStarted('v2')
    batch.start({ level: STORED_LEVEL[look.level], height, count: AUTOMATIC_COUNT, qr: qr.file, v2: look, backgrounds: [], express })
  }

  /** Vuelve a abrir en V2 una imagen guardada, con su portada, su QR y su receta. */
  const adjust:Adjust = async (item,png) => {
    if (busy) throw new Error('Espera a que termine el lote.')
    const recipe = unpack(item.params_key)
    const cover = covers.find(row=>'afterlive-'+row.id===item.asset_id && (row.state==='selected' || row.state==='available'))
    if (!recipe || !cover) throw new Error('La portada de esta imagen ya no está disponible. Si está en la papelera, restáurala.')
    const file = await cleanQr(png,item)
    if (!file) throw new Error('No se pudo leer el QR de esta imagen.')
    setQr({file})
    setStarted(undefined)
    setChoice({mode:'one',cover:{id:cover.id,position:cover.position}})
    setOpened({photo:'afterlive-'+cover.id,recipe})
    location.hash = '#v2'
    window.scrollTo(0,0)
  }

  function chooseIndividual(row:Cover) {
    if (busy) return
    setChoice({mode:'one',cover:{id:row.id,position:row.position}})
    setMode('auto')
    location.hash = back
  }

  const coverOptions = <div className="cover-modes" role="group" aria-label="Portadas para el lote">
    <button type="button" aria-pressed={choice.mode==='all'} disabled={busy}
      onClick={()=>setChoice({mode:'all'})}>
      <Images size={16}/>{covers.some(row=>row.state==='selected')?'Elegidas':'Todas'}
    </button>
    {(favorites.length>0 || onlyFavorites) && <button type="button" aria-pressed={onlyFavorites} disabled={busy}
      onClick={()=>setChoice({mode:'favorites'})}><Star size={16}/>Solo favoritas</button>}
    <button type="button" aria-pressed={!!individual} disabled={busy} onClick={()=>{location.hash='#portadas'}}>
      <Square size={15}/>{individual ? 'Cambiar portada' : 'Portada individual'}
    </button>
    <button type="button" className="add-cover" aria-haspopup="dialog" aria-pressed={!!custom} disabled={busy}
      onClick={()=>{setPicking(true); void refresh()}}>
      <Plus size={17} aria-hidden="true"/>Agregar portada
    </button>
    {custom && <p className="custom-covers" role="status">{candidates.length===custom.length
      ? '20 imágenes con '+candidates.map(row=>'#'+row.position).join(', ')
      : 'Falta una portada. Pulsa «Agregar portada» para reemplazarla.'}</p>}
  </div>

  async function exit() {
    setLeaving(true)
    setError(await signOut())
    setLeaving(false)
  }

  function clearOutput() {
    setOutput(undefined)
    setError(undefined)
  }

  async function addBackgrounds(files: File[], savedCategory?: string) {
    setLoadingBg(true)
    try {
      const additions: Background[] = []
      for (const file of files) {
        const image = savedCategory ? await loadImage(file) : await importImage(file, 'background')
        additions.push({ file, image, id: crypto.randomUUID(), savedCategory })
      }
      setBackgrounds([...backgrounds, ...additions])
      if (!selected) setSelected(additions[0])
      clearOutput()
    } finally {
      setLoadingBg(false)
    }
  }

  async function addQr([file]: File[], saved=false) {
    setLoadingQr(true)
    try {
      const image = await importImage(file, 'qr')
      if (!saved) await qrLibrary.save(file)
      setQr({ file, canvas: single && !v2 ? prepareQr(image) : undefined })
      clearOutput()
      if (automatic && !saved && !v2) startAutomatic(file)
      else setStarted(undefined)
    } finally {
      setLoadingQr(false)
    }
  }

  async function addReference([file]: File[]) {
    setLoadingRef(true)
    try {
      await loadImage(file)
      setReference(file)
    } finally { setLoadingRef(false) }
  }

  function removeBackground(item: Background) {
    const next = backgrounds.filter(bg => bg !== item)
    setBackgrounds(next)
    if (selected === item) setSelected(next[0])
    clearOutput()
  }

  async function generate() {
    if (!manualReady || busy) return
    setGenerating(true)
    clearOutput()
    try {
      const canvas = compose(selected.image, qr.canvas ?? prepareQr(await importImage(qr.file, 'qr')))
      const scan = verifyScan(canvas)
      const png = await exportPng(canvas)
      setOutput({ png, scan, name: `prueba-qr-${Date.now()}.png` })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo generar la imagen.')
    } finally {
      setGenerating(false)
    }
  }

  function removeQr() {
    setQr(undefined)
    setStarted(undefined)
    clearOutput()
  }
  const savedQr = <SavedQrPicker library={qrLibrary} disabled={busy || !batch.ready} choose={file=>addQr([file],true)}/>
  const coverCount = <CoverCount count={candidates.length} reading={reading} individual={individual?.position} favorites={onlyFavorites}
    selected={!!custom || covers.some(row=>row.state==='selected')} />

  const referencePicker = (
    <section className="reference">
      <div className="section-heading">
        <h2>Referencia visual</h2>
        {reference ? <button type="button" className="remove-qr" disabled={busy}
          onClick={() => setReference(undefined)}><X size={15} /> Quitar referencia</button>
          : <span className="source-hint">Opcional</span>}
      </div>
      <ImportZone kind="reference" remaining={1} busy={loadingRef} disabled={locked} onImport={addReference}>
        {reference && <>
          <img className="qr-thumb" src={referenceUrl} alt="Referencia de color y encuadre" />
          <div className="min-w-0"><p className="truncate">{reference.name}</p><strong>Cambiar referencia</strong></div>
        </>}
      </ImportZone>
    </section>
  )

  return (
    <div className="studio">
      <header className="studio-header">
        <div className="studio-inner flex items-center justify-between gap-4">
          <div className="brand flex items-center gap-2.5">
            <img src="/marca.svg" alt="" width="31" height="31" />
            <span>Generador QR</span>
          </div>
          <div className="studio-tools">
            {themeToggle}
            <div className="account flex min-w-0 items-center">
              <span className="truncate">{email}</span>
              <button type="button" disabled={leaving} onClick={exit} aria-label="Cerrar sesión">
                <LogOut size={17} aria-hidden="true" /> <span>Cerrar sesión</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="studio-inner studio-bar">
        <nav aria-label="Principal">
          <a href="#generador" onClick={() => { if (!busy) setMode('auto') }} aria-current={!library && !preferences && !gallery ? 'page' : undefined}><ScanQrCode size={17} />Generador</a>
          <a href="#portadas" aria-current={gallery ? 'page' : undefined}><Clapperboard size={17} />afterlive</a>
          <a href="#biblioteca" aria-current={library ? 'page' : undefined}><Images size={17} />Biblioteca</a>
          <a href="#ajustes" aria-current={preferences ? 'page' : undefined}><Settings size={17} />Ajustes</a>
        </nav>
        <div className="sync-status" role="status">
          {!uploads.online ? <CloudOff size={16} /> : uploads.busy
            ? <LoaderCircle size={16} className="animate-spin" /> : uploads.pending ? <CloudOff size={16} /> : <CloudCheck size={16} />}
          {!uploads.online ? 'Sin conexión' : uploads.busy ? 'Subiendo' : uploads.pending ? 'Subida pausada' : 'Nube privada'}
          {uploads.pending > 0 && <span>· {uploads.pending} {uploads.pending === 1 ? 'pendiente' : 'pendientes'}</span>}
          {uploads.online && !uploads.busy && uploads.pending > 0 &&
            <button type="button" onClick={uploads.retry}>Reintentar subida</button>}
        </div>
      </div>
      {library && <Biblioteca ownerId={ownerId} revision={revision} onDeleted={batch.remove} adjust={adjust} />}
      {preferences && <Ajustes {...expressSettings}><StylePreferencesPanel owner={ownerId}/></Ajustes>}
      {gallery && <Portadas ownerId={ownerId} covers={covers} loading={reading} error={coverError} refresh={refresh} busy={busy}
        onChooseCover={chooseIndividual} back={back}
        onUseCovers={busy || automatic ? undefined : () => setMode('auto')} />}
      <main className="studio-inner" hidden={library || preferences || gallery}>
        <div role="group" aria-label="Versión del generador" className="version-tabs">
          <a href="#generador" aria-current={!designer && !v2?'page':undefined} onClick={()=>{if (!busy) setMode('auto')}}>
            <QrCode size={18}/>Original</a>
          <a href="#v2" aria-current={v2?'page':undefined}><Blend size={18}/>V2</a>
          <a href="#disenador" aria-current={designer?'page':undefined}><Palette size={18}/>Diseñador QR</a>
        </div>
        {designerLoaded && <div hidden={!designer}>
          <Designer ownerId={ownerId} library={qrLibrary} busy={busy || !batch.ready} start={startAutomatic}>
            <div className="design-output">
              <h2>Composición del lote</h2>
              <div className="design-selectors">
                <label>Camuflaje<select disabled={busy} value={autoLevel} onChange={e=>chooseLevel(e.target.value as Level)}>
                  {Object.keys(LEVELS).map(level=><option key={level}>{level}</option>)}
                </select></label>
                <label>Formato<select disabled={busy} value={autoHeight} onChange={e=>setAutoHeight(Number(e.target.value) as Height)}>
                  <option value="1080">Cuadrado · 1080 × 1080</option>
                  <option value="1920">Vertical · 1080 × 1920</option>
                </select></label>
              </div>
              {coverOptions}
              <p>{individual?'Portada #'+individual.position:candidates.length+' portadas'} · <a href="#portadas">Elegir portadas</a></p>
              {batch.running && <div className="auto-progress" role="status">
                {batch.progress.current ? 'Creando imagen '+batch.progress.current+' de '+batch.progress.total : 'Preparando el lote…'}
                <progress value={batch.progress.current} max={batch.progress.total} aria-label="Progreso de generación" />
              </div>}
              {started==='disenador' && !batch.running && !batch.error && <p role="status">20 imágenes listas en tu Biblioteca.</p>}
              {batch.error && <p role="alert" className="import-error">{batch.error}</p>}
            </div>
          </Designer>
        </div>}
        {v2Loaded && <div hidden={!v2}>
          <V2 ownerId={ownerId} active={v2} covers={candidates} loadingCovers={reading} coverCount={coverCount} coverOptions={coverOptions}
            savedQr={savedQr} qr={qr?.file} loadingQr={loadingQr} busy={busy} addQr={addQr} removeQr={removeQr}
            batch={batch} started={started==='v2'} generate={startV2} opened={opened} />
        </div>}
        <div hidden={designer || v2}>
        {automatic ? <>
          <AutomaticGenerator level={autoLevel} choose={chooseLevel} height={autoHeight} resize={setAutoHeight}
            savedQr={savedQr} coverOptions={coverOptions} coverCount={coverCount} preview={sampleUrl}
            qr={qr?.file} loading={loadingQr} busy={busy} addQr={addQr} batch={batch} started={started==='original'}
            removeQr={removeQr}
            repeat={() => { if (qr && !busy) startAutomatic(qr.file) }}
            manual={() => setMode('manual')} single={() => setMode('single')} hasReference={!!reference}>
            {referencePicker}
          </AutomaticGenerator>
          {error && <p role="alert" className="import-error">{error}</p>}
        </> : <>
          <div className="studio-heading mode-heading">
            <div>
              <h1>{single ? 'Composición de prueba' : 'Generación por lotes'}</h1>
              <p>{single ? 'Elige un fondo para combinarlo con tu QR y comprobar su lectura.'
                : 'Elige entre 2 y 5 fotos y decide cuántas imágenes quieres de cada una.'}</p>
            </div>
            <div role="group" aria-label="Modo de generación" className="mode-switch">
              <button type="button" disabled={busy} onClick={() => setMode('auto')}>Automático</button>
              <button type="button" disabled={busy} aria-pressed={!single} onClick={() => setMode('manual')}>Lote</button>
              <button type="button" disabled={busy} aria-pressed={single} onClick={() => setMode('single')}>Prueba individual</button>
            </div>
          </div>

          <div className="workbench">
            <div className="sources">
              <section aria-labelledby="background-heading">
                <div className="section-heading">
                  <h2 id="background-heading">Imágenes de fondo</h2>
                  <span className="file-count">{backgrounds.length} de 5</span>
                </div>
                <ImportZone kind="background" remaining={5 - backgrounds.length} busy={loadingBg}
                  disabled={locked} onImport={addBackgrounds} />
                {!single && backgrounds.length < 5 && <MyBackgrounds ownerId={ownerId} disabled={busy} revision={savedRevision}
                  load={async (file, category) => addBackgrounds([file], category)}
                  setBusy={setLoadingBg} />}
                {backgrounds.length > 0 && (
                  <>
                    <div className="thumbs">
                      {backgrounds.map(item => (
                        <Thumbnail key={item.id} item={item} active={selected === item} disabled={locked || loadingBg}
                          select={() => { if (selected !== item) { setSelected(item); clearOutput() } }}
                          remove={() => removeBackground(item)} />
                      ))}
                    </div>
                    {!single && selected && <SaveBackground key={selected.id} file={selected.file} ownerId={ownerId}
                      savedCategory={selected.savedCategory} disabled={busy} onSaved={category => {
                        const updated = { ...selected, savedCategory: category }
                        setSavedRevision(previous => previous + 1)
                        setBackgrounds(items => items.map(item => item.id === updated.id ? updated : item))
                        setSelected(item => item?.id === updated.id ? updated : item)
                      }} />}
                    <p className="source-hint">
                      {backgrounds.length === 1 ? 'Agrega un fondo más para continuar.' : single
                        ? 'Selecciona la foto que quieres probar.' : 'Se usarán todos los fondos del lote.'}
                    </p>
                  </>
                )}
              </section>

              <section aria-labelledby="qr-heading">
                <div className="section-heading">
                  <h2 id="qr-heading">Código QR</h2>
                  {qr && <button type="button" className="remove-qr" disabled={loadingQr || locked}
                    onClick={() => { setQr(undefined); clearOutput() }}><X size={15} aria-hidden="true" /> Quitar QR</button>}
                </div>
                <ImportZone kind="qr" remaining={1} busy={loadingQr} disabled={locked} onImport={addQr}>
                  {qr && (
                    <>
                      <img className="qr-thumb" alt="QR importado" src={qrUrl} />
                      <div className="min-w-0"><p className="truncate">{qr.file.name}</p><strong>Cambiar archivo</strong></div>
                    </>
                  )}
                </ImportZone>
                <SavedQrPicker library={qrLibrary} disabled={busy} choose={file=>addQr([file],true)}/>
              </section>

              {!single && referencePicker}
              {single && <button type="button" className="primary-button" disabled={busy || !manualReady} onClick={generate}>
                {generating ? <LoaderCircle className="motion-safe:animate-spin" size={20} aria-hidden="true" />
                  : <ImagePlus size={20} aria-hidden="true" />}
                {generating ? 'Generando…' : 'Generar prueba'}
              </button>}
              {error && <p role="alert" className="import-error">{error}</p>}
              <p className="privacy-note"><ShieldCheck size={16} aria-hidden="true" /> {single
                ? 'El QR se guarda en tu cuenta. La prueba se queda en este dispositivo.'
                : 'Se guardan tus QR, los resultados y los fondos que elijas.'}</p>
            </div>

            {single ? <Preview background={selected?.file} output={output} />
              : <BatchControls batch={batch} settings={settings} change={setSettings}
                  backgrounds={backgrounds.length} disabled={busy || !manualReady}
                  generate={() => {
                    if (!manualReady || !qr || busy) return
                    setStarted(undefined)
                    batch.start({ ...settings, qr: qr.file, reference, backgrounds: backgrounds.map(v => v.file) })
                  }} />}
          </div>
        </>}
        </div>
        {(!single || designer || v2) && <BatchGallery batch={batch} ownerId={ownerId} simple={automatic || designer || v2} adjust={adjust} />}
      </main>
      {picking && <CoverPicker owner={ownerId} covers={covers} previous={custom} loading={reading} error={coverError}
        cancel={()=>setPicking(false)} apply={ids=>{setChoice({mode:'custom',ids}); setPicking(false)}}/>}
    </div>
  )
}
