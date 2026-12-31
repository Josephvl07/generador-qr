import type { Blend, Level, Height } from '../lib/variants'

export type Collection = 'afterlive' | 'landscape' | 'mixed'
export type Asset = { asset_id: string; categoria: string; name: string }
export type HistoryRow = {
  id: string; filename: string; created_at: string
  asset_id: string | null; categoria: string | null; params_key: string | null; batch_id: string | null
}
export type AssetContext = {
  photos: (Asset & { file: File })[]
  manual: Asset[]
  history: HistoryRow[]
}

export type Generation = {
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
  reference?: File
  seed: number
  express?: { maxConsecutive: number; poolSize: number; collection?: Collection }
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
