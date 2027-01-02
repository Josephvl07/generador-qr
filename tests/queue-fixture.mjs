import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const migrate = file => readFile(new URL('../supabase/' + file, import.meta.url), 'utf8')

/** Con `complete` se aplican todas las migraciones, como en la base de datos publicada. */
export async function queueDatabase(owner, other, complete = false) {
  const db = new PGlite()
  const query = (sql, args = []) => db.query(sql, args)
  const login = async id => {
    await db.exec('reset role')
    await query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ''])
    await db.exec(id ? 'set role authenticated' : 'set role anon')
  }
  // Solo se simulan los esquemas que Supabase ya aporta. La planificación,
  // las reservas y las políticas se ejecutan desde los mismos SQL de la app.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);

    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text unique, public boolean not null);
    create table storage.objects (
      bucket_id text references storage.buckets(id), name text, owner_id text, primary key (bucket_id, name)
    );
    grant usage on schema auth, storage to anon, authenticated;
    grant select, insert, update, delete on storage.objects to anon, authenticated;
    alter table storage.objects enable row level security;
  `)
  await query('insert into auth.users values ($1), ($2)', [owner, other])
  await db.exec(await migrate('01-owner.sql'))
  await query('insert into public.qr_owner(user_id) values ($1)', [owner])
  for (const file of ['02-generations.sql', '03-cloud.sql', '04-express.sql']) await db.exec(await migrate(file))
  const files = (await readdir(new URL('../supabase/migrations/', import.meta.url))).sort()
  const queue = files.filter(name => /_(publication_queue|queue_afterlive)\.sql$/.test(name))
  assert.equal(queue.length, 2)
  if (complete) await db.exec('alter table storage.buckets add column allowed_mime_types text[]')
  for (const name of complete ? files : queue) await db.exec(await migrate('migrations/' + name))

  async function rpc(action = 'status', { count = 10, id, label, session, expected, zone = 'UTC' } = {}) {
    const result = await query(`
      select public.qr_publication_queue(
        p_action => $1, p_count => $2, p_variant => $3, p_label => $4,
        p_session => $5, p_expected => $6::uuid[], p_zone => $7
      ) as result`, [action, count, id ?? null, label ?? null, session ?? null,
      expected ? '{' + expected.join(',') + '}' : null, zone])
    return result.rows[0].result
  }
  return { db, query, login, rpc }
}
