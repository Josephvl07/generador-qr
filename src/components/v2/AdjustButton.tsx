import { useState } from 'react'
import { LoaderCircle, SlidersHorizontal } from 'lucide-react'
import type { Generation } from '../../types/batch'
import { unpack } from '../../lib/v2/key'

type Item = Pick<Generation, 'id' | 'created_at' | 'asset_id' | 'params_key'>
export type Adjust = (item: Item, png: Blob) => Promise<void>

/** Abre en V2 una imagen guardada para mover su código o cambiar su aspecto. La original se conserva. */
export function AdjustButton({ item, png, adjust, disabled, close }: {
  item: Item; png?: Blob; adjust: Adjust; disabled?: boolean; close: () => void
}) {
  const [working, setWorking] = useState(false), [error, setError] = useState('')
  if (!unpack(item.params_key)) return null
  async function open() {
    setWorking(true)
    setError('')
    try {
      await adjust(item, png!)
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo abrir la imagen en V2.')
      setWorking(false)
    }
  }
  return <>
    <button type="button" className="asset-button v2-adjust" disabled={!png || working || disabled} onClick={() => void open()}>
      {working ? <LoaderCircle className="motion-safe:animate-spin" size={17} aria-hidden="true" /> : <SlidersHorizontal size={17} aria-hidden="true" />}Ajustar en V2
    </button>
    {error && <p className="import-error" role="alert">{error}</p>}
  </>
}
