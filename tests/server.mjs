// Supabase simulado exclusivamente para Playwright. Una sesión nunca ve los datos de otra.
import { createServer } from 'vite'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

if (process.env.QR_TEST_SERVER !== '1') throw new Error('Usa la configuración de Playwright para iniciar este servidor.')
const port = 5197
const host = '127.0.0.1'
const url = 'http://' + host + ':' + port
const email = 'demo@qr.test'
const password = 'solo-local'
const user = { id: '2a3653a3-5b7f-42d7-b60c-6bde5befedad', email, role: 'authenticated' }
const sessions = new Map()
const png = { bytes: await readFile(new URL('./fixtures/qr.png', import.meta.url)), type: 'image/png' }
const thumbnail = { bytes: await readFile(new URL('./fixtures/costa.webp', import.meta.url)), type: 'image/webp' }

function newLibrary() {
  return { rows: new Map(), objects: new Map(), uploads: 0, active: 0, maxConcurrent: 0,
    history:new Map(), backgrounds:new Map(), usage:new Map(), qrImports:new Map(), qrFiles:new Map() }
}

function sortedRows(library) {
  return [...library.rows.values()].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
}

function state(library) {
  return {
    rows: sortedRows(library), objects: [...library.objects.keys()],
    uploads: library.uploads, maxConcurrent: library.maxConcurrent,
    history:[...library.history.values()], backgrounds:[...library.backgrounds.values()], usage:[...library.usage.values()],
    qrImports:[...library.qrImports.values()], qrFiles:[...library.qrFiles.keys()],
  }
}

function seed(library, count) {
  // Un empate de fechas cruza el límite de 20 y exige el desempate por UUID.
  const created = new Date()
  created.setUTCHours(12, 0, 0, 0)
  const created_at = created.toISOString()
  const folder = user.id + '/' + created_at.slice(0, 7)
  for (let i = 0; i < count; i++) {
    const id = randomUUID()
    const storage_path = `${folder}/${id}.png`
    library.objects.set(storage_path, png)
    library.objects.set(`${folder}/miniaturas/${id}.jpg`, thumbnail)
    library.rows.set(id, {
      id, owner_id: user.id, created_at, storage_path,
      background_name: 'Fondo ' + String(i + 1).padStart(2, '0') + '.jpg',
      level: ['Conservador', 'Medio', 'Agresivo'][i % 3], scan_ok: i % 5 !== 0,
      low_diversity: false, min_hamming_distance: i ? 14 : null,
      width: 1080, height: 1080, seed: i + 1,
    })
  }
}

// Lo que la Biblioteca añade al filtrar por un nivel del Original.
const NOT_V2 = '(params_key.is.null,params_key.not.like.v2.*)'

function filterRows(library, params) {
  const owner = params.get('owner_id')
  const level = params.get('level')
  const legacy = params.get('qr_legacy')
  const id = params.get('id')
  const dates = params.getAll('created_at')
  const offset = Number(params.get('offset') ?? 0)
  const recipe = params.get('params_key')
  const conditions = params.getAll('or')
  const original = conditions.includes(NOT_V2)
  const cursors = conditions.filter(value => value !== NOT_V2).map(value => value.replaceAll('"', '').match(
    /^\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)\)$/,
  ))
  if (cursors.length > 1 || cursors.includes(null)) throw new Error('Cursor de paginación incorrecto.')
  if (recipe && !/^like\.v2\.[les]%$/.test(recipe)) throw new Error('Filtro de nivel incorrecto.')
  const [cursor] = cursors
  return sortedRows(library).filter(row => {
    if (owner && owner !== 'eq.' + row.owner_id) return false
    if (id && (id.startsWith('in.(') ? !id.slice(4,-1).split(',').includes(row.id) : id !== 'eq.' + row.id)) return false
    if (level && level !== 'eq.' + row.level) return false
    if (recipe && !row.params_key?.startsWith(recipe.slice(5, -1))) return false
    if (original && row.params_key?.startsWith('v2.')) return false
    if (legacy && legacy !== 'eq.' + !!row.qr_legacy) return false
    const time = Date.parse(row.created_at)
    for (const date of dates) {
      if (date.startsWith('gte.') && time < Date.parse(date.slice(4))) return false
      if (date.startsWith('lt.') && time >= Date.parse(date.slice(3))) return false
    }
    return !cursor || time < Date.parse(cursor[1]) ||
      (time === Date.parse(cursor[2]) && row.id < cursor[3])
  }).slice(offset, offset + Number(params.get('limit') ?? 20))
}

function validPath(path) {
  return typeof path === 'string' && path.startsWith(user.id + '/') &&
    !path.includes('..') && !path.includes('\\')
}

async function readUpload(req) {
  const type = req.headers['content-type'] || ''
  const body = new Response(req, { headers: { 'content-type': type } })
  const file = type.startsWith('multipart/form-data')
    ? [...(await body.formData()).values()].find(value => value instanceof Blob)
    : await body.blob()
  if (!file || !file.size) throw new Error('La imagen está vacía.')
  return { type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }
}

async function testApi(req, res, next) {
  const { pathname, searchParams } = new URL(req.url, url)
  if (!['/auth/v1/', '/rest/v1/', '/storage/v1/', '/__test/'].some(prefix => pathname.startsWith(prefix))) return next()
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  if (req.headers.host !== host + ':' + port || (req.headers.origin && req.headers.origin !== url)) {
    return send(403, {})
  }
  if (pathname === '/auth/v1/token' && req.method === 'POST') {
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 4096) return send(413, {})
    }
    let body
    try { body = JSON.parse(raw) } catch { return send(400, {}) }
    if (searchParams.get('grant_type') !== 'password' || body?.email !== email || body.password !== password) {
      return send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
    }
    const token = randomUUID()
    sessions.set(token, newLibrary())
    return send(200, {
      access_token: token, refresh_token: randomUUID(), token_type: 'bearer', expires_in: 3600, user,
    })
  }
  const token = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  const library = sessions.get(token)
  if (!library) return send(401, { message: 'Invalid token' })
  if (pathname === '/auth/v1/user' && ['GET', 'PUT'].includes(req.method)) return send(200, user)
  if (pathname === '/auth/v1/logout' && req.method === 'POST') {
    sessions.delete(token)
    return send(204)
  }
  if (pathname === '/rest/v1/qr_owner' && req.method === 'GET') {
    return send(200, [{ user_id: user.id }])
  }
  if (pathname === '/__test/state' && req.method === 'GET') return send(200, state(library))
  if (pathname === '/rest/v1/qr_imports') {
    const rows = library.qrImports
    const owner = searchParams.get('owner_id')
    const digest = searchParams.get('digest')
    if (req.method === 'GET') {
      const from = Number(searchParams.get('offset') ?? 0)
      return send(200, [...rows.values()]
        .filter(row => (!owner || owner === 'eq.' + row.owner_id) && (!digest || digest === 'eq.' + row.digest))
        .sort((a, b) => a.digest.localeCompare(b.digest))
        .slice(from, from + Number(searchParams.get('limit') ?? 1000)))
    }
    if (req.method === 'PATCH') {
      if (owner !== 'eq.' + user.id || !digest?.startsWith('eq.')) return send(403, {})
      const row = rows.get(digest.slice(3))
      const body = await new Response(req).json()
      if (!body.name || Object.keys(body).length !== 1) return send(400, {})
      if (!row) return send(200, [])
      row.name = body.name
      return send(200, [row])
    }
    if (req.method !== 'POST') return send(403, {})
    const row = await new Response(req).json()
    if (row.owner_id !== user.id || !/^[a-f0-9]{64}$/.test(row.digest) || !row.name) return send(403, {})
    if (rows.has(row.digest)) return send(409, { code:'23505', message:'qr_imports_pkey' })
    rows.set(row.digest, { created_at:new Date().toISOString(), ...row })
    return send(201, [rows.get(row.digest)])
  }
  if (pathname === '/rest/v1/rpc/qr_publication_queue' && req.method === 'POST') {
    // Las pruebas de la cola activan la RPC de PostgreSQL con __test/seed?queue=1.
    const args = await new Response(req).json()
    if (!library.queue) {
      if (args.p_action !== 'status') return send(400, {})
      return send(200, { available:library.rows.size, now:new Date().toISOString(), today:0,
        reserved:0, days:[], next:null, upcoming:[], sessions:[], recent:[] })
    }
    const { rpc, query } = library.queue
    const rows = sortedRows(library)
    await query('delete from public.generations where id <> all($1::uuid[])',
      ['{' + rows.map(r => r.id).join(',') + '}'])
    await query(`insert into public.generations select * from jsonb_populate_recordset(null::public.generations,$1::jsonb)
      on conflict(id) do nothing`,[JSON.stringify(rows.map(row => ({ qr_legacy:false, ...row })))])
    try {
      return send(200, await rpc(args.p_action, { count:args.p_count, id:args.p_variant, session:args.p_session,
        label:args.p_label, expected:args.p_expected, zone:args.p_zone }))
    } catch (e) { return send(400, { code:e.code, message:e.message }) }
  }
  const table = { '/rest/v1/backgrounds':library.backgrounds, '/rest/v1/asset_history':library.history,
    '/rest/v1/asset_usage':library.usage }[pathname]
  if (table) {
    if (req.method === 'GET') {
      const from = Number(searchParams.get('offset') ?? 0)
      const filter = searchParams.get('id')
      return send(200,[...table.values()].filter(r=>!filter || filter==='eq.'+r.id)
        .slice(from,from+Number(searchParams.get('limit') ?? 500)))
    }
    if (req.method !== 'POST' || table===library.usage) return send(403,{})
    const row = await new Response(req).json()
    if (row.owner_id !== user.id) return send(403,{})
    if (table===library.history) {
      const conflict = [...table.values()].find(r=>r.id===row.id || r.filename===row.filename ||
        (r.asset_id && r.asset_id===row.asset_id && r.params_key===row.params_key))
      if (conflict) return send(409,{code:'23505',message:conflict.filename===row.filename?'asset_history_filename_key':'asset_history_pkey'})
      table.set(row.id,row)
    } else table.set(row.asset_id,row)
    return send(201,row)
  }
  if (pathname === '/__test/seed' && req.method === 'POST') {
    const count = Number(searchParams.get('count') ?? 21)
    if (!Number.isInteger(count) || count < 0 || count > 500) return send(400, { message: 'Número de filas inválido' })
    seed(library, count)
    if (searchParams.get('legacy') === '1') {
      // Dos tandas distintas contienen el mismo QR de texto. Los PNG ya están en seed().
      const first = randomUUID()
      let index = 0
      for (const row of library.rows.values()) {
        row.qr_legacy = true
        row.scan_ok = true
        row.batch_id = index++ < 2 ? first : randomUUID()
      }
    }
    if (searchParams.get('queue') === '1') {
      const { queueDatabase } = await import('./queue-fixture.mjs')
      library.queue = await queueDatabase(user.id, randomUUID(), true)
      await library.queue.login(user.id)
      // Categorías de las imágenes antiguas, hechas con los fondos que traía la app.
      const categories = ['paisajes','texturas','urbano','cielos','plantas','comida','procedural']
      const batch = randomUUID()
      let index = 0
      for (const row of library.rows.values()) {
        row.created_at = new Date(Date.now() - (count-index)*1000).toISOString()
        row.asset_id = 'pack-queue-' + index
        row.categoria = categories[index % categories.length]
        row.params_key = 'queue-' + index++
        row.batch_id = batch
      }
    }
    return send(200, state(library))
  }
  if (pathname === '/rest/v1/generations') {
    const reply = (rows, status = 200) => {
      const data = searchParams.get('select') === 'id' ? rows.map(({ id }) => ({ id })) : rows
      return send(status, req.headers.accept?.includes('vnd.pgrst.object') ? data[0] : data)
    }
    if (req.method === 'GET') return reply(filterRows(library, searchParams))
    if (req.method === 'PATCH') {
      const changes = await new Response(req).json()
      const matches = filterRows(library, searchParams)
        .filter(row => searchParams.get('storage_path') === 'eq.' + row.storage_path)
      for (const row of matches) Object.assign(row, changes)
      return reply(matches)
    }
    if (req.method === 'POST') {
      const body = await new Response(req).json()
      const rows = Array.isArray(body) ? body : [body]
      if (rows.some(row => !row.id || row.owner_id !== user.id || !validPath(row.storage_path))) {
        return send(403, { message: 'Acceso denegado', code: '42501' })
      }
      for (const row of rows) {
        if (row.asset_id && !library.rows.has(row.id)) {
          const reserved = library.history.get(row.id)
          if (!reserved || reserved.filename!==row.storage_path.split('/').pop() ||
              reserved.params_key!==row.params_key) return send(409,{message:'Falta la reserva.'})
          reserved.registered=true
          const prev=library.usage.get(row.asset_id)
          library.usage.set(row.asset_id,{owner_id:user.id,asset_id:row.asset_id,categoria:row.categoria,
            name:row.background_name,veces_usado:(prev?.veces_usado??0)+1,ultima_fecha:row.created_at})
        }
        library.rows.set(row.id, { ...library.rows.get(row.id), ...row })
      }
      return reply(rows, 201)
    }
    if (req.method === 'DELETE') {
      if (!searchParams.has('id') || !searchParams.has('owner_id')) return send(400, { message: 'Falta el filtro por cuenta o imagen.' })
      const rows = filterRows(library, searchParams)
      for (const row of rows) library.rows.delete(row.id)
      return reply(rows)
    }
  }
  if (pathname === '/storage/v1/object/list/images' && req.method === 'POST') {
    const { prefix, search } = await new Response(req).json()
    if (!validPath(prefix)) return send(403, {})
    return send(200, [...library.objects.keys()].filter(key => key.startsWith(prefix + '/'))
      .map(key => key.slice(prefix.length + 1)).filter(name => !name.includes('/') && name.includes(search))
      .map(name => ({ name })))
  }
  if (pathname === '/storage/v1/object/images' && req.method === 'DELETE') {
    const { prefixes } = await new Response(req).json()
    if (!Array.isArray(prefixes) || !prefixes.every(validPath)) return send(403, { message: 'Ruta denegada' })
    return send(200, prefixes.filter(path => library.objects.delete(path)).map(name => ({ name })))
  }
  const object = pathname.match(/^\/storage\/v1\/object\/(?:authenticated\/)?(images|backgrounds|qr-imports)\/(.+)$/)
  if (object) {
    const bucket = object[1]
    const path = decodeURIComponent(object[2])
    if (!validPath(path)) return send(403, { message: 'Ruta denegada' })
    const qr = bucket === 'qr-imports'
    if (qr && !/^[a-f0-9]{64}\.png$/.test(path.slice(user.id.length+1))) return send(403, {})
    const files = qr ? library.qrFiles : library.objects
    if (req.method === 'GET') {
      const file = files.get(path)
      if (!file) return send(404, { error: 'not_found', message: 'Object not found', statusCode: '404' })
      res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' })
      return res.end(file.bytes)
    }
    if (req.method === 'POST') {
      if (!qr) {
        library.active++
        library.maxConcurrent = Math.max(library.active, library.maxConcurrent)
      }
      try {
        const file = await readUpload(req)
        if (qr && (file.type !== 'image/png' || req.headers['x-upsert'] === 'true')) return send(403, {})
        if (files.has(path) && req.headers['x-upsert'] !== 'true') {
          return send(409, { error: 'Duplicate', message: 'Object already exists', statusCode: '409' })
        }
        // Un solapamiento real debe quedar registrado incluso con archivos pequeños en localhost.
        await delay(15)
        files.set(path, file)
        if (!qr) library.uploads++
        return send(200, { Key: bucket + '/' + path, Id: randomUUID() })
      } finally { if (!qr) library.active-- }
    }
  }
  return send(404, {})
}

const server = await createServer({
  server: { host, port, strictPort: true, cors: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(url),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('demo-local'),
  },
  plugins: [{
    name: 'supabase-tests',
    configureServer(dev) {
      dev.middlewares.use((req, res, next) => {
        testApi(req, res, next).catch(error => {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ message: error.message }))
        })
      })
    },
  }],
})
await server.listen()
server.printUrls()
