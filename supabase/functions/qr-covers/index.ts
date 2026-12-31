import { serveCovers } from './proxy.ts'

Deno.serve((request: Request) => serveCovers(request,
  Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!))
