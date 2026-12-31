import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { serveCovers } from '../supabase/functions/qr-covers/proxy.ts'

const db = 'https://project.invalid'
const host = 'https://afterlivehub.com'
const token = 'Bearer sesion-de-prueba'
const key = 'clave-de-prueba'
const path = id => '/api/library/media/VID-' + id + '/cover/'
const card = id => ({ cover: path(id) })
const owner = [{ user_id: randomUUID() }]
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

function invoke(body, session = true) {
  const headers = { 'Content-Type': 'application/json', cookie: 'app=prueba' }
  if (session) headers.authorization = token
  return serveCovers(new Request(db + '/functions/v1/qr-covers', {
    method: 'POST', headers, body: JSON.stringify(body),
  }), db, key)
}

// Cada prueba reemplaza fetch por completo. El propio contexto de node:test
// lo restaura al finalizar, incluso si alguna aserción falla.
function mockFetch(t, ...responses) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const response = responses[calls.length]
    calls.push(new Request(input, options))
    if (response === undefined) throw new Error('Petición inesperada')
    return response instanceof Response ? response : Response.json(response)
  })
  t.after(() => {
    assert.equal(calls.length, responses.length)
    for (const request of calls) {
      const url = new URL(request.url)
      assert.equal(request.redirect, 'error')
      if (url.origin === db) {
        assert.ok(url.pathname.startsWith('/rest/v1/'))
        assert.equal(request.headers.get('authorization'), token)
        assert.equal(request.headers.get('apikey'), key)
      } else {
        assert.equal(url.origin, host)
        assert.equal(request.method, 'GET')
        assert.equal(request.credentials, 'omit')
        for (const name of ['authorization', 'cookie', 'apikey']) assert.equal(request.headers.has(name), false)
      }
    }
  })
  return calls
}

test('sin sesión se deniega tanto la lectura como la sincronización', async t => {
  mockFetch(t)
  assert.equal((await invoke({ ids: [randomUUID()] }, false)).status, 401)
  assert.equal((await invoke({ sync: true }, false)).status, 401)
})

test('rechaza direcciones arbitrarias y peticiones de más de cuatro portadas', async t => {
  mockFetch(t)
  for (const body of [
    { ids: ['https://example.invalid/photo.jpg'] }, { ids: [] },
    { ids: Array.from({ length: 5 }, () => randomUUID()) },
    { sync: true, cursor: 'https://example.invalid/page' },
  ]) assert.equal((await invoke(body)).status, 400)
})

test('sin autorización en PostgREST no se solicita ni el catálogo ni ninguna foto', async t => {
  const calls = mockFetch(t, [], [])
  assert.equal((await invoke({ sync: true })).status, 403)
  assert.deepEqual(await (await invoke({ ids: [randomUUID()] })).json(), { covers: [] })
  assert.deepEqual(calls.map(r => new URL(r.url).pathname), ['/rest/v1/qr_owner', '/rest/v1/qr_covers'])
})

test('solo descarga por GET los identificadores solicitados y permitidos por la tabla', async t => {
  const id = randomUUID(), unavailable = randomUUID()
  const calls = mockFetch(t, [{ id }, { id: randomUUID() }],
    new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }))
  const result = await invoke({ ids: [id, unavailable] })
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { covers: [{ id, jpeg_base64: jpeg.toString('base64') }] })
  const filter = new URL(calls[0].url).searchParams
  assert.equal(filter.get('id'), 'in.(' + id + ',' + unavailable + ')')
  assert.equal(filter.get('state'), 'neq.removed')
  assert.equal(calls[1].url, host + path(id))
})

test('admite cuatro portadas y conserva las válidas si falla una parte de la descarga', async t => {
  const ids = Array.from({ length: 4 }, () => randomUUID())
  const image = { headers: { 'content-type': 'image/jpeg' } }
  const calls = mockFetch(t, ids.map(id => ({ id })),
    new Response(jpeg, image), new Response(null, { status: 404 }),
    new Response('archivo inválido', image), new Response(jpeg, image))
  const result = await invoke({ ids })
  assert.deepEqual((await result.json()).covers.map(row => row.id), [ids[0], ids[3]])
  assert.deepEqual(calls.slice(1).map(request => request.url), ids.map(id => host + path(id)))
})

test('sincroniza páginas, conserva los estados existentes e inserta solo las portadas nuevas', async t => {
  const first = randomUUID(), next = randomUUID(), selected = randomUUID(), removed = randomUUID()
  const cursor = 'pagina_2-abc'
  const calls = mockFetch(t,
    owner, { videos: [card(first), { cover: 'https://example.invalid/photo.jpg' }], cursor }, [], [{ id: first }],
    owner, { videos: [card(next), card(selected), card(removed)], cursor: null },
    [{ id: selected }, { id: removed }], [{ id: next }],
    owner, { videos: [card(first)], cursor: null }, [{ id: first }],
  )
  const page = await (await invoke({ sync: true })).json()
  assert.deepEqual(page, { added: 1, cursor })
  const last = await invoke({ sync: true, cursor: page.cursor })
  assert.deepEqual(await last.json(), { added: 1, cursor: null })
  assert.equal((await (await invoke({ sync: true })).json()).added, 0)
  const pages = calls.map(r => new URL(r.url)).filter(url => url.origin === host)
  assert.deepEqual(pages.map(url => url.searchParams.get('cursor')), [null, cursor, null])
  for (const url of pages) {
    assert.equal(url.pathname, '/api/library/cards/')
    assert.equal(url.searchParams.get('feed'), 'catalog')
    assert.equal(url.searchParams.get('order'), 'newest')
  }
  const lookups = calls.filter(r => r.method === 'GET' && r.url.startsWith(db + '/rest/v1/qr_covers'))
  assert.equal(lookups.length, 3)
  for (const request of lookups) assert.equal(new URL(request.url).searchParams.has('state'), false)
  const writes = calls.filter(r => r.method !== 'GET')
  assert.equal(writes.length, 2)
  for (const [i, write] of writes.entries()) {
    const url = new URL(write.url)
    assert.equal(write.method, 'POST')
    assert.equal(url.pathname, '/rest/v1/qr_covers')
    assert.equal(url.searchParams.get('on_conflict'), 'id')
    assert.match(write.headers.get('prefer'), /resolution=ignore-duplicates/)
    assert.deepEqual(await write.json(), [{ id: [first, next][i] }])
  }
})
