import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { queueDatabase } from './queue-fixture.mjs'

const owner = randomUUID()
const other = randomUUID()
const categories = ['paisajes', 'comida', 'plantas', 'cielos', 'texturas', 'urbano']
const levels = ['Conservador', 'Medio', 'Agresivo']
const ids = rows => rows.map(row => row.id)
const cover = n => 'afterlive-' + n
// Como en la app, una tanda usa todas las portadas antes de repetir y un solo nivel.
const covers = (total, size, level = 'Medio') =>
  Array.from({ length: size }, (_, i) => ['afterlive', cover(i % total + 1), level])

test('Cola de publicación en PostgreSQL', async t => {
  const { db, query, login, rpc } = await queueDatabase(owner, other)
  t.after(() => db.close())
  const plan = async count => (await rpc('plan', { count })).plan
  const reserve = (session, rows) => rpc('reserve', { count: rows.length, session, expected: ids(rows) })
  const consume = (id, session, label) => rpc('consume', { id, session, label })

  let sequence = 0
  async function batch(specs) {
    const batchId = randomUUID()
    const items = typeof specs === 'number'
      ? Array.from({ length: specs }, (_, i) => [categories[i % 6], randomUUID(), levels[i % 3]])
      : specs
    const variants = []
    for (const [category, asset = randomUUID(), level = 'Medio'] of items) {
      const n = ++sequence
      const result = await query(`
        insert into public.generations(created_at, background_name, level, scan_ok, low_diversity,
          min_hamming_distance, storage_path, width, height, seed, asset_id, categoria, params_key, batch_id)
        values ('2026-01-01'::timestamptz + $1::int * interval '1 second', $2, $3, true, false,
          15, $4, 1080, 1080, $1, $5, $6, $7, $8) returning *`,
      [n, 'Foto ' + n, level, owner + '/2026-01/qr-' + n + '.png', asset, category, 'params-' + n, batchId])
      variants.push(result.rows[0])
    }
    return variants
  }

  // Cada escenario se ejecuta en su propia transacción local y no hereda consumos.
  const scenario = (name, run) => t.test(name, async () => {
    await db.exec('begin')
    try {
      await login(owner)
      await run()
    } finally { await db.exec('rollback') }
  })
  async function reject(operation, match = { code: 'P0001' }) {
    await db.exec('savepoint intento')
    try { await assert.rejects(operation, match) }
    finally { await db.exec('rollback to intento; release savepoint intento') }
  }

  await scenario('la cola solo admite al titular, tanto para leer como para consumir o reservar', async () => {
    const [row] = await batch(1)
    for (const who of [null, other]) {
      await login(who)
      await reject(() => rpc(), { code: '42501' })
      await reject(() => consume(row.id), { code: '42501' })
      await reject(() => reserve(randomUUID(), [row]), { code: '42501' })
    }
    await login(owner)
    const state = await rpc()
    assert.equal(state.available, 1)
    assert.equal(state.today, 0)
    assert.equal(state.reserved, 0)
  })

  await scenario('el nivel menos reciente tiene preferencia y los empates siguen FIFO', async () => {
    const rows = await batch([
      ['paisajes', 'a', 'Conservador'], ['texturas', 'b', 'Conservador'],
      ['plantas', 'c', 'Medio'], ['comida', 'd', 'Agresivo'], ['urbano', 'e', 'Medio'],
    ])
    const expected = [rows[0], rows[2], rows[3], rows[1], rows[4]]
    assert.deepEqual(ids(await plan(5)), ids(expected))
    let state = await rpc()
    assert.deepEqual(ids([state.next, ...state.upcoming]), ids(expected))
    for (const row of expected) {
      assert.equal(state.next.id, row.id)
      state = await consume(row.id)
    }
    assert.equal(state.next, null)
    assert.equal(state.today, 5)
  })

  await scenario('FIFO toma la foto más antigua aunque su subida terminara después', async () => {
    const [first, second] = await batch([['plantas'], ['paisajes']])
    await query("update public.generations set created_at = '2025-01-01' where id = $1", [second.id])
    assert.deepEqual(ids(await plan(2)), [second.id, first.id])
  })

  await scenario('la categoría descansa tres consumos y el fondo cinco, incluso tras borrar la imagen', async () => {
    const rows = await batch([
      ['paisajes', 'a'], ['paisajes', 'a'], ['paisajes', 'b'], ['plantas'], ['comida'], ['texturas'],
      ['urbano'], ['cielos'], ['procedural'],
    ])
    const expected = [0, 3, 4, 5, 2, 6, 7, 8, 1].map(i => rows[i])
    assert.deepEqual(ids(await plan(9)), ids(expected))
    const used = []
    for (const row of expected) {
      const { next } = await rpc()
      assert.equal(next.id, row.id)
      assert.ok(!used.slice(-3).some(item => item.categoria === next.categoria))
      assert.ok(!used.slice(-5).some(item => item.asset_id === next.asset_id))
      await consume(next.id)
      used.push(next)
      if (used.length === 1) {
        await query('delete from public.generations where id = $1', [next.id])
        assert.equal((await rpc()).recent[0].generation_id, next.id)
      }
    }
    assert.equal((await rpc()).today, 9)
  })

  await scenario('si FIFO deja una sesión a medias, intenta otra secuencia compatible completa', async () => {
    // Paisajes debe ocupar el primer y el último lugar para que quepan los cinco.
    const rows = await batch([['urbano'], ['paisajes'], ['comida'], ['plantas'], ['paisajes']])
    const result = await plan(5)
    assert.deepEqual(ids(result), ids([rows[1],rows[0],rows[2],rows[3],rows[4]]))
    assert.equal((await reserve(randomUUID(), result)).reserved, 5)
  })

  await scenario('si faltan opciones compatibles no relaja las ventanas ni deja una reserva parcial', async () => {
    const rows = await batch([['paisajes'], ['paisajes'], ['comida']])
    assert.deepEqual(ids(await plan(3)), ids([rows[0], rows[2]]))
    await reject(() => reserve(randomUUID(), rows))
    assert.equal((await rpc()).reserved, 0)
    await consume(rows[0].id)
    await consume(rows[2].id)
    const state = await rpc()
    assert.equal(state.available, 1)
    assert.equal(state.next, null)
    await reject(() => consume(rows[1].id))
    assert.equal((await rpc()).today, 2)
  })

  await scenario('las variantes antiguas sin categoría se cuentan juntas para el descanso', async () => {
    await query(`insert into public.generations
      (background_name, level, scan_ok, low_diversity, storage_path, width, height, seed)
      select 'Anterior ' || n, 'Medio', true, false, $1 || '/2026-01/old-' || n || '.png',
             1080, 1080, n from generate_series(1, 2) n`, [owner])
    const initial = await rpc()
    assert.equal(initial.available, 2)
    const state = await consume(initial.next.id)
    assert.equal(state.available, 1)
    assert.equal(state.next, null)
  })

  await scenario('el servidor rechaza tamaños y etiquetas inválidos antes de modificar la cola', async () => {
    const [first, second] = await batch(2)
    await reject(() => plan(0))
    await reject(() => plan(51))
    await reject(() => consume(second.id))
    await reject(() => consume(first.id, null, 'x'.repeat(81)))
    assert.equal((await rpc()).available, 2)
    assert.equal((await consume(first.id, null, '  Perfil  ')).recent[0].label, 'Perfil')
    assert.equal((await consume(second.id, null, '   ')).recent[0].label, null)
  })

  await scenario('el mismo fondo vuelve a ser elegible después de exactamente cinco usos intermedios', async () => {
    const rows = await batch([['cielos', 'nubes'], ['cielos', 'nubes'], ['texturas'], ['paisajes'],
      ['plantas'], ['comida'], ['urbano'], ['procedural']])
    const expected = [0, 2, 3, 4, 5, 6, 1, 7].map(i => rows[i])
    assert.deepEqual(ids(await plan(8)), ids(expected))
    for (const row of expected) {
      assert.equal((await rpc()).next.id, row.id)
      await consume(row.id)
    }
  })

  await scenario('dos sesiones no pueden tomar los mismos PNG ni consumir fuera de turno', async () => {
    // Cada tanda empieza con la misma categoría, pero ninguna foto se repite.
    await batch(10)
    await batch(10)
    const a = randomUUID(), b = randomUUID()
    const first = await plan(10)
    await reserve(a, first)
    await reject(() => reserve(b, first))
    const second = await plan(10)
    assert.equal(first[0].categoria, second[0].categoria)
    assert.equal(new Set(ids([...first, ...second])).size, 20)
    const state = await reserve(b, second)
    assert.equal(state.sessions.length, 2)
    assert.equal(state.reserved, 20)
    await reject(() => consume(first[0].id))
    await reject(() => consume(first[0].id, b))
    await reject(() => consume(first[1].id, a))
    assert.equal((await rpc()).today, 0)
    const after = await consume(first[0].id, a)
    assert.equal(after.sessions.find(s => s.id === b).items[0].eligible, false)
    await reject(() => consume(second[0].id, b))
    assert.equal((await rpc()).reserved, 19)
  })

  await scenario('al cumplirse 24 horas solo vuelven los PNG pendientes y caduca el identificador anterior', async () => {
    await batch(10)
    const rows = await plan(10), session = randomUUID()
    const state = await reserve(session, rows)
    const [entry] = state.sessions
    assert.equal(Date.parse(entry.expires_at) - Date.parse(entry.created_at), 86400000)
    await consume(rows[0].id, session)
    async function shift(remaining) {
      await db.exec('reset role')
      await query(`update qr_private.publication_queue set
        reserved_at = now() - interval '24 hours' + $2::int * interval '1 second',
        expires_at = now() + $2::int * interval '1 second' where session_id = $1`, [session, remaining])
      await login(owner)
    }
    await shift(30)
    assert.equal((await rpc()).reserved, 9)
    await shift(0)
    const after = await rpc()
    assert.equal(after.reserved, 0)
    assert.equal(after.available, 9)
    assert.equal(after.today, 1)
    assert.equal(after.next.id, rows[1].id)
    assert.deepEqual(after.sessions, [])
    await reject(() => consume(rows[1].id, session))
    assert.equal((await reserve(randomUUID(), rows.slice(1))).reserved, 9)
  })

  await scenario('las barras diarias se cortan a medianoche en la zona indicada por el dispositivo', async () => {
    const zone = 'America/Lima'
    await batch(3)
    const rows = await plan(3)
    for (const row of rows) await consume(row.id)
    await db.exec('reset role')
    // Una foto fuera de la semana visible, una justo antes de medianoche y otra a medianoche.
    for (const [i, seconds] of [-7 * 86400, -1, 0].entries()) {
      await query(`update qr_private.publication_history
        set consumed_at = (date_trunc('day', now() at time zone $1) at time zone $1)
          + $2::int * interval '1 second'
        where generation_id = $3`, [zone, seconds, rows[i].id])
    }
    await login(owner)
    const state = await rpc('status', { zone })
    assert.equal(state.today, 1)
    assert.deepEqual(state.days.map(day => day.count), [0, 0, 0, 0, 0, 1, 1])
    assert.equal(state.days.at(-1).date,
      new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(state.now)))
  })

  await scenario('preparar 10, consumirlas con etiqueta opcional, consultar barras diarias y reponer la cola', async () => {
    await batch(10)
    const session = randomUUID(), rows = await plan(10)
    let state = await reserve(session, rows)
    const files = state.sessions[0].items
    assert.equal(files.length, 10)
    assert.deepEqual(ids(files.map(item => item.row)), ids(rows))
    assert.equal(new Set(files.map(item => item.filename)).size, 10)
    const prefix = files[0].filename.slice(0, -6)
    assert.match(prefix, /^session-\d{13}-$/)
    for (const [i, file] of files.entries()) {
      assert.equal(file.filename, prefix + String(i + 1).padStart(2, '0') + '.png')
      const item = state.sessions[0].items[0]
      assert.ok(item.eligible)
      assert.equal(item.filename, file.filename)
      const label = i % 2 === 0 ? 'Cuenta principal' : null
      state = await consume(item.row.id, session, label)
      assert.equal(state.today, i + 1)
      assert.equal(state.reserved, 9 - i)
      assert.equal(state.recent[0].label, label)
      assert.equal(state.recent[0].generation_id, item.row.id)
      assert.ok(Number.isFinite(Date.parse(state.recent[0].consumed_at)))
    }
    await reject(() => consume(rows[0].id, session))
    await reject(() => consume(rows[0].id))
    assert.deepEqual(state.days.map(day => day.count), [0, 0, 0, 0, 0, 0, 10])
    assert.equal(state.available, 0)
    assert.deepEqual(state.sessions, [])
    const fresh = await batch(15)
    const after = await rpc()
    assert.equal(after.available, 15)
    assert.equal(after.today, 10)
    assert.ok(ids(fresh).includes(after.next.id))
  })

  // Ninguna ventana de seis usos puede repetir fondo. Las categorías ajenas a
  // afterlive tampoco pueden repetirse en una ventana de cuatro.
  function rested(rows) {
    for (const [i, row] of rows.entries()) {
      assert.ok(!rows.slice(Math.max(0, i - 5), i).some(item => item.asset_id === row.asset_id))
      if (row.categoria === 'afterlive') continue
      assert.ok(!rows.slice(Math.max(0, i - 3), i).some(item => item.categoria === row.categoria))
    }
  }

  await scenario('con solo portadas de afterlive siempre hay una siguiente y ninguna repite entre las cinco últimas', async () => {
    await batch(covers(7, 20, 'Medio'))
    await batch(covers(7, 20, 'Agresivo'))
    const used = []
    let state = await rpc()
    while (state.next) {
      used.push(state.next)
      assert.ok(used.length <= 40)
      state = await consume(state.next.id)
      if (used.length === 1) {
        assert.notEqual(state.next, null)
        assert.notEqual(state.next.asset_id, used[0].asset_id)
        assert.equal(state.upcoming.length, 4)
      }
    }
    rested(used)
    assert.equal(used.length, 40)
    assert.equal(new Set(ids(used)).size, 40)
    assert.equal(state.available, 0)
  })

  await scenario('con menos de seis portadas la cola espera en lugar de relajar los cinco últimos fondos', async () => {
    const rows = await batch(covers(5, 20))
    assert.deepEqual(ids(await plan(5)), ids(rows.slice(0, 5)))
    assert.ok((await plan(10)).length < 10)
    for (const row of rows.slice(0, 5)) await consume(row.id)
    const state = await rpc()
    assert.equal(state.available, 15)
    assert.equal(state.next, null)
    await reject(() => consume(rows[5].id))
    // Una sexta portada vuelve a dar salida a las anteriores.
    const [sixth] = await batch([['afterlive', cover(6)]])
    assert.equal((await rpc()).next.id, sixth.id)
    assert.equal((await consume(sixth.id)).next.id, rows[5].id)
  })

  for (const total of [6, 7, 10, 20]) await scenario('una tanda de veinte con ' + total + ' portadas da para dos sesiones de diez', async () => {
    await batch(covers(total, 20))
    const used = []
    for (const round of [1, 2]) {
      const session = randomUUID(), rows = await plan(10)
      assert.equal(rows.length, 10)
      let state = await reserve(session, rows)
      assert.equal(state.reserved, 10)
      for (const row of rows) {
        assert.equal(state.sessions[0].items[0].eligible, true)
        state = await consume(row.id, session)
      }
      used.push(...rows)
      assert.equal(state.today, round * 10)
      assert.equal(state.next === null, round === 2)
    }
    rested(used)
    assert.equal(new Set(ids(used)).size, 20)
  })

  await scenario('dos sesiones de portadas pueden alternarse mientras no repitan un fondo reciente', async () => {
    await batch([...covers(6, 6), ['afterlive', cover(1)], ...[7, 8, 9].map(n => ['afterlive', cover(n)])])
    const a = randomUUID(), b = randomUUID()
    const first = await plan(6)
    await reserve(a, first)
    const second = await plan(4)
    await reserve(b, second)
    assert.equal(first[0].asset_id, second[0].asset_id)
    let state = await consume(first[0].id, a)
    assert.equal(state.sessions.find(item => item.id === b).items[0].eligible, false)
    await reject(() => consume(second[0].id, b))
    for (const row of first.slice(1)) state = await consume(row.id, a)
    assert.equal(state.sessions.find(item => item.id === b).items[0].eligible, true)
    for (const row of second) state = await consume(row.id, b)
    assert.equal(state.today, 10)
  })

  await scenario('las demás categorías conservan su descanso cuando se mezclan con portadas', async () => {
    const rows = await batch([
      ['paisajes', 'a'], ['paisajes', 'b'], ['afterlive', cover(1)], ['afterlive', cover(2)], ['afterlive', cover(3)],
      ['texturas', 'c'], ['texturas', 'd'], ['afterlive', cover(1)], ['afterlive', cover(4)], ['afterlive', cover(5)],
    ])
    // La segunda foto de Paisajes y la de Texturas esperan tres usos aunque entre
    // medias solo haya portadas. La primera portada vuelve tras cinco usos.
    const expected = [0, 2, 3, 4, 1, 5, 8, 7, 9, 6].map(i => rows[i])
    assert.deepEqual(ids(await plan(10)), ids(expected))
    for (const row of expected) {
      assert.equal((await rpc()).next.id, row.id)
      await consume(row.id)
    }
    rested(expected)
    // Después de Texturas, otra foto de esa categoría sigue bloqueada y una portada no.
    await batch([['texturas', 'e']])
    assert.equal((await rpc()).next, null)
    const [fresh] = await batch([['afterlive', cover(6)]])
    assert.equal((await rpc()).next.id, fresh.id)
  })

  await scenario('una sesión sin portadas sigue exigiendo cuatro categorías y las portadas completan las que falten', async () => {
    await batch(Array.from({ length: 12 }, (_, i) => [categories[i % 3]]))
    assert.equal((await plan(10)).length, 3)
    await query('delete from public.generations where categoria = $1', [categories[2]])
    assert.equal((await plan(10)).length, 2)
    // Cada portada cuenta por separado. Cuatro bastan para alternar las otras dos categorías.
    await batch(covers(4, 4))
    const rows = await plan(10)
    assert.equal(rows.length, 10)
    rested(rows)
    assert.equal(rows.filter(row => row.categoria === 'afterlive').length, 4)
  })

  await scenario('la migración de portadas conserva los permisos y la seguridad de las funciones', async () => {
    await db.exec('reset role')
    const { rows } = await query(`
      select p.proname as name, p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'qr_private' order by p.proname`)
    assert.deepEqual(rows, ['eligible', 'plan'].map(name => ({
      name, definer: false, volatility: 's', config: ['search_path=""'], anon: false, authenticated: true,
    })))
  })
})
