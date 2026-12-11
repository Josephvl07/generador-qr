import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('RLS limita la lectura al propietario y reserva la escritura al administrador', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  const owner = '2a3653a3-5b7f-42d7-b60c-6bde5befedad'
  const other = '08d9102a-b9ee-45fd-ba33-e65cac3faff5'
  // Reproducir únicamente las funciones, roles y claves que aporta Supabase.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select current_setting('request.jwt.claim.sub', true)::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${owner}'), ('${other}');
  `)
  const sql = await readFile(new URL('../supabase/01-owner.sql', import.meta.url), 'utf8')
  await db.exec(sql)
  await db.query('insert into public.qr_owner (user_id) values ($1)', [owner])
  await db.exec(sql)
  await assert.rejects(db.query('insert into public.qr_owner (user_id) values ($1)', [other]), { code: '23505' })
  await db.exec('set role anon')
  await assert.rejects(db.query('select * from public.qr_owner'), { code: '42501' })
  await db.exec('set role authenticated')
  const visible = async (id) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
    return (await db.query('select user_id from public.qr_owner')).rows
  }
  assert.deepEqual(await visible(other), [])
  assert.deepEqual(await visible(owner), [{ user_id: owner }])
  for (const query of [
    'insert into public.qr_owner default values',
    'update public.qr_owner set user_id = user_id',
    'delete from public.qr_owner',
  ]) {
    await assert.rejects(db.query(query), { code: '42501' })
  }
  await db.exec('reset role')
  const schema = await readFile(new URL('../supabase/02-generations.sql', import.meta.url), 'utf8')
  await db.exec(schema)
  await db.exec(schema)
  await db.exec('set role anon')
  await assert.rejects(db.query('select * from public.generations'), { code: '42501' })
  await db.exec('set role authenticated')
  await visible(owner)
  const insert = `insert into public.generations
    (background_name, level, scan_ok, low_diversity, min_hamming_distance, width, height, seed)
    values ('foto.png','Medio',true,false,null,1080,1920,4294967295)`
  await db.exec(insert)
  await assert.rejects(db.query('update public.generations set min_hamming_distance=9'), { code: '23514' })
  await db.exec('update public.generations set min_hamming_distance=9, low_diversity=true')
  await visible(other)
  assert.deepEqual((await db.query('select * from public.generations')).rows, [])
  await assert.rejects(db.query(insert), { code: '42501' })
  await db.exec('delete from public.generations')
  await visible(owner)
  assert.equal((await db.query('select * from public.generations')).rows.length, 1)
})
