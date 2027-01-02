import type { Blend, Level, Height } from '../lib/variants'
import type { DesignOptions, QrStyle } from '../lib/qr-design'

export type DesignerJob = {url:string; name:string; style:QrStyle; options:DesignOptions; rotate:boolean}
export type StylePreferences = { favorites:QrStyle[]; excluded:QrStyle[] }
export type StyleStat = {
  enlace_asociado:string; estilo:QrStyle; veces_usado:number; ultima_fecha:string
  legibles:number; vivas:number; readability:'ok'|'risky'
}
export type StyleColors = Pick<DesignOptions,'foreground'|'background'|'accent'>

export type Collection = 'afterlive' | 'landscape' | 'mixed'
export type Asset = { asset_id: string; categoria: string; name: string }
export type HistoryRow = {
  id: string; filename: string; created_at: string
  asset_id: string | null; categoria: string | null; params_key: string | null; batch_id: string | null
}
export type AssetContext = {
  designContext?: { link:string; prefs:StylePreferences; usage:StyleStat[]; resting:QrStyle[] }
  photos: (Asset & { file: File })[]
  manual: Asset[]
  history: HistoryRow[]
}

export type Generation = {
  qr_link?: string | null
  qr_style?: QrStyle | null
  qr_colors?: StyleColors | null
  qr_readability?: 'ok' | 'risky' | null
  id: string
  created_at: string
  background_name: string
  level: Level
  scan_ok: boolean
  low_diversity: boolean
  min_hamming_distance: number | null
  storage_path: string | null
  width: 1080
  height: Height
  seed: number
  asset_id?: string | null
  categoria?: string | null
  params_key?: string | null
  batch_id?: string | null
}

export type BatchSettings = { level: Level; height: Height; count: number }
export type BatchJob = BatchSettings & {
  batchId: string
  ownerId: string
  backgrounds: File[]
  qr: File
  design?: DesignerJob
  reference?: File
  seed: number
  express?: {
    maxConsecutive: number; poolSize: number; collection?: Collection
    coverId?: string; coverIds?: string[]; onlyFavorites?: boolean
  }
  assets?: AssetContext
}

export type LocalVariant = Generation & {
  owner_id: string
  pending_upload: boolean
  batchId: string
  index: number
  filename: string
  thumbnail: Blob
  hash: string
  scan250: boolean
  scan200: boolean
  scanRetries: number
  diversityRetries: number
  qrSize: number
  qrAngle: number
  center: [number, number]
  blend: Blend
  opacity: number
  luminance: number
}

export type WorkerEvent =
  | { type: 'ready' }
  | { type: 'progress'; item: LocalVariant; total: number }
  | { type: 'done'; elapsed: number }
  | { type: 'error'; message: string }
