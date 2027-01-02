import type { Asset, Generation, HistoryRow, StyleColors, StyleStat } from './batch'
export type CoverState = 'available' | 'selected' | 'trash' | 'removed'
type GenerationRow = Generation & { owner_id: string }
type Owned<T> = T & { owner_id: string }
type AssetTable<T> = { Row: Owned<T>; Insert: Owned<T>; Update: Partial<Owned<T>>; Relationships: [] }

export type Database = {
  public: {
    Tables: {
      qr_imports: {
        Row: Owned<{digest: string; name: string; created_at: string}>
        Insert: Owned<{digest: string; name: string; created_at?: string}>
        Update: {name: string}
        Relationships: []
      }
      qr_covers: {
        Row: { id: string; owner_id: string; position: number; state: CoverState; favorite:boolean }
        Insert: { id: string }
        Update: { state?: CoverState; favorite?:boolean }
        Relationships: []
      }
      qr_styles: {
        Row: Owned<StyleStat & {id:string;params_color:StyleColors}>
        Insert: never
        Update: never
        Relationships: []
      }
      asset_history: AssetTable<HistoryRow & { registered?: boolean }>
      backgrounds: AssetTable<Asset>
      asset_usage: AssetTable<Asset & { veces_usado: number; ultima_fecha: string }>
      generations: {
        Row: GenerationRow & {qr_legacy?: boolean}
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
