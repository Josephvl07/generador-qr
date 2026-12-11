import type { Generation } from './batch'
type GenerationRow = Generation & { owner_id: string }

export type Database = {
  public: {
    Tables: {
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
    Functions: Record<never, never>
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
