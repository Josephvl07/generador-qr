import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const owner = 'bb1355d1-2441-42ca-b311-ace14b5cf436'
const other = 'e48c8164-98ea-4c48-a0bb-1da1cd180a0e'
const png = owner + '/2026-12/abc12-1796974219008-1278365579.png'
const thumb = png.replace('/abc12', '/miniaturas/abc12').replace('.png', '.jpg')
const migration = name => readFile(new URL('../supabase/' + name + '.sql', import.meta.url), 'utf8')

test('Políticas de la biblioteca privada en PostgreSQL', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const query = (sql, params = []) => db.query(sql, params)
  const rows = async (sql, params) => (await query(sql, params)).rows
  const denied = operation => assert.rejects(operation, { code: '42501' })
  const login = async id => {
    await db.exec('reset role')
    await query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ''])
    await db.exec(id ? 'set role authenticated' : 'set role anon')
  }
  const addRow = (path, id) => query(`
    insert into public.generations
      (owner_id, background_name, level, scan_ok, low_diversity, min_hamming_distance,
       storage_path, width, height, seed)
    values (coalesce($1, auth.uid()), 'fondo.jpg', 'Agresivo', true, false, 12, $2, 1080, 1920, 4294967295)
    on conflict (storage_path) do update set scan_ok = excluded.scan_ok
    returning owner_id, seed, min_hamming_distance`, [id ?? null, path])
  const addObject = (path, id = owner) => query(`
    insert into storage.objects (bucket_id, name, owner_id) values ('images', $1, $2)
    on conflict (bucket_id, name) do update set owner_id = excluded.owner_id
    returning name`, [path, id])

  // Estructuras mínimas que aporta Supabase. La política abierta de prueba permite
  // comprobar que una regla ajena no expone images ni cambia los demás buckets.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${owner}'), ('${other}');
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text unique, public boolean not null);
    create table storage.objects (
      bucket_id text not null references storage.buckets(id),
      name text not null, owner_id text, primary key (bucket_id, name)
    );
    grant usage on schema auth, storage to anon, authenticated;
    grant select, insert, update, delete on storage.objects to anon, authenticated;
    alter table storage.objects enable row level security;
    create policy preexistente on storage.objects for all to public using (true) with check (true);
    insert into storage.buckets values ('otro', 'otro', true);
    insert into storage.objects values ('otro', 'banner.jpg', null);
  `)
  await db.exec(await migration('01-owner'))
  await query('insert into public.qr_owner (user_id) values ($1)', [owner])
  await db.exec(await migration('02-generations'))
  await db.exec(`
    insert into public.generations (background_name, level, scan_ok, low_diversity, width, height, seed)
    values ('anterior.png', 'Medio', true, false, 1080, 1080, 0);
  `)
  const cloud = await migration('03-cloud')
  await db.exec(cloud)
  await db.exec(cloud)

  await t.test('la migración conserva las filas anteriores y solo configura images como privado', async () => {
    assert.deepEqual(await rows('select id, public from storage.buckets order by id'), [
      { id: 'images', public: false }, { id: 'otro', public: true },
    ])
    assert.deepEqual(await rows('select owner_id from public.generations'), [{ owner_id: owner }])
    assert.deepEqual(await rows(`
      select relname from pg_class where relrowsecurity and oid in
        ('public.generations'::regclass, 'storage.objects'::regclass) order by relname`),
    [{ relname: 'generations' }, { relname: 'objects' }])
  })

  await t.test('el titular puede crear y repetir una subida y localizar ambos archivos', async () => {
    await login(owner)
    await addObject(png)
    await addObject(thumb)
    await addObject(png)
    await addRow(png)
    const [row] = (await addRow(png)).rows
    assert.equal(row.owner_id, owner)
    assert.equal(Number(row.seed), 4294967295)
    assert.equal(row.min_hamming_distance, 12)
    assert.equal((await rows("select name from storage.objects where bucket_id='images'")).length, 2)
    assert.equal((await rows('select * from public.generations where storage_path is not null')).length, 1)
    await denied(addObject(png.replace(owner, other)))
    await denied(addObject(png.replace('.png', '.html')))
    await denied(addObject(png.replace('2026-12', '2026-13')))
    await denied(addObject(png.replace('/abc12', '/../abc12')))
    await denied(addObject(png.replace('abc12', 'otro'), other))
    await denied(addRow(png.replace(owner, other)))
    await denied(addRow(png.replace('abc12', 'otro'), other))
    await denied(addRow(null))
    await denied(query("update storage.objects set owner_id = $1 where bucket_id = 'images'", [other]))
    await denied(query('update public.generations set owner_id = $1 where storage_path = $2', [other, png]))
  })

  await t.test('anon no puede leer, insertar, modificar ni borrar en la biblioteca', async () => {
    await login(null)
    await denied(query('select * from public.generations'))
    await denied(addRow(png, owner))
    await denied(query('update public.generations set scan_ok = false'))
    await denied(query('delete from public.generations'))
    assert.deepEqual(await rows('select name from storage.objects'), [{ name: 'banner.jpg' }])
    await denied(addObject(png.replace('abc12', 'anon')))
    assert.equal((await query("update storage.objects set name='x' where bucket_id='images'")).affectedRows, 0)
    assert.equal((await query("delete from storage.objects where bucket_id='images'")).affectedRows, 0)
  })

  await t.test('otra cuenta no accede ni con una ruta propia ni suplantando el UUID del titular', async () => {
    await login(other)
    assert.deepEqual(await rows('select * from public.generations'), [])
    assert.deepEqual(await rows("select * from storage.objects where bucket_id='images'"), [])
    await denied(addObject(png.replace(owner, other), other))
    await denied(addObject(png.replace('abc12', 'falso'), owner))
    await denied(addRow(png.replace(owner, other)))
    await denied(addRow(png.replace('abc12', 'falso'), owner))
    assert.equal((await query('delete from public.generations')).affectedRows, 0)
    assert.equal((await query("delete from storage.objects where bucket_id='images'")).affectedRows, 0)
    assert.deepEqual(await rows('select name from storage.objects'), [{ name: 'banner.jpg' }])
  })

  await t.test('el titular elimina el PNG, su miniatura y la fila sin afectar otros datos', async () => {
    await login(owner)
    assert.equal((await query('delete from storage.objects where name in ($1, $2)', [png, thumb])).affectedRows, 2)
    assert.equal((await query('delete from public.generations where storage_path = $1', [png])).affectedRows, 1)
    assert.deepEqual(await rows('select name from storage.objects'), [{ name: 'banner.jpg' }])
    assert.deepEqual(await rows('select background_name from public.generations'), [{ background_name: 'anterior.png' }])
  })
})
