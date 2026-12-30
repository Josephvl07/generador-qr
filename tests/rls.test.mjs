import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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

  const asset = 'user-' + 'a'.repeat(64)
  const assetPath = owner + '/' + asset + '.jpg'
  const id = randomUUID(), batch = randomUUID()
  const filename = 'ea031-1796974219999-43.png'
  const background = (who, path) => query(`
    insert into storage.objects(bucket_id, name, owner_id) values ('backgrounds', $1, $2)
    on conflict (bucket_id, name) do update set owner_id = excluded.owner_id`, [path, who])
  const catalog = who => query(`
    insert into public.backgrounds(owner_id, asset_id, name, categoria) values ($1, $2, 'Río', 'paisajes')
    on conflict (owner_id, asset_id) do update set name=excluded.name`, [who, asset])
  const reserve = (who, rowId, name, key, assetId = asset) => query(`
    insert into public.asset_history(owner_id, id, filename, asset_id, categoria, params_key, batch_id)
    values ($1, $2, $3, $4, 'paisajes', $5, $6)`, [who, rowId, name, assetId, key, batch])
  const upload = (rowId, name, key, month = '2026-12', date = '2026-12-11') => query(`
    insert into public.generations(id, background_name, level, scan_ok, low_diversity, storage_path,
      width, height, seed, asset_id, categoria, params_key, batch_id, created_at)
    values ($1, 'Río', 'Medio', true, false, $2, 1080, 1080, 43, $3, 'paisajes', $4, $5, $6)
    on conflict (id) do update set scan_ok=excluded.scan_ok`,
  [rowId, owner + '/' + month + '/' + name, asset, key, batch, date])
  const usage = () => rows(`select asset_id, categoria, name, veces_usado::int as total,
    to_char(ultima_fecha at time zone 'UTC', 'YYYY-MM-DD') as day from public.asset_usage`)
  const collision = operation => assert.rejects(operation, { code: '23505' })

  await t.test('04-express se puede reaplicar, reserva nombres previos y conserva images privado', async () => {
    await login(owner)
    await addRow(png)
    await addObject(png)
    await db.exec('reset role')
    const express = await migration('04-express')
    await db.exec(express)
    await db.exec(express)
    assert.deepEqual(await rows('select id, public from storage.buckets order by id'), [
      { id: 'backgrounds', public: false }, { id: 'images', public: false }, { id: 'otro', public: true },
    ])
    assert.deepEqual(await rows(`select relname from pg_class where relrowsecurity and oid in
      ('public.backgrounds'::regclass, 'public.asset_history'::regclass, 'public.asset_usage'::regclass)
      order by relname`), [{ relname: 'asset_history' }, { relname: 'asset_usage' }, { relname: 'backgrounds' }])
    await login(owner)
    assert.deepEqual(await rows('select filename, asset_id, registered from public.asset_history'),
      [{ filename: png.split('/').at(-1), asset_id: null, registered: true }])
    assert.deepEqual(await usage(), [])
    await collision(reserve(owner, randomUUID(), png.split('/').at(-1), 'distinta'))
    await addObject(thumb)
    await addRow(png)
    await denied(addObject(png.replace(owner, other)))
    await denied(addRow(png.replace(owner, other)))
  })

  await t.test('solo el titular puede catalogar y guardar JPEG en su carpeta de backgrounds', async () => {
    await login(owner)
    await catalog(owner)
    await catalog(owner)
    await background(owner, assetPath)
    await background(owner, assetPath)
    assert.deepEqual(await rows('select asset_id, categoria from public.backgrounds'),
      [{ asset_id: asset, categoria: 'paisajes' }])
    assert.deepEqual(await rows("select name from storage.objects where bucket_id='backgrounds'"),
      [{ name: assetPath }])
    await denied(catalog(other))
    await denied(background(other, assetPath.replace(owner, other)))
    await denied(background(owner, assetPath.replace(owner, other)))
    await denied(background(owner, assetPath.replace('.jpg', '.html')))
    await denied(background(owner, assetPath.replace('/user-', '/../user-')))
    await denied(query("update public.backgrounds set owner_id=$1", [other]))
    await denied(query("update storage.objects set owner_id=$1 where bucket_id='backgrounds'", [other]))
    await assert.rejects(query("update public.backgrounds set categoria='inexistente'"), { code: '23514' })
  })

  await t.test('un reintento, una corrección del escaneo o un nombre ocupado no aumentan el uso', async () => {
    await login(owner)
    await reserve(owner, id, filename, 'firma-1')
    assert.deepEqual(await usage(), [])
    await assert.rejects(upload(id, filename, 'otra-firma'), /reserva/i)
    assert.deepEqual(await rows('select registered from public.asset_history where id=$1', [id]), [{ registered: false }])
    await denied(query('update public.asset_history set registered=false where id=$1', [id]))
    await assert.rejects(upload(randomUUID(), 'incompleta.png', null), /metadatos/i)
    await upload(id, filename, 'firma-1')
    assert.deepEqual(await rows('select registered from public.asset_history where id=$1', [id]), [{ registered: true }])
    await upload(id, filename, 'firma-1')
    await query('update public.generations set min_hamming_distance=16 where id=$1', [id])
    await assert.rejects(query("update public.generations set params_key='otra' where id=$1", [id]), /identidad/i)
    await collision(reserve(owner, randomUUID(), filename, 'otra'))
    await collision(reserve(owner, randomUUID(), 'otro.png', 'firma-1'))
    await collision(upload(randomUUID(), filename, 'otra', '2027-01'))
    await collision(upload(randomUUID(), 'otro.png', 'firma-1'))
    assert.deepEqual(await usage(), [
      { asset_id: asset, categoria: 'paisajes', name: 'Río', total: 1, day: '2026-12-11' },
    ])
    await upload(randomUUID(), 'anterior.png', 'firma-2', '2026-11', '2026-11-15')
    const [stats] = await usage()
    assert.equal(stats.total, 2)
    assert.equal(stats.day, '2026-12-11')
    assert.equal((await rows('select * from public.generations where asset_id is not null')).length, 2)
  })

  await t.test('las reservas sobreviven al borrado y la firma solo se puede reutilizar en otro fondo', async () => {
    await login(owner)
    assert.equal((await query('delete from public.generations where id=$1', [id])).affectedRows, 1)
    assert.deepEqual(await rows('select filename, params_key, registered from public.asset_history where id=$1', [id]),
      [{ filename, params_key: 'firma-1', registered: true }])
    assert.equal((await query('update public.asset_history set registered=false where id=$1', [id])).affectedRows, 0)
    await assert.rejects(upload(id, filename, 'firma-1'), /reserva/i)
    assert.deepEqual(await rows('select id from public.generations where id=$1', [id]), [])
    await collision(reserve(owner, randomUUID(), filename, 'otra-firma'))
    await collision(upload(randomUUID(), 'nombre-nuevo.png', 'firma-1'))
    await reserve(owner, randomUUID(), 'nombre-nuevo.png', 'firma-1', 'otro-fondo')
    await denied(query('delete from public.asset_history where id=$1', [id]))
    await denied(query("update public.asset_history set filename='falso.png' where id=$1", [id]))
    assert.equal((await usage())[0].total, 2)
  })

  for (const who of [null, other]) {
    await t.test(`Express aísla catálogo, historial, uso, imágenes y fondos de ${who ? 'otra cuenta' : 'anon'}`, async () => {
      await login(who)
      for (const table of ['backgrounds', 'asset_history', 'asset_usage', 'generations']) {
        const read = rows('select * from public.' + table)
        if (who) assert.deepEqual(await read, [])
        else await denied(read)
      }
      assert.deepEqual(await rows('select name from storage.objects'), [{ name: 'banner.jpg' }])
      for (const claimed of who ? [other, owner] : [owner]) {
        await denied(catalog(claimed))
        await denied(reserve(claimed, randomUUID(), 'prohibido.png', 'intento'))
        await denied(query(`insert into public.asset_usage(owner_id,asset_id,categoria,name,ultima_fecha)
          values ($1,'prohibido','texturas','papel',now())`, [claimed]))
        await denied(background(claimed, claimed + '/user-' + 'b'.repeat(64) + '.jpg'))
        await denied(addObject(png.replace(owner, claimed).replace('abc12', 'otro'), claimed))
        await denied(addRow(png.replace(owner, claimed).replace('abc12', 'otro'), claimed))
      }
      assert.equal((await query("delete from storage.objects where bucket_id in ('images','backgrounds')")).affectedRows, 0)
      if (who) {
        assert.equal((await query('update public.asset_history set registered=true')).affectedRows, 0)
        assert.equal((await query("update public.asset_usage set veces_usado=999")).affectedRows, 0)
        assert.equal((await query("update public.backgrounds set name='otro'")).affectedRows, 0)
      }
    })
  }
})
