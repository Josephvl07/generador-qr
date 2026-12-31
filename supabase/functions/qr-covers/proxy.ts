// Todas las peticiones externas son GET públicos, sin redirecciones, cookies ni cabeceras del usuario.
const source = 'https://afterlivehub.com/api/library/'
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
  'Cache-Control': 'private, no-store',
}
const reply = (data: unknown, status = 200) => Response.json(data, { headers, status })

async function publicGet(path: string) {
  return fetch(source + path, { method: 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000) })
}

async function cover(id: string) {
  const response = await publicGet('media/VID-' + id + '/cover/')
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg') ||
      Number(response.headers.get('content-length')) > 2_000_000) throw new Error()
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length > 2_000_000 || bytes[0] !== 255 || bytes[1] !== 216) throw new Error()
  let binary = ''
  for (let i=0; i<bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return { id, jpeg_base64: btoa(binary) }
}

export async function serveCovers(request: Request, url: string, key: string): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { headers })
  if (request.method !== 'POST') return reply({},405)
  const authorization = request.headers.get('authorization')
  if (!authorization?.startsWith('Bearer ')) return reply({},401)
  // PostgREST valida la sesión y aplica RLS en cada operación, incluido el alta de portadas.
  async function db(path: string, insert?: string[]) {
    const response = await fetch(url + '/rest/v1/' + path, {
      method: insert ? 'POST' : 'GET',
      headers: { apikey:key, authorization:authorization!, 'Content-Type':'application/json',
        Prefer:'resolution=ignore-duplicates,return=representation' },
      body: insert ? JSON.stringify(insert.map(id=>({id}))) : undefined,
      redirect: 'error', signal:AbortSignal.timeout(8000),
    })
    if (response.status === 401 || response.status === 403) throw reply({},response.status)
    if (!response.ok) throw new Error()
    return await response.json() as {id: string}[]
  }

  try {
    const body = await request.json()
    if (body?.sync === true) {
      const cursor = body.cursor ?? ''
      if (typeof cursor !== 'string' || !/^[a-zA-Z0-9_-]{0,200}$/.test(cursor)) return reply({},400)
      if (!(await db('qr_owner?select=user_id&limit=1')).length) return reply({},403)
      const params = new URLSearchParams({feed:'catalog',order:'newest'})
      if (cursor) params.set('cursor',cursor)
      const page = await publicGet('cards/?' + params)
      if (!page.ok) return reply({},502)
      const data = await page.json()
      if (!Array.isArray(data.videos)) return reply({},502)
      const ids: string[] = []
      for (const row of data.videos) {
        const id = /^\/api\/library\/media\/VID-([a-f\d-]{36})\/cover\/$/i.exec(row.cover)?.[1]
        if (id && uuid.test(id) && !ids.includes(id.toLowerCase())) ids.push(id.toLowerCase())
      }
      if (!ids.length) return reply({added:0,cursor:data.cursor ?? null})
      const known = new Set((await db('qr_covers?select=id&id=in.(' + ids.join(',') + ')')).map(row=>row.id))
      const missing = ids.filter(id=>!known.has(id))
      const added = missing.length ? (await db('qr_covers?select=id&on_conflict=id',missing)).length : 0
      return reply({added, cursor: known.size ? null : data.cursor ?? null})
    }

    const ids = body?.ids
    if (!Array.isArray(ids) || !ids.length || ids.length > 4 ||
        !ids.every(id=>typeof id === 'string' && uuid.test(id))) return reply({},400)
    const allowed = await db('qr_covers?select=id&state=neq.removed&id=in.(' + ids.join(',') + ')')
    const valid = allowed.filter(row=>uuid.test(row.id) && ids.includes(row.id))
    if (!valid.length) return reply({covers:[]})
    const files = await Promise.allSettled(valid.map(row=>cover(row.id)))
    return reply({covers:files.flatMap(file=>file.status === 'fulfilled' ? [file.value] : [])})
  } catch (error) {
    if (error instanceof Response) return error
    return reply({},502)
  }
}
