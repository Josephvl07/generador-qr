import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { queueDatabase } from './queue-fixture.mjs'

test('Catálogo privado de portadas en PostgreSQL', async t => {
  const owner = randomUUID(), other = randomUUID()
  const first = randomUUID(), second = randomUUID()
  const { db, query, login } = await queueDatabase(owner, other)
  t.after(() => db.close())
  const migration = new URL('../supabase/migrations/20261231023429_private_qr_covers.sql', import.meta.url)
  await db.exec(await readFile(migration, 'utf8'))
  const denied = operation => assert.rejects(operation, { code: '42501' })
  const list = async () => (await query('select id, owner_id, position, state from public.qr_covers order by position')).rows
  const add = id => query('insert into public.qr_covers (id) values ($1)', [id])
  const sync = () => query(`
    insert into public.qr_covers (id) values ($1), ($2)
    on conflict (id) do nothing returning id`, [first, second])
  const change = async state => (await query(
    'update public.qr_covers set state = $1 where id = $2 returning state', [state, first])).rows
  const remove = () => query('delete from public.qr_covers where id = $1 returning id', [first])

  await login(owner)
  await add(first)
  const [original] = await list()
  assert.equal(original.id, first)
  assert.equal(original.owner_id, owner)
  assert.equal(original.state, 'available')

  await t.test('sin sesión no se puede leer, insertar, modificar ni borrar', async () => {
    await login(null)
    await denied(list)
    await denied(() => add(randomUUID()))
    await denied(() => change('trash'))
    await denied(remove)
  })

  await t.test('otra cuenta no ve las portadas ni puede añadirlas o cambiarlas', async () => {
    await login(other)
    assert.deepEqual(await list(), [])
    await denied(() => add(randomUUID()))
    await denied(sync)
    assert.deepEqual(await change('selected'), [])
    await denied(remove)
  })

  await t.test('el titular sincroniza solo identificadores y omite duplicados sin reordenar', async () => {
    await login(owner)
    assert.deepEqual((await sync()).rows, [{ id: second }])
    assert.deepEqual((await sync()).rows, [])
    const rows = await list()
    assert.deepEqual(rows.map(row => row.id), [first, second])
    assert.deepEqual(rows[0], original)
    assert.equal(rows[1].state, 'available')
    assert.equal(rows[1].owner_id, owner)
  })

  await t.test('el titular no puede imponer datos en el alta, cambiar identidad u orden, ni borrar filas', async () => {
    await login(owner)
    await denied(() => query('insert into public.qr_covers (id, owner_id) values ($1, $2)', [randomUUID(), owner]))
    await denied(() => query('insert into public.qr_covers (id, position) overriding system value values ($1, 99)', [randomUUID()]))
    await denied(() => query("insert into public.qr_covers (id, state) values ($1, 'selected')", [randomUUID()]))
    await denied(() => query('update public.qr_covers set owner_id = $1 where id = $2', [other, first]))
    await denied(() => query('update public.qr_covers set position = default where id = $1', [first]))
    await denied(() => query('update public.qr_covers set id = $1 where id = $2', [randomUUID(), first]))
    await denied(remove)
    assert.deepEqual((await list())[0], original)
  })

  await t.test('selección y papelera se pueden deshacer, la retirada es permanente incluso al sincronizar', async () => {
    await login(owner)
    await assert.rejects(() => change('invalid'), { code: '23514' })
    for (const state of ['selected', 'available', 'trash', 'available', 'selected', 'trash', 'removed']) {
      assert.deepEqual(await change(state), [{ state }])
    }
    assert.deepEqual(await change('available'), [])
    assert.deepEqual((await sync()).rows, [])
    const rows = await list()
    assert.deepEqual(rows[0], { ...original, state: 'removed' })
    assert.equal(rows[1].state, 'available')
  })

  await t.test('al perder la titularidad tampoco quedan accesibles las portadas propias', async () => {
    await db.exec('reset role')
    await query('update public.qr_owner set user_id = $1', [other])
    await login(owner)
    assert.deepEqual(await list(), [])
    await denied(() => add(randomUUID()))
    const result = await query("update public.qr_covers set state = 'trash' where id = $1 returning id", [second])
    assert.deepEqual(result.rows, [])
    await login(other)
    assert.deepEqual(await list(), [])
  })
})
