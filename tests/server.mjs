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
  return { rows: new Map(), objects: new Map(), uploads: 0, active: 0, maxConcurrent: 0 }
}

function sortedRows(library) {
  return [...library.rows.values()].sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
}

function state(library) {
  return {
    rows: sortedRows(library), objects: [...library.objects.keys()],
    uploads: library.uploads, maxConcurrent: library.maxConcurrent,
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

function filterRows(library, params) {
  const owner = params.get('owner_id')
  const level = params.get('level')
  const id = params.get('id')
  const dates = params.getAll('created_at')
  const cursor = params.get('or')?.replaceAll('"', '').match(
    /^\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)\)$/,
  )
  if (params.has('or') && !cursor) throw new Error('Cursor de paginación incorrecto.')
  return sortedRows(library).filter(row => {
    if (owner && owner !== 'eq.' + row.owner_id) return false
    if (id && (id.startsWith('in.(') ? !id.slice(4,-1).split(',').includes(row.id) : id !== 'eq.' + row.id)) return false
    if (level && level !== 'eq.' + row.level) return false
    const time = Date.parse(row.created_at)
    for (const date of dates) {
      if (date.startsWith('gte.') && time < Date.parse(date.slice(4))) return false
      if (date.startsWith('lt.') && time >= Date.parse(date.slice(3))) return false
    }
    return !cursor || time < Date.parse(cursor[1]) ||
      (time === Date.parse(cursor[2]) && row.id < cursor[3])
  }).slice(0, Number(params.get('limit') ?? 20))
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
  if (pathname === '/__test/seed' && req.method === 'POST') {
    const count = Number(searchParams.get('count') ?? 21)
    if (!Number.isInteger(count) || count < 0 || count > 500) return send(400, { message: 'Número de filas inválido' })
    seed(library, count)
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
      for (const row of rows) library.rows.set(row.id, { ...library.rows.get(row.id), ...row })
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
  const key = pathname.match(/^\/storage\/v1\/object\/(?:authenticated\/)?images\/(.+)$/)?.[1]
  if (key) {
    const path = decodeURIComponent(key)
    if (!validPath(path)) return send(403, { message: 'Ruta denegada' })
    if (req.method === 'GET') {
      const file = library.objects.get(path)
      if (!file) return send(404, { error: 'not_found', message: 'Object not found', statusCode: '404' })
      res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' })
      return res.end(file.bytes)
    }
    if (req.method === 'POST') {
      library.active++
      library.maxConcurrent = Math.max(library.active, library.maxConcurrent)
      try {
        const file = await readUpload(req)
        if (library.objects.has(path) && req.headers['x-upsert'] !== 'true') {
          return send(409, { error: 'Duplicate', message: 'Object already exists', statusCode: '409' })
        }
        // Un solapamiento real debe quedar registrado incluso con archivos pequeños en localhost.
        await delay(15)
        library.objects.set(path, file)
        library.uploads++
        return send(200, { Key: 'images/' + path, Id: randomUUID() })
      } finally { library.active-- }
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
