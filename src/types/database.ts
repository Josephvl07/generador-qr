import type { Asset, Generation, HistoryRow } from './batch'
type GenerationRow = Generation & { owner_id: string }
type Owned<T> = T & { owner_id: string }
type AssetTable<T> = { Row: Owned<T>; Insert: Owned<T>; Update: Partial<Owned<T>>; Relationships: [] }

export type Database = {
  public: {
    Tables: {
      asset_history: AssetTable<HistoryRow & { registered?: boolean }>
      backgrounds: AssetTable<Asset>
      asset_usage: AssetTable<Asset & { veces_usado: number; ultima_fecha: string }>
      generations: {
        Row: GenerationRow
        Insert: Omit<GenerationRow, 'id' | 'created_at'> & Partial<Pick<Generation, 'id' | 'created_at'>>
        Update: Partial<GenerationRow>
        Relationships: []
      }
      qr_owner: {
        Row: { singleton: boolean; user_id: string }
        Insert: { singleton?: boolean; user_id: string }
        Update: { user_id?: string }
        Relationships: []
      }
    }
    Views: Record<never, never>
    Functions: {
      qr_publication_queue: {
        Args: {
          p_action: 'status' | 'plan' | 'reserve' | 'consume'
          p_zone: string
          p_count?: number
          p_variant?: string
          p_label?: string
          p_session?: string
          p_expected?: string[]
        }
        Returns: unknown
      }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
