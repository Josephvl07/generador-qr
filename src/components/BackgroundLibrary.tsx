import { useEffect, useState } from 'react'
import { BookmarkPlus, Check, ChevronDown, FolderOpen, Plus, Zap } from 'lucide-react'
import { categories, saveBackground, savedBackgrounds, savedFile } from '../lib/assets'
import { pack } from '../lib/catalog'

const samples = [
  'paisajes-costa-turquesa', 'texturas-papeles-de-color', 'urbano-noria-azul',
  'cielos-horizonte-rosa', 'comida-cafe-con-leche', 'plantas-flores-de-primavera',
].flatMap(id => pack.filter(photo => photo.asset_id === 'pack-' + id))

export function categoryName(category: string) {
  if (category === 'procedural') return 'Fondos generados'
  if (category === 'manual') return 'Sin clasificar'
  return categories[category] ?? category
}

export function ExpressToggle({ active, disabled, toggle }: {
  active: boolean; disabled: boolean; toggle: () => void
}) {
  return (
    <button type="button" className="express-toggle" role="switch" aria-label="Modo Express"
      aria-checked={active} disabled={disabled} onClick={toggle} aria-describedby="express-info">
      <span className="express-copy">
        <span className="express-title"><Zap size={18} aria-hidden="true" />Modo Express</span>
        <span id="express-info">{active
          ? `${pack.length} fotos, tus fondos guardados y diseños generados.`
          : 'Importa solo tu QR y deja que la app elija los fondos.'}</span>
      </span>
      <span className="express-switch" aria-hidden="true" />
      {active && samples.length > 0 && <span className="express-samples" aria-hidden="true">
        {samples.map(photo => <img key={photo.asset_id} src={photo.url} alt="" decoding="async" />)}
        <span />
      </span>}
    </button>
  )
}

type AssetList = Awaited<ReturnType<typeof savedBackgrounds>>

export function MyBackgrounds({ ownerId, disabled, load, setBusy, revision }: {
  ownerId: string
  disabled: boolean
  load: (file: File, category: string) => Promise<void>
  setBusy: (busy: boolean) => void
  revision: number
}) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<AssetList>()
  const [assetId, setAssetId] = useState('')
  const [error, setError] = useState('')
  const current = list?.find(item => item.asset_id === assetId)

  useEffect(() => {
    if (!open) return
    let closed = false
    setList(undefined)
    setError('')
    savedBackgrounds(ownerId).then(items => {
      if (closed) return
      setList(items)
      setAssetId(items[0]?.asset_id ?? '')
    }).catch(() => {
      if (!closed) setError('No se pudieron consultar tus fondos. Cierra y vuelve a abrir Mis fondos.')
    })
    return () => { closed = true }
  }, [ownerId, open, revision])

  async function add() {
    if (!current || disabled) return
    setBusy(true)
    setError('')
    try {
      await load(await savedFile(ownerId, current.asset_id), current.categoria)
      setOpen(false)
    } catch {
      setError('No se pudo abrir el fondo guardado. Revisa tu conexión y vuelve a intentarlo.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="saved-picker">
    <button className="asset-link" type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      disabled={disabled}>
      <FolderOpen size={17} aria-hidden="true" />Mis fondos<ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <>
      {list?.length ? <div className="asset-actions">
        <select value={assetId} aria-label="Fondo guardado" onChange={e => setAssetId(e.target.value)} disabled={disabled}>
          {list.map(item => <option key={item.asset_id} value={item.asset_id}>
            {categoryName(item.categoria)} · {item.name}
          </option>)}
        </select>
        <button type="button" className="asset-button" onClick={add} disabled={disabled || !current}>
          <Plus size={16} aria-hidden="true" />Usar fondo
        </button>
      </div> : !error && <p className="source-hint" role="status">{list
        ? 'Aquí aparecerán las fotos que añadas a tu biblioteca.' : 'Buscando fondos…'}</p>}
      {error && <p role="alert" className="import-error">{error}</p>}
    </>}
  </div>
}

export function SaveBackground({ ownerId, file, savedCategory, disabled, onSaved }: {
  ownerId: string
  file: File
  savedCategory?: string
  disabled: boolean
  onSaved: (category: string) => void
}) {
  const [category, setCategory] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (saving || !category || disabled) return
    setSaving(true)
    setError('')
    try {
      await saveBackground(ownerId, file, category)
      onSaved(category)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el fondo. Revisa tu conexión.')
    } finally { setSaving(false) }
  }
  return <div className="save-background">
    <span className="asset-filename truncate" title={file.name}>{file.name}</span>
    {savedCategory ? <p className="saved-success" role="status">
      <Check size={17} aria-hidden="true" />Guardado en {categoryName(savedCategory)}
    </p> : <div className="asset-actions">
      <select aria-label="Categoría del fondo" disabled={disabled || saving} value={category}
        onChange={event => setCategory(event.target.value)}>
        <option value="" disabled>Elegir categoría</option>
        {Object.entries(categories).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
      </select>
      <button type="button" className="asset-button" disabled={disabled || !category || saving} onClick={save}>
        <BookmarkPlus size={16} aria-hidden="true" />{saving ? 'Guardando…' : 'Añadir a biblioteca'}
      </button>
    </div>}
    {error && <p className="import-error" role="alert">{error}</p>}
  </div>
}
